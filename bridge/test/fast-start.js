import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { invokeOnClient } from '../src/adapter.js';
import { cliPath, cwd, exec, isolated } from './wire.js';

// Do not re-negotiate every read. Only cache the boolean on this connection.
for (const [delta, discover] of [[true, false], [false, false], [true, true]]) {
  const calls = [];
  const connection = {
    hello: { capabilities: ['info', 'snapshot'] },
    async request(method, params) {
      calls.push(method);
      if (method === 'info') return { capabilities: { observe: delta ? ['delta'] : [] } };
      assert.equal(params.preferDelta, delta || undefined);
      return { revision: calls.length, modes: {} };
    },
  };
  const send = (method, params = {}) => invokeOnClient(connection, method, params, { compact: true, exact: true });
  if (discover) await send('info');
  assert.equal((await send('snapshot', { since: 0 })).revision, 2);
  assert.equal((await send('snapshot', { since: 1 })).revision, 3);
  assert.deepEqual(calls, ['info', 'snapshot', 'snapshot']);
  await send('info');
  assert.equal(calls.at(-1), 'info');
}
console.log('PASS one delta negotiation per authenticated connection, including a broker without deltas');

await isolated(async ({ peer, hello, env, info, file, cli }) => {
  const owner = await peer();
  await owner.call('hello', { ...hello, role: 'control' });
  const task = await cli('new', '--program', process.execPath, '--', '-e',
    "process.stdin.setRawMode(true);let n=0;process.stdin.on('data',b=>console.log('REPLY_'+(++n)+'_'+b));" +
    "console.log('VTB_READY');setTimeout(()=>{},90000)");
  const session = task.id;
  assert.ok((await cli('wait', session, '--text', 'VTB_READY')).matched);
  const named = await owner.call('grant', { role: 'agent', displayName: 'codex',
    permissions: ['read', 'lease', 'input'], sessions: [session], views: [] });
  const selector = file('fast.env');
  const { VTB_RUNTIME_DIR, ...clean } = env;
  const format = path => process.platform === 'win32' ? path.replaceAll('\\', '/') : path;
  await writeFile(selector, [
    "VTB_RUNTIME_DIR='" + format(VTB_RUNTIME_DIR) + "'",
    "VTB_CREDENTIAL_FILE='" + format(file('client-' + named.principalId + '.json')) + "'",
    'VTB_BROKER_INSTANCE_ID=' + info.brokerInstanceId, '',
  ].join('\n'));
  const entry = join(cwd, '..', 'agent-clients/direct.mjs');
  const args = [entry, '--client', 'codex', '--env-file', selector, '--acquire', session];
  const options = { cwd, windowsHide: true, timeout: 40000 };
  function release(payload, ...flags) {
    return new Promise((resolve, reject) => {
      const proc = execFile(process.execPath, [cliPath, 'release', session, '--handoff-stdin', ...flags],
        { ...options, env }, (err, stdout, stderr) => {
          if (err) reject(JSON.parse(stderr).error);
          else resolve(JSON.parse(stdout));
        });
      proc.stdin.end(payload);
    });
  }
  try {
    for (const extra of [['--once'], ['--read', session]]) {
      await assert.rejects(exec(process.execPath, [...args, ...extra], { ...options, env: clean }),
        error => JSON.parse(error.stderr).error.code === 'INVALID_ARGUMENTS');
    }
    const current = await cli('acquire', session, '--agent', 'first', '--include-snapshot');
    const handoff = { summary: 'Started once', next: '检查输出', caution: 'Do not resend', artifact: 'results/test.log' };
    await assert.rejects(release('{"secret":"unfinished'), { code: 'INVALID_INPUT' });
    await assert.rejects(release('{}', '--lease-stdin'), { code: 'INVALID_ARGUMENTS' });
    assert.equal((await release(JSON.stringify({ lease: current.lease, handoff }))).owner, 'available');
    const child = spawn(process.execPath, args, { ...options, env: { ...clean, CODEX_THREAD_ID: randomUUID() } });
    const closed = once(child, 'close');
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const get = async () => {
      const { value, done } = await lines.next();
      assert.ok(!done);
      assert.doesNotMatch(value, /"(lease|conversationId|token)"\s*:/);
      return JSON.parse(value);
    };
    try {
      const first = await get();
      assert.equal(first.brokerInstanceId, info.brokerInstanceId);
      assert.equal(first.access.displayName, 'codex');
      assert.equal(first.snapshot.pid, task.pid);
      assert.equal(first.sessions, undefined);
      assert.equal(first.handoff.next, handoff.next);
      assert.equal(first.handoff.stale, false);
      assert.equal(first.control.owner, 'agent');
      assert.ok(first.snapshot.lines.includes('VTB_READY'));
      const operationId = randomUUID();
      const press = { op: 'input', session, text: 'X', operationId, expectRevision: first.snapshot.revision,
        observe: { text: 'REPLY_1_X', timeoutMs: 4000 } };
      child.stdin.write(JSON.stringify(press) + '\n');
      const sent = await get();
      assert.equal(sent.operationId, operationId);
      assert.equal(sent.reason, 'matched');
      assert.ok(sent.submitted);
      child.stdin.write(JSON.stringify({ op: 'status', session, operationId }) + '\n');
      assert.equal((await get()).state, 'submitted');
      child.stdin.write(JSON.stringify({ op: 'release', session, handoff: { summary: 'Checked once' } }) + '\n');
      assert.equal((await get()).owner, 'available');
      child.stdin.end('{"op":"quit"}\n');
      assert.equal((await get()).quit, true);
    } finally {
      child.stdin.end();
      await closed;
    }
    const received = await cli('acquire', session, '--agent', 'last', '--include-handoff');
    assert.equal(received.snapshot.pid, task.pid);
    assert.equal(received.handoff.summary, 'Checked once');
    assert.equal(received.handoff.from, 'codex');
    assert.equal(received.handoff.lastInput, 'submitted');
    assert.deepEqual(received.snapshot.lines.filter(s => s.startsWith('REPLY_')), ['REPLY_1_X']);
    console.log('PASS CLI piped note, explicit startup acquisition and direct handback on one PTY');
  } finally {
    await unlink(selector);
  }
});
