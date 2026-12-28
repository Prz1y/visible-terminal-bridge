// Run from an operator terminal. The DSH tools never issue grants.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { checkEnvironment, cli, clientEnvironment, selectedClient, selection, state, viewerIdentity } from './client.mjs';

const runtime = join(state, 'runtime');
const { values } = parseArgs({ options: {
  binding: { type: 'string' }, stop: { type: 'boolean' }, viewer: { type: 'boolean' },
  'viewer-binding': { type: 'string' },
} });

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
    if (Object.keys(values).length !== 1) throw Error('--stop applies only to the dedicated broker.');
    return run(local, 'stop');
  }

  if (values.viewer && values['viewer-binding'] !== undefined) throw Error('Select a single viewer assignment.');
  const previous = existsSync(selection) ? selectedClient() : {};
  const enroll = values.binding === undefined && !existsSync(selection);
  let client;
  if (!enroll) client = clientEnvironment(values.binding === undefined ? previous.binding : resolve(values.binding));
  if (values.viewer && !enroll && client.VTB_RUNTIME_DIR !== runtime) {
    throw Error('Use --viewer-binding with a shared broker.');
  }
  let viewerBinding = values['viewer-binding'] === undefined
    ? (client && previous.binding === client.VTB_CREDENTIAL_FILE ? previous.viewerBinding : undefined)
    : resolve(values['viewer-binding']);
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
    if (values.viewer && !viewerBinding) {
      const permissions = ['read', 'history', 'attach', 'human-input', 'private-input', 'resize'];
      viewerBinding = run(pinned, 'grant', '--managed', '--role', 'human', '--name', 'dsh-viewer',
        '--all-sessions', ...permissions.flatMap(p => ['--allow', p])).bindingFile;
    }
  }

  // Never start, stop or issue grants on an external broker.
  const info = run(client, 'info');
  if (info.protocol !== 3 || info.health.status !== 'ready' || info.access.displayName !== 'dsh' ||
      info.access.role !== 'agent' || !info.access.requireConversation) {
    throw Error('Expected a ready Protocol 3 broker and a conversation-bound dsh agent.');
  }
  if (viewerBinding) {
    const viewer = viewerIdentity(viewerBinding, client.VTB_RUNTIME_DIR);
    if (viewer.brokerInstanceId !== info.brokerInstanceId || viewer.principalId === info.access.principalId) {
      throw Error('The selected viewer belongs to a different broker or uses the agent identity.');
    }
  }
  if (enroll || values.binding !== undefined || viewerBinding !== previous.viewerBinding) {
    mkdirSync(state, { recursive: true, mode: 0o700 });
    writeFileSync(selection, JSON.stringify({ binding: client.VTB_CREDENTIAL_FILE, viewerBinding }) + '\n', { mode: 0o600 });
  }
  return { status: info.health.status, version: info.version, protocol: info.protocol,
    brokerInstanceId: info.brokerInstanceId, agent: info.access.displayName, principalId: info.access.principalId,
    panel: Boolean(viewerBinding) };
}

try {
  console.log(JSON.stringify(main()));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
