import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// The bundle can live in a checkout, inside the package, or beside node_modules.
const base = new URL('../../', import.meta.url);
const root = [new URL('bridge/', base), base, new URL('node_modules/visible-terminal-bridge/', base)]
  .find(directory => {
    const manifest = new URL('package.json', directory);
    return existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name === 'visible-terminal-bridge';
  });
if (!root) throw Error('Keep the DSH adapter under agent-clients beside the VTB runtime.');
export const bridge = new URL('src/', root);
export const cli = fileURLToPath(new URL('cli.js', bridge));
const local = new URL('../direct.mjs', import.meta.url);
export const direct = existsSync(local) ? local : new URL('agent-clients/direct.mjs', root);
export const viewer = fileURLToPath(new URL('./view.mjs', direct));
const { isBindingFile } = await import(new URL('bindings.js', bridge));

export const state = fileURLToPath(new URL('./.local/', import.meta.url));
export const selection = join(state, 'client.json');

export function checkEnvironment() {
  if (Object.keys(process.env).some(key => /^VTB_/i.test(key) && key.toUpperCase() !== 'VTB_AUTO_TAKEOVER')) {
    throw Error('Remove inherited VTB connection overrides before starting the DSH adapter.');
  }
}

function privateJSON(file) {
  // JSON parse diagnostics may include bytes from the selector or binding.
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw Error('Cannot read the DSH selector or binding. Check the local assignment.'); }
}

export function selectedClient() {
  if (!existsSync(selection)) throw Error('Run node start.mjs in the DeepSeek Harness bundle first.');
  return privateJSON(selection) ?? {};
}

export function selectedBinding() {
  return selectedClient().binding;
}

// A viewer binding is a public assignment, never an agent credential. Only
// the interactive viewer opens the separate human connection.
export function viewerIdentity(binding, runtime) {
  if (typeof binding !== 'string' || !isAbsolute(binding) || !isBindingFile(binding) ||
      relative(runtime, dirname(binding)) !== '' || !existsSync(binding)) {
    throw Error('Select a dsh-viewer binding in the assigned VTB runtime.');
  }
  const { policy, principalId, brokerInstanceId } = privateJSON(binding) ?? {};
  if (policy?.displayName !== 'dsh-viewer' || policy.role !== 'human' ||
      !['read', 'attach', 'human-input'].every(p => policy.permissions?.includes(p))) {
    throw Error('Expected a dedicated dsh-viewer human grant.');
  }
  return { principalId, brokerInstanceId, sessions: policy.sessions };
}

export function clientEnvironment(binding) {
  if (typeof binding !== 'string' || !isAbsolute(binding) || !isBindingFile(binding) || !existsSync(binding)) {
    throw Error('Missing or revoked managed binding. Select an authorized binding with --binding.');
  }
  // Reject a different client's selector before connecting. VTB verifies the
  // runtime, ACL, credential and current principal on each actual request.
  const policy = privateJSON(binding)?.policy;
  if (policy?.displayName !== 'dsh' || policy.role !== 'agent' || policy.requireConversation !== true) {
    throw Error('Expected a conversation-bound dsh agent. Keep each client on its own grant.');
  }
  return { VTB_RUNTIME_DIR: dirname(binding), VTB_CREDENTIAL_FILE: binding };
}
