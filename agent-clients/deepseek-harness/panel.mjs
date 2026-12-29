import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { cli, viewer, viewerIdentity } from './client.mjs';

function unavailable(reason) {
  return Object.assign(Error(reason + ' Use vtbtui on the assigned broker for manual viewing.'), { code: 'PANEL_UNAVAILABLE' });
}

function receipt(path, target) {
  let record;
  try { record = JSON.parse(readFileSync(path, 'utf8')); }
  catch { return; }
  if (record?.session !== target.session || record.brokerInstanceId !== target.brokerInstanceId ||
      record.principalId !== target.principalId || record.displayName !== 'dsh-viewer' ||
      record.role !== (target.readOnly ? 'observer' : 'human') || record.readOnly !== target.readOnly ||
      !record.viewId || !Number.isSafeInteger(record.pid) || record.pid <= 0) return;
  try { process.kill(record.pid, 0); }
  catch { return; }
  return record;
}

// The controller owns this new shell and its lifetime. Send only the viewer
// launcher, never workload input. Paths are data in private shell variables.
async function openPanel(agent, controller, target, binding, signal) {
  const windows = process.platform === 'win32';
  const sandbox = agent.ctx.get('sandboxPolicy');
  const policy = sandbox.resolve({ session: agent.session });
  const readyId = randomUUID();
  const path = join(tmpdir(), 'vtb-view-' + readyId + '.json');
  const prompt = 'VTB-' + readyId.slice(0, 8) + '>';
  if (existsSync(path)) throw unavailable('Unexpected existing panel receipt.');
  // Desktop's process.execPath is the GUI launcher. A real console Node
  // executable stays in the panel's foreground for the viewer's lifetime.
  const node = await agent.ctx.get('subprocess').resolveExecutable(windows ? 'node.exe' : 'node', undefined, signal);
  const terminal = await controller.openForAgent(agent, {
    title: 'VTB ' + target.session.slice(0, 8), cols: 120, rows: 32, policy,
    preferredShells: windows ? ['cmd'] : ['sh'],
    env: {
      DSH_VIEW_NODE: node, DSH_VIEW_ENTRY: viewer, DSH_VIEW_CLI: cli, DSH_VIEW_BINDING: binding,
      ...(windows ? { PROMPT: prompt } : { PS1: prompt }),
    },
  }, signal);
  try {
    if (terminal.info.origin !== 'agent' || basename(terminal.info.shell.path).toLowerCase() !== (windows ? 'cmd.exe' : 'sh')) {
      throw unavailable('Expected a fresh DSH viewer shell.');
    }
    const start = performance.now();
    while (true) {
      signal.throwIfAborted();
      await terminal.drain();
      if (terminal.info.state !== 'running' || terminal.info.control !== 'agent') throw unavailable('DSH shell control changed.');
      if (terminal.read({ offset: 0, count: 1, maxBytes: 256 }).text === prompt) break;
      if (performance.now() - start >= 10000) throw unavailable('Could not verify the new DSH shell prompt.');
      await delay(50, undefined, { signal });
    }
    if (JSON.stringify(policy) !== JSON.stringify(sandbox.resolve({ session: agent.session }))) {
      throw unavailable('The current sandbox policy changed.');
    }
    const command = windows
      ? '@"%DSH_VIEW_NODE%" "%DSH_VIEW_ENTRY%" --cli "%DSH_VIEW_CLI%" --binding "%DSH_VIEW_BINDING%"'
      : 'exec "$DSH_VIEW_NODE" "$DSH_VIEW_ENTRY" --cli "$DSH_VIEW_CLI" --binding "$DSH_VIEW_BINDING"';
    await terminal.write(command + ' --client dsh --session ' + target.session + ' --broker-instance ' +
      target.brokerInstanceId + ' --ready-id ' + readyId + ' --auto-takeover ' + (target.autoTakeover ? '1' : '0') +
      (target.readOnly ? ' --read-only' : '') +
      (windows ? ' & exit\r' : '\r'));
    const sent = performance.now();
    while (terminal.info.state === 'running' && performance.now() - sent < 20000) {
      signal.throwIfAborted();
      const live = receipt(path, target);
      if (live) {
        // Give the DSH wrapper to the user permanently. VTB still arbitrates
        // the managed terminal, including private input and Ctrl+] g.
        terminal.release();
        return { terminal, path, live };
      }
      await delay(75, undefined, { signal });
    }
    throw unavailable('The DSH viewer did not acknowledge attachment.');
  } catch (error) {
    if (terminal.info.control === 'agent') await terminal.close().catch(() => {});
    throw error;
  }
}

