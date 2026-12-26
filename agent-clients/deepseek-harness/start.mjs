// Run from an operator terminal. DSH's probe and serving processes never issue grants.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { bridge, checkEnvironment, clientEnvironment, selectedBinding, selection, state } from './client.mjs';

const cli = fileURLToPath(new URL('cli.js', bridge));
const runtime = join(state, 'runtime');
const { values } = parseArgs({ options: { binding: { type: 'string' }, stop: { type: 'boolean' } } });

function run(env, ...args) {
  const output = execFileSync(process.execPath, [cli, ...args], {
    env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, timeout: 65000,
  });
  return JSON.parse(output);
}

function main() {
  checkEnvironment();
  const local = { VTB_RUNTIME_DIR: runtime };
  if (values.stop) {
    if (values.binding !== undefined) throw Error('--stop applies only to the dedicated broker.');
    return run(local, 'stop');
  }

  const enroll = values.binding === undefined && !existsSync(selection);
  let client;
  if (!enroll) client = clientEnvironment(values.binding === undefined ? selectedBinding() : resolve(values.binding));
  if (enroll || client.VTB_RUNTIME_DIR === runtime) {
    const started = run(local, 'start');
    const pinned = { ...local, VTB_BROKER_INSTANCE_ID: started.brokerInstanceId };
    const info = run(pinned, 'info');
    if (info.protocol !== 3 || info.health.status !== 'ready' || info.access.role !== 'control' ||
        info.runtimeDirectory !== runtime || info.cliPath !== cli) throw Error('Unexpected local VTB broker.');
    if (enroll) {
      const permissions = ['read', 'history', 'create', 'lease', 'input', 'open', 'focus', 'close-view', 'close', 'forget'];
      const grant = run(pinned, 'grant', '--managed', '--role', 'agent', '--name', 'dsh',
        '--require-conversation', ...permissions.flatMap(p => ['--allow', p]));
      client = clientEnvironment(grant.bindingFile);
    }
  }

  // Never start, stop or issue grants on an external broker.
  const info = run(client, 'info');
  if (info.protocol !== 3 || info.health.status !== 'ready' || info.access.displayName !== 'dsh' ||
      info.access.role !== 'agent' || !info.access.requireConversation) {
    throw Error('Expected a ready Protocol 3 broker and a conversation-bound dsh agent.');
  }
  if (enroll || values.binding !== undefined) {
    mkdirSync(state, { recursive: true, mode: 0o700 });
    writeFileSync(selection, JSON.stringify({ binding: client.VTB_CREDENTIAL_FILE }) + '\n', { mode: 0o600 });
  }
  return { status: info.health.status, version: info.version, protocol: info.protocol,
    brokerInstanceId: info.brokerInstanceId, agent: info.access.displayName, principalId: info.access.principalId };
}

try {
  console.log(JSON.stringify(main()));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
