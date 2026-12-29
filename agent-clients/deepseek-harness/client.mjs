import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = new URL('../../', import.meta.url);
const local = new URL('../direct.mjs', import.meta.url);
export const state = fileURLToPath(new URL('./.local/', import.meta.url));
export const selection = join(state, 'client.json');

// Only a provisioned clients/ bundle may consult its parent's active.json.
// A missing or invalid active version must never select a different install.
function managedRuntime() {
  const marker = join(state, 'managed.json');
  if (basename(fileURLToPath(base)) !== 'clients' || !lstatSync(marker, { throwIfNoEntry: false })) return;
  const reject = () => { throw Error('Invalid managed VTB installation. Check the active version and rerun client setup.'); };
  function regular(file) {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || relative(file, realpathSync(file)) !== '') reject();
    return file;
  }
  try {
    if (privateJSON(regular(marker))?.format !== 1) reject();
    const index = privateJSON(regular(fileURLToPath(new URL('../active.json', base))));
    const version = index?.active;
    const record = index?.versions?.[version];
    const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
    if (index?.format !== 1 || index.name !== 'visible-terminal-bridge' || typeof version !== 'string' ||
        !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(version) ||
        !digest(record?.sha256) || !digest(record.manifest)) reject();
    const active = new URL('../install/' + version + '/node_modules/visible-terminal-bridge/', base);
    const pkg = privateJSON(regular(fileURLToPath(new URL('package.json', active))));
    if (pkg?.name !== index.name || pkg.version !== version) reject();
    for (const file of ['src/cli.js', 'src/bindings.js']) regular(fileURLToPath(new URL(file, active)));
    for (const url of [local, new URL('../view.mjs', import.meta.url)]) regular(fileURLToPath(url));
    return active;
  } catch { reject(); }
}

// Unmanaged bundles can live in a checkout, inside the package, or beside node_modules.
const root = managedRuntime() ?? [new URL('bridge/', base), base, new URL('node_modules/visible-terminal-bridge/', base)]
  .find(directory => {
    const manifest = new URL('package.json', directory);
    return existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name === 'visible-terminal-bridge';
  });
if (!root) throw Error('Keep the DSH adapter under agent-clients beside the VTB runtime.');
export const bridge = new URL('src/', root);
export const cli = fileURLToPath(new URL('cli.js', bridge));
export const direct = existsSync(local) ? local : new URL('agent-clients/direct.mjs', root);
export const viewer = fileURLToPath(new URL('./view.mjs', direct));
const { isBindingFile } = await import(new URL('bindings.js', bridge));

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
