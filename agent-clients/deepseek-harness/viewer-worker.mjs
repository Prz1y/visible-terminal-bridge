// One private viewer per human-owned DSH tab. No shell, PTY creation, agent
// lease or tool dispatch. The broker and the existing viewer arbitrate input.
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { cli, viewerIdentity } from './client.mjs';

const source = file => new URL(file, pathToFileURL(cli));
const { requireValue } = await import(source('errors.js'));
const { uuid } = await import(source('protocol.js'));

function size({ cols, rows }) {
  requireValue(Number.isInteger(cols) && cols >= 20 && cols <= 240 &&
    Number.isInteger(rows) && rows >= 6 && rows <= 100, 'INVALID_SIZE', 'Invalid panel size.');
  return { cols, rows };
}

async function serve(target) {
  const { session, brokerInstanceId, principalId, autoTakeover, readOnly } = target;
  const { VTB_RUNTIME_DIR: runtime, VTB_CREDENTIAL_FILE: binding } = process.env;
  const allowed = ['VTB_RUNTIME_DIR', 'VTB_CREDENTIAL_FILE', 'VTB_BROKER_INSTANCE_ID', 'VTB_AUTO_TAKEOVER'];
  requireValue(runtime && binding && !Object.keys(process.env).some(k => /^VTB_/i.test(k) && !allowed.includes(k)) &&
    [session, brokerInstanceId, principalId].every(id => uuid.safeParse(id).success) &&
    typeof readOnly === 'boolean' && typeof autoTakeover === 'boolean' &&
    process.env.VTB_BROKER_INSTANCE_ID === brokerInstanceId &&
    process.env.VTB_AUTO_TAKEOVER === (autoTakeover ? '1' : '0'),
  'INVALID_SELECTOR', 'Expected a pinned local viewer.');
  const viewer = viewerIdentity(binding, runtime);
  requireValue(viewer.principalId === principalId && viewer.brokerInstanceId === brokerInstanceId,
    'STALE_INSTANCE', 'Viewer assignment changed.');
  const { connectBridge } = await import(source('ipc.js'));
  const { attachTerminal } = await import(source('attach.js'));
  const { ScreenState } = await import(source('screen.js'));
  const { Terminal } = createRequire(cli)('@xterm/headless');
  const terminal = new Terminal({ ...size(target), scrollback: 0, allowProposedApi: true });
  const screen = new ScreenState(terminal);
  const controller = new AbortController();
  const { signal } = controller;
  const input = Object.assign(new PassThrough(), {
    isTTY: true, isRaw: false,
    setRawMode(raw) { this.isRaw = raw; },
  });
  let connection, control, viewId, timer, deadline, acknowledge, firstKey;
  let attached = false, sent = false, queued = 0, revision = 0;
  const rendered = new Promise(resolve => { acknowledge = resolve; });
  function close(code) {
    if (signal.aborted) return;
    controller.abort();
    acknowledge(false);
    input.destroy();
    if (code) parentPort.postMessage({ type: 'error', code });
  }

  // Render the sanitized viewer stream, including the status bar. A terminal
  // write is asynchronous. Publish only complete frames and retain no history.
  function paint() {
    timer = undefined;
    if (signal.aborted || queued || !control) return;
    const { lines, cursor, grid, modes } = screen.read(++revision, true, false);
    const { owner, agent, generation } = control;
    const mine = owner === 'human' && control.viewId === viewId && !control.disconnected;
    parentPort.postMessage({ type: 'frame', rows: lines, cols: terminal.cols, cursor, grid, modes,
      private: control.private, control: { owner, agent, generation, mine, private: control.private,
        disconnected: control.disconnected } });
    sent = true;
  }
  const output = Object.assign(new EventEmitter(), {
    isTTY: true, columns: terminal.cols, rows: terminal.rows,
    write(text) {
      if (signal.aborted) return;
      const length = Buffer.byteLength(text);
      queued += length;
      if (queued > 8 * 1024 * 1024) return close('VIEW_OVERFLOW');
      terminal.write(text, () => {
        queued -= length;
        if (!signal.aborted && !queued && !timer) timer = setTimeout(paint, sent ? 30 : 0);
      });
    },
  });
  function message(data) {
    if (signal.aborted) return;
    if (data?.type === 'close') return close();
    if (data?.type === 'ready' && sent) return acknowledge(true);
    if (data?.type === 'resize') {
      if (readOnly) return;
      const { cols, rows } = size(data);
      terminal.resize(cols, rows);
      Object.assign(output, { columns: cols, rows });
      output.emit('resize');
    }
    // Read-only navigation has no free-form text channel. These keys are
    // handled locally by the observer viewer and never reach the shared PTY.
    if (data?.type === 'history' && readOnly && attached && !control?.private) {
      if (data.direction === 'previous') input.write('\x1du');
      if (data.direction === 'next') input.write('\x1dj');
      if (data.direction === 'live') input.write('\x1dl');
      return;
    }
    if (data?.type === 'input') {
      const { sequence, generation } = data;
      const reject = code => {
        if (sequence !== undefined) parentPort.postMessage({ type: 'input-rejected', sequence, code });
      };
      if (readOnly) return reject('READ_ONLY');
      if (!attached) return reject('VIEW_NOT_READY');
      if (typeof data.text !== 'string' || !data.text || Buffer.byteLength(data.text) > 65536) return reject('INVALID_INPUT');
      // A second key can be in flight while the first one takes control. Never
      // extend this exception across an explicit takeover or privacy boundary.
      if (generation !== undefined && generation !== control.generation) {
        if (generation !== firstKey || generation + 1 !== control.generation || control.owner !== 'human' ||
            control.viewId !== viewId || control.private || control.disconnected) return reject('STALE_CONTROL');
      } else if (firstKey !== control.generation) firstKey = undefined;
      input.write(data.text);
      // This acknowledges delivery to the viewer, not execution in the PTY.
      if (sequence !== undefined) parentPort.postMessage({ type: 'input-accepted', sequence });
    }
  }
  parentPort.on('message', data => {
    try { message(data); }
    catch { close('INVALID_PANEL_MESSAGE'); }
  });
  parentPort.once('close', () => close());
  try {
    const role = readOnly ? 'observer' : 'human';
    connection = await connectBridge({ role, signal });
    const { hello } = connection;
    const { access } = hello;
    requireValue(hello.protocol === 3 && !connection.sshHost && hello.brokerInstanceId === brokerInstanceId &&
      access.principalId === principalId && access.displayName === 'dsh-viewer' && access.role === role &&
      access.permissions.includes('attach') && (readOnly || access.permissions.includes('human-input')) &&
      (access.sessions === '*' || access.sessions.includes(session)), 'FORBIDDEN', 'Wrong viewer or session.');
    function update(next) {
      if (next && (!control || next.generation >= control.generation)) control = next;
    }
    connection.on('event', event => update(event.control ?? event.frame?.control));
    await attachTerminal({
      hello, on: connection.on.bind(connection), once: connection.once.bind(connection), off: connection.off.bind(connection),
      async request(method, params) {
        if (method === 'human-input' && control.owner !== 'human' && !control.private) firstKey = control.generation;
        if (method === 'human-takeover' || method === 'human-private' || method === 'human-grant') firstKey = undefined;
        if (method === 'view-ready') {
          deadline = setTimeout(() => close('ATTACH_TIMEOUT'), 15000);
          if (!await rendered || signal.aborted) return;
          clearTimeout(deadline);
        }
        const result = await connection.request(method, params);
        if (method === 'attach') {
          viewId = result.viewId;
          update(result.frame.control);
        }
        if (method === 'view-ready') {
          requireValue(result.state === 'attached' && result.kind === 'manual' && result.sessionId === session &&
            result.viewId === params.viewId && result.ownerId === principalId && result.viewerPid === process.pid &&
            result.readOnly === readOnly, 'VIEW_NOT_READY', 'Unexpected viewer acknowledgement.');
          if (!signal.aborted) {
            attached = true;
            parentPort.postMessage({ type: 'attached', viewId: result.viewId, readOnly });
          }
        }
        return result;
      },
    }, session, undefined, { input, output, panelReadOnly: readOnly });
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    close();
    clearTimeout(timer);
    clearTimeout(deadline);
    connection?.close();
    terminal.dispose();
  }
}

try { await serve(workerData.target); }
catch (error) {
  parentPort.postMessage({ type: 'error', code: error.name === 'BridgeError' ? error.code : 'VIEW_FAILED' });
} finally { parentPort.close(); }
