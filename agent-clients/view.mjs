// Run only in the human's interactive terminal. The agent's command channel
// never receives this connection, its credential, or the human's keystrokes.
import { closeSync, existsSync, fstatSync, lstatSync, openSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

function check(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code });
}

// The host supplies a fresh, public UUID, never a writable path. Only publish
// after the broker confirms that the first frame reached the intended view.
function publish(path, receipt) {
  const fd = openSync(path, 'wx', 0o600);
  const file = fstatSync(fd);
  const remove = () => {
    const current = lstatSync(path, { throwIfNoEntry: false });
    if (current?.dev === file.dev && current.ino === file.ino) unlinkSync(path);
  };
  try {
    writeFileSync(fd, JSON.stringify(receipt) + '\n');
  } catch (error) {
    remove();
    throw error;
  } finally {
    closeSync(fd);
  }
  return remove;
}

async function main() {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: {
    client: string, session: string, 'broker-instance': string, binding: string, cli: string,
    'agy-prefix': string, 'ready-id': string, 'auto-takeover': string, 'read-only': { type: 'boolean' },
  } });
  const { client, binding } = values;
  const chord = values['agy-prefix'];
  check(chord === undefined || client === 'antigravity' && chord === 'ctrl-shift-f12',
    'INVALID_AGY_PREFIX');
  const session = values.session?.toLowerCase();
  const brokerInstanceId = values['broker-instance']?.toLowerCase();
  const readyId = values['ready-id']?.toLowerCase();
  const role = values['read-only'] ? 'observer' : 'human';
  const cli = values.cli ?? ['../src/cli.js', '../bridge/src/cli.js']
    .map(file => fileURLToPath(new URL(file, import.meta.url))).find(file => existsSync(file));
  check(cli && isAbsolute(cli) && basename(cli) === 'cli.js' && existsSync(cli), 'INVALID_INSTALL');
  const module = file => new URL(file, pathToFileURL(cli));
  const { uuid } = await import(module('protocol.js'));
  const { isBindingFile } = await import(module('bindings.js'));
  check(['codex', 'antigravity', 'dsh'].includes(client) && binding && isAbsolute(binding) && isBindingFile(binding),
    'INVALID_SELECTOR');
  check(uuid.safeParse(session).success && uuid.safeParse(brokerInstanceId).success &&
    (readyId === undefined || uuid.safeParse(readyId).success && readyId[14] === '4'), 'INVALID_ARGUMENTS');
  const readyPath = readyId && join(tmpdir(), 'vtb-view-' + readyId + '.json');
  check(!readyPath || !existsSync(readyPath), 'VIEW_RECEIPT_EXISTS');
  const inherited = process.env.VTB_AUTO_TAKEOVER;
  const automatic = values['auto-takeover'] ?? inherited;
  check(!Object.keys(process.env).some(key => /^VTB_/i.test(key) && key !== 'VTB_AUTO_TAKEOVER') &&
    (inherited === undefined || inherited === automatic), 'INVALID_SELECTOR');
  check(automatic === undefined || ['0', '1'].includes(automatic), 'INVALID_TAKEOVER');
  if (automatic !== undefined) process.env.VTB_AUTO_TAKEOVER = automatic;
  // ipc.js reads the runtime and credential selectors on first import.
  Object.assign(process.env, { VTB_RUNTIME_DIR: dirname(binding), VTB_CREDENTIAL_FILE: binding,
    VTB_BROKER_INSTANCE_ID: brokerInstanceId });
  const { connectBridge, checkPermissionProfile } = await import(module('ipc.js'));
  checkPermissionProfile();
  check(process.stdin.isTTY && process.stdout.isTTY && process.stdin.setRawMode, 'TERMINAL_REQUIRED');
  const { attachTerminal } = await import(module('attach.js'));
  const connection = await connectBridge({ role });
  const disconnect = () => connection.close();
  let remove;
  try {
    const { hello } = connection;
    const { access } = hello;
    check(!connection.sshHost && hello.protocol === 3 && hello.brokerInstanceId === brokerInstanceId,
      'STALE_INSTANCE');
    check(access.role === role && access.displayName === client + '-viewer' &&
      (access.sessions === '*' || access.sessions.includes(session)) &&
      ['read', 'attach', ...(role === 'human' ? ['human-input'] : [])].every(p => access.permissions.includes(p)),
    'FORBIDDEN');
    const input = chord ? (await import('./antigravity/keys.mjs')).viewerKeys(
      process.stdin, connection, (await import(module('viewer-input.js'))).viewerInput, module('windows-input.ps1')) : process.stdin;
    process.once('SIGHUP', disconnect);
    process.stdout.on('error', disconnect);
    await attachTerminal({
      hello, on: connection.on.bind(connection), once: connection.once.bind(connection), off: connection.off.bind(connection),
      async request(method, params) {
        const result = await connection.request(method, params);
        if (method === 'view-ready') {
          if (chord) input.invalidate();
          check(result.state === 'attached' && result.kind === 'manual' && result.sessionId === session &&
            result.viewId === params.viewId && result.ownerId === access.principalId && result.viewerPid === process.pid &&
            result.readOnly === (role === 'observer'), 'VIEW_NOT_READY');
          if (readyPath) remove = publish(readyPath, { session, brokerInstanceId, viewId: result.viewId, pid: process.pid,
            principalId: access.principalId, role, displayName: access.displayName, readOnly: result.readOnly });
        }
        return result;
      },
    }, session, undefined, { input, alternatePrefix: Boolean(chord) });
  } finally {
    process.off('SIGHUP', disconnect);
    connection.close();
    remove?.();
  }
}

main().catch(error => {
  // Never echo command parameters, paths, credential contents or terminal text.
  const code = /^[A-Z][A-Z0-9_]+$/.test(error.code) ? error.code : 'VIEW_FAILED';
  console.error('VTB viewer: ' + code);
  process.exitCode = 1;
});
