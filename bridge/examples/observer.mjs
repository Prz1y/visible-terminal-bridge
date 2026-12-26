import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';

const permissionProfile = process.env.CODEX_PERMISSION_PROFILE;
if (permissionProfile !== undefined && !/^:?danger-full-access$/.test(permissionProfile)) {
  throw Error('Restricted profile');
}
const file = name => join(process.env.VTB_RUNTIME_DIR, name);
const { endpoint, protocol, runtimeId, brokerInstanceId, pid } = JSON.parse(await readFile(file('broker.json'), 'utf8'));
if (protocol !== 3 || !brokerInstanceId) throw Error('Upgrade required');
const { principalId, token } = JSON.parse(await readFile(process.env.VTB_CREDENTIAL_FILE, 'utf8'));
const socket = createConnection(endpoint);
const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
let id = 0;
async function call(method, params = {}) {
  socket.write(JSON.stringify({ id: ++id, method, params, brokerInstanceId }) + '\n');
  const reply = JSON.parse((await lines.next()).value);
  if (reply.id !== id || reply.error) throw Error(reply.error?.code || 'Invalid response');
  return reply.result;
}
try {
  const hello = await call('hello', { minProtocol: 3, maxProtocol: 3,
    principalId, token, permissionProfile, role: 'observer', requireCapabilities: ['list', 'snapshot'] });
  if (hello.protocol !== 3) throw Error('Unsupported version');
  if (hello.runtimeId !== runtimeId || hello.brokerInstanceId !== brokerInstanceId || hello.pid !== pid) throw Error('Stale instance');
  const [first] = await call('list');
  if (first) console.log((await call('snapshot', { session: first.id })).revision);
} finally {
  socket.end();
}
