import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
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
const { isBindingFile } = await import(new URL('bindings.js', bridge));

export const state = fileURLToPath(new URL('./.local/', import.meta.url));
export const selection = join(state, 'client.json');

export function checkEnvironment() {
  if (Object.keys(process.env).some(key => /^VTB_/i.test(key) && key.toUpperCase() !== 'VTB_AUTO_TAKEOVER')) {
    throw Error('Remove inherited VTB connection overrides before starting the DSH adapter.');
  }
}

export function selectedBinding() {
  if (!existsSync(selection)) throw Error('Run node start.mjs in the DeepSeek Harness bundle first.');
  return JSON.parse(readFileSync(selection, 'utf8')).binding;
}

export function clientEnvironment(binding) {
  if (typeof binding !== 'string' || !isAbsolute(binding) || !isBindingFile(binding) || !existsSync(binding)) {
    throw Error('Missing or revoked managed binding. Select an authorized binding with --binding.');
  }
  // Reject a different client's selector before connecting. VTB verifies the
  // runtime, ACL, credential and current principal on each actual request.
  const { policy } = JSON.parse(readFileSync(binding, 'utf8'));
  if (policy?.displayName !== 'dsh' || policy.role !== 'agent' || policy.requireConversation !== true) {
    throw Error('Expected a conversation-bound dsh agent. Keep each client on its own grant.');
  }
  return { VTB_RUNTIME_DIR: dirname(binding), VTB_CREDENTIAL_FILE: binding };
}