export function panelCalls(agent, runtime, binding, call, native) {
  const panels = new Map();
  const headless = new Set();
  const controller = agent.ctx?.get?.('terminalController');
  const embedded = () => process.platform === 'win32' &&
    agent.ctx?.get?.('sandboxPolicy')?.resolve({ session: agent.session }).mode === 'workspace-write';
  async function show(session, readOnly, signal, reveal = false, fromGuide, keepMode = false) {
    if (!binding || (!controller && !embedded()) || agent.session?.header?.origin === 'subagent' ||
        agent.ctx.get('workingDirectory')?.host(agent.session) !== undefined) {
      throw unavailable('A configured main-chat local DSH panel is required.');
    }
    const { access, brokerInstanceId, snapshot, autoTakeover } = await call({ op: 'overview', session }, signal);
    const human = viewerIdentity(binding, runtime);
    if (!access.permissions.includes('open') || !access.permissions.includes('read') ||
        snapshot.id !== session || snapshot.status !== 'running' || brokerInstanceId !== human.brokerInstanceId ||
        human.principalId === access.principalId || !(human.sessions === '*' || human.sessions?.includes(session))) {
      throw unavailable('Check the active session, broker and both grants.');
    }
    const target = { session, brokerInstanceId, principalId: human.principalId, readOnly, autoTakeover };
    // Windows' confined shell launcher cannot inherit ConPTY handles. The
    // plugin tab displays the assigned PTY without starting any shell.
    if (fromGuide || embedded()) {
      return native(agent, target, runtime, binding, signal, reveal, fromGuide, keepMode);
    }
    let opening = panels.get(session);
    if (opening) {
      const { terminal, path, live } = await opening;
      const active = controller.list(agent.id).some(item => item.id === terminal.id && item.state === 'running');
      if (!active) {
        if (panels.get(session) === opening) panels.delete(session);
        opening = panels.get(session);
      } else {
        // A new agent lease must not upgrade an existing human observer.
        if (keepMode) target.readOnly = live.readOnly;
        if (receipt(path, target)?.viewId !== live.viewId) {
          throw unavailable('The existing panel no longer matches the requested viewer or mode.');
        }
      }
    }
    const reused = Boolean(opening);
    if (!opening) {
      opening = openPanel(agent, controller, target, binding, signal);
      panels.set(session, opening);
    }
    try {
      const { terminal, live } = await opening;
      return { kind: 'dsh-panel', state: 'attached', sessionId: session, brokerInstanceId,
        terminalId: terminal.id, viewId: live.viewId, readOnly: live.readOnly, reused };
    } catch {
      if (panels.get(session) === opening) panels.delete(session);
      signal.throwIfAborted();
      throw unavailable('DSH could not open the assigned viewer.');
    }
  }
  return async function invoke(request, signal = new AbortController().signal, fromGuide) {
    const { op, session } = request;
    if (op === 'attach') {
      const view = await show(session, request.readOnly ?? false, signal, true, fromGuide);
      headless.delete(session);
      return view;
    }
    if (op !== 'create' && op !== 'acquire') return call(request, signal);
    const { attach, ...params } = request;
    const auto = binding && (controller || embedded()) && agent.session?.header?.origin !== 'subagent';
    if (op === 'acquire') {
      const view = (attach ?? (auto && !headless.has(session))) &&
        await show(session, false, signal, false, undefined, attach === undefined);
      const result = await call(params, signal);
      return view ? { ...result, view } : result;
    }
    const result = await call({ ...params, attach: false }, signal);
    if (attach === false) headless.add(result.id);
    if (attach ?? auto) {
      try { result.view = await show(result.id, false, signal); }
      catch (error) {
        // A failed panel never rolls back or repeats an accepted PTY creation.
        result.attachError = { code: error.code || 'PANEL_UNAVAILABLE', message: error.message };
      }
    }
    return result;
  };
}
