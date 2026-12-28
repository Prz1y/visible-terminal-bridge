import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { cwd, exec, isolated } from './wire.js';

// Count bytes in the PTY so an erroneous write is visible even if its receipt said otherwise.
const counter = `
  let n = 0;
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', data => {
    for (const c of data) if (/[ABCHX]/.test(c)) console.log('STEP_' + (++n) + '_' + c);
  });
  console.log('COUNTER_READY');
`;

await isolated(async ({ env, file, info, peer, hello }) => {
  const admin = await peer();
  await admin.call('hello', { ...hello, role: 'control' });
  const { id: session, pid } = await admin.call('create', { cwd, program: process.execPath, args: ['-e', counter] });
  assert.ok((await admin.call('wait', { session, text: 'COUNTER_READY' })).matched);
  const human = await peer();
  await human.call('hello', { ...hello, role: 'human' });
  const { viewId } = await human.call('attach', { session, cols: 100, rows: 30 });

  const { VTB_RUNTIME_DIR, ...childEnv } = env;
  const entry = join(cwd, '..', 'agent-clients', 'direct.mjs');
  const selectors = [], children = [];
  const selectorPath = path => process.platform === 'win32' ? path.replaceAll('\\', '/') : path;
  async function issue(name) {
    const grant = await admin.call('grant', { role: 'agent', displayName: name, requireConversation: true,
      permissions: ['read', 'lease', 'input'], sessions: [session], views: [] });
    const selector = file(name + '.env');
    await writeFile(selector, [
      "VTB_RUNTIME_DIR='" + selectorPath(VTB_RUNTIME_DIR) + "'",
      "VTB_CREDENTIAL_FILE='" + selectorPath(file('client-' + grant.principalId + '.json')) + "'",
      'VTB_BROKER_INSTANCE_ID=' + info.brokerInstanceId, '',
    ].join('\n'), { flag: 'wx', mode: 0o600 });
    selectors.push(selector);
    return { name, selector, principalId: grant.principalId };
  }
  async function start({ name, selector, principalId }, thread = randomUUID()) {
    const child = spawn(process.execPath, [entry, '--client', name, '--env-file', selector], {
      cwd, env: { ...childEnv, CODEX_THREAD_ID: thread }, windowsHide: true, timeout: 60000, stdio: ['pipe', 'pipe', 'inherit'],
    });
    const closed = once(child, 'close');
    children.push({ child, closed });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    async function receive() {
      const line = await lines.next();
      assert.ok(!line.done, 'Premature direct client exit: ' + name);
      assert.ok(!/"(?:lease|conversationId|token)"\s*:/.test(line.value), 'Private writer state leaked');
      assert.ok(!line.value.includes(thread), 'Conversation ID leaked');
      return JSON.parse(line.value);
    }
    const ready = await receive();
    assert.equal(ready.protocol, 3);
    assert.equal(ready.version, info.version);
    assert.equal(ready.health.status, 'ready');
    assert.equal(ready.access.principalId, principalId);
    assert.deepEqual(ready.sessions.map(s => s.id), [session]);
    function send(op, params = {}) {
      child.stdin.write(JSON.stringify({ op, ...(op === 'quit' ? {} : { session }), ...params }) + '\n');
      return receive();
    }
    async function call(op, params, expected) {
      const result = await send(op, params);
      assert.equal(result.error?.code, expected, name + ' ' + op);
      return result;
    }
    async function step(held, text, marker) {
      assert.equal(held.snapshot.pid, pid);
      const reply = await call('input', { text, expectRevision: held.snapshot.revision,
        observe: { text: marker, timeoutMs: 5000 } });
      assert.equal(reply.reason, 'matched');
      assert.ok(reply.submitted && reply.operationId);
      return reply;
    }
    return { call, send, step, closed, end: () => child.stdin.end() };
  }

  try {
    const codex = await issue('codex'), antigravity = await issue('antigravity');
    const thread = randomUUID();
    const [a, b, sibling] = await Promise.all([start(codex, thread), start(antigravity), start(codex)]);
    const first = await a.call('acquire');
    await b.call('acquire', {}, 'AGENT_CONTROL');
    await a.call('input', { text: 'X' }, 'INVALID_INPUT');
    await a.call('input', { text: 'X', expectRevision: first.snapshot.revision, lease: randomUUID() }, 'INVALID_PARAMS');
    const { operationId, snapshot: observed } = await a.step(first, 'A', 'STEP_1_A');
    const { stdout } = await exec(process.execPath, [entry, '--client', codex.name, '--env-file', codex.selector,
      '--read', session], { cwd, env: childEnv, windowsHide: true, timeout: 20000 });
    const quick = JSON.parse(stdout);
    assert.equal(quick.snapshot.id, session);
    assert.equal(quick.snapshot.control.owner, 'agent');
    assert.equal(quick.snapshot.control.generation, first.control.generation);
    assert.ok(!Object.hasOwn(quick, 'lease'));
    assert.equal((await a.call('status', { operationId })).state, 'submitted');
    assert.equal((await b.call('status', { operationId })).state, 'unknown');
    // A second chat using the very same grant must still get its own conversation.
    assert.equal((await sibling.call('status', { operationId })).state, 'unknown');
    await sibling.call('acquire', {}, 'AGENT_CONTROL');
    sibling.end();
    assert.equal((await sibling.closed)[0], 0);
    assert.equal((await a.call('renew')).generation, first.control.generation);
    const rejected = { text: 'X', expectRevision: first.snapshot.revision };
    await a.call('input', rejected, 'SCREEN_CHANGED');

    // A control-only change can leave the screen revision unchanged. Pass both cursors.
    const { snapshot } = await b.call('events');
    const [changed, released] = await Promise.all([
      b.call('events', { since: snapshot.revision, generation: snapshot.control.generation, timeoutMs: 5000 }),
      a.call('release'),
    ]);
    const { control } = changed.event?.info ?? changed.snapshot;
    assert.equal(released.session, session);
    assert.equal(released.brokerInstanceId, info.brokerInstanceId);
    assert.equal(released.lastSeenRevision, observed.revision);
    assert.equal(control.owner, 'available');
    assert.equal(control.generation, released.generation);
    const next = await b.call('acquire');
    assert.ok(next.snapshot.lines.includes('STEP_1_A'));
    await a.call('input', rejected, 'LEASE_REQUIRED');
    const second = await b.step(next, 'B', 'STEP_2_B');
    console.log('PASS direct writer handoff, isolated receipts, guarded input and control notifications');

    await human.call('human-takeover', { viewId });
    await b.call('input', { text: 'X', expectRevision: second.snapshot.revision }, 'LEASE_REVOKED');
    await a.call('acquire', {}, 'HUMAN_CONTROL');
    await human.call('human-input', { viewId, text: 'H' });
    assert.ok((await a.call('wait', { text: 'STEP_3_H', timeoutMs: 5000 })).matched);
    await human.call('human-grant', { viewId });
    const last = await a.call('acquire');
    assert.ok(last.snapshot.lines.includes('STEP_3_H'));
    await a.step(last, 'C', 'STEP_4_C');
    await a.call('release');
    console.log('PASS human takeover, rejected stale lease and explicit handback on one PTY');

    const clients = [a, b];
    const race = await Promise.all(clients.map(client => client.send('acquire')));
    const winner = race.findIndex(result => result.snapshot?.pid === pid);
    assert.ok(winner >= 0);
    assert.equal(race[1 - winner].error?.code, 'AGENT_CONTROL');
    const writer = clients[winner], other = clients[1 - winner];
    assert.ok((await writer.call('quit')).quit);
    assert.equal((await writer.closed)[0], 0);
    await other.call('acquire');
    // EOF during a blocked observation must release the writer before the wait expires.
    const blocked = other.send('wait', { text: 'NEVER_WRITTEN', timeoutMs: 15000 });
    await delay(150);
    const eof = performance.now();
    other.end();
    assert.equal((await blocked).error?.code, 'DISCONNECTED');
    assert.equal((await other.closed)[0], 0);
    assert.ok(performance.now() - eof < 10000, 'EOF did not interrupt the pending wait promptly');
    const final = await admin.call('snapshot', { session });
    assert.equal(final.control.owner, 'available');
    assert.equal(final.status, 'running');
    assert.deepEqual(final.lines.filter(line => line.startsWith('STEP_')), ['STEP_1_A', 'STEP_2_B', 'STEP_3_H', 'STEP_4_C']);
    console.log('PASS one winner, quit and EOF release control without closing the PTY, exactly A B H C');

    const resumed = await start(codex, thread);
    assert.equal((await resumed.call('status', { operationId })).state, 'submitted');
    await resumed.call('input', rejected, 'LEASE_REQUIRED');
    resumed.end();
    assert.equal((await resumed.closed)[0], 0);
    console.log('PASS the original Codex thread can recover receipts without inheriting a lease');
  } finally {
    for (const { child } of children) if (child.exitCode === null) child.stdin.end();
    await Promise.all(children.map(({ closed }) => closed));
    await Promise.all(selectors.map(selector => unlink(selector)));
  }
});
