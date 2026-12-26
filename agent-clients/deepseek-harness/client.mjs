import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep the adapter beside either the source tree or a versioned npm prefix.
const checkout = new URL('../../bridge/', import.meta.url);
const root = existsSync(new URL('package.json', checkout))
  ? checkout : new URL('../../node_modules/visible-terminal-bridge/', import.meta.url);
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
