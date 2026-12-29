import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { invokeOnClient } from '../src/adapter.js';
import { contract } from '../src/protocol.js';
import { TerminalSession } from '../src/session.js';
import { cwd, isolated } from './wire.js';

// Compatibility is negotiated before any possibly destructive call.
const old = { hello: { capabilities: ['acquire', 'acquire.includeSnapshot', 'input.handoff', 'release'] } };
for (const [op, params] of [
  ['release', { handoff: { summary: 'ready' } }],
  ['acquire', { includeSnapshot: true, includeHandoff: true }],
]) await assert.rejects(invokeOnClient(old, op, params), { code: 'CAPABILITY_UNAVAILABLE' });

// Exercise a parser backlog without relying on the PTY's packet boundaries.
const backlog = new TerminalSession({ program: 'fixture' });
try {
  const from = randomUUID();
  const first = backlog.acquire('first', from);
  backlog.observed(from, first.control);
  backlog.release(first.lease, from, undefined, { summary: 'old screen' }, 'first');
  backlog.enqueueOutput('still parsing');
  const second = backlog.acquire('second', randomUUID(), undefined, undefined, true);
  assert.equal(second.handoff.revision, backlog.revision);
  assert.equal(second.handoff.stale, true);
  await backlog.pending;
  backlog.observed(second.control.principalId, second.control);
  backlog.release(second.lease, second.control.principalId, undefined, { summary: 'parsed' }, 'second');
  assert.equal(backlog.acquire('next', from, undefined, undefined, true).handoff.stale, false);
} finally {
  backlog.dispose();
}

await isolated(async ({ peer, hello, file }) => {
  async function login(role, credential = hello) {
    const c = await peer();
    const info = await c.call('hello', { minProtocol: 3, maxProtocol: 3,
      ...credential, role, requireCapabilities: ['release.handoff'] });
    return { ...c, ...info.access };
  }
  const admin = await login('control');
  const fixture = { program: process.execPath, args: ['test/tui-fixture.js'], cwd };
  const { id: session, pid } = await admin.call('create', fixture);
  assert.ok((await admin.call('wait', { session, text: 'BRIDGE_TUI_READY' })).matched);
  async function issue(permissions, sessions = [session]) {
    const { principalId } = await admin.call('grant', { role: 'agent', displayName: 'same-name',
      requireConversation: true, permissions, sessions, views: [] });
    return login('agent', JSON.parse(await readFile(file('client-' + principalId + '.json'), 'utf8')));
  }
  const a = await issue(['read', 'lease', 'input']);
  const b = await issue(['read', 'lease']);
  const blocked = await issue(['read', 'lease'], []);
  const blind = await issue(['lease']);
  const spectator = await login('observer');
  const one = { session, conversationId: randomUUID() }, two = { session, conversationId: randomUUID() };
  const take = { agent: 'untrusted', includeSnapshot: true, includeHandoff: true };
  const handoff = { phase: 'running', summary: 'handoff-' + randomUUID(), next: '核对结果', caution: 'No replay', artifact: 'run log.txt' };
  const first = await a.call('acquire', { ...one, ...take });
  assert.equal(first.handoff, undefined);
  const writer = { ...one, lease: first.lease };
  const { token } = JSON.parse(await readFile(file('client-' + a.principalId + '.json'), 'utf8'));
  for (const malformed of [{}, { summary: ' ' }, { summary: 'a\r\nb' }, { summary: 'a\u202eb' },
    { ...handoff, phase: 'guessed' }, { ...handoff, lastInput: 'submitted' }, { ...handoff, command: 'a' }, { ...handoff, token: 'b' }, { ...handoff, principalId: a.principalId },
    { ...handoff, next: 'x'.repeat(513) }, { ...handoff, caution: 'x'.repeat(257) },
    { ...handoff, summary: first.lease.toUpperCase() }, { ...handoff, summary: one.conversationId.toUpperCase() },
    { ...handoff, artifact: 'accidental copy ' + token }]) {
    await a.denied('INVALID_PARAMS', 'release', { ...writer, handoff: malformed });
  }
  await a.denied('AGENT_CONTROL', 'release', { ...writer, ...two, handoff });
  await b.denied('AGENT_CONTROL', 'release', { ...writer, handoff });
  const reply = await a.call('input', { ...writer, keys: ['left'], expectRevision: first.snapshot.revision,
    observe: { text: 'BRIDGE_TUI_LEFT', settleQuietMs: 150, timeoutMs: 5000 } });
  assert.equal(reply.reason, 'matched');
  const sent = await a.call('release', { ...writer, handoff });
  assert.ok(!('handoff' in sent));
  await a.denied('LEASE_REVOKED', 'release', { ...writer, handoff });
  await blocked.denied('FORBIDDEN', 'acquire', { ...two, ...take });
  await blind.denied('FORBIDDEN', 'acquire', { ...two, ...take });
  await spectator.denied('FORBIDDEN', 'acquire', { ...two, ...take });
  await b.denied('INVALID_PARAMS', 'acquire', { ...two, agent: 'b', includeHandoff: true });
  let log;
  for (let i = 0; i < 100; i++) {
    log = await admin.call('logs', { session, details: true, limit: 100 });
    if (!log.status.pending) break;
    await delay(25);
  }
  assert.ok(log.entries.some(e => e.action === 'release' && e.outcome === 'accepted'));
  const visible = JSON.stringify([await spectator.call('snapshot', { session }),
    await spectator.call('list', { details: true }), log]);
  for (const hidden of [handoff.summary, token, one.conversationId, first.lease]) assert.ok(!visible.includes(hidden));
  const next = await b.call('acquire', { ...two, ...take });
  assert.ok(contract.acquire.result.safeParse(next).success);
  assert.notEqual(a.principalId, b.principalId);
  assert.equal(next.snapshot.pid, pid);
  if (next.snapshot.revision !== reply.snapshot.revision) assert.ok(next.handoff.stale);
  assert.equal(next.snapshot.activity.revision, next.snapshot.revision);
  assert.equal(next.snapshot.activity.retained, undefined);
  assert.deepEqual(next.handoff, { ...handoff, lastInput: 'submitted', from: 'same-name', principalId: a.principalId,
    generation: sent.generation, revision: reply.snapshot.revision, at: next.handoff.at, stale: next.handoff.stale });
  await b.call('release', { ...two, lease: next.lease });
  console.log('PASS scoped handoff with authenticated source, fresh snapshot, strict content and no audit disclosure');

  const write = await a.call('acquire', { ...one, ...take });
  assert.ok(!('handoff' in write));
  await a.call('input', { ...one, lease: write.lease, keys: ['right'] });
  await a.call('release', { ...one, lease: write.lease, handoff });
  a.socket.destroy();
  const late = await b.call('acquire', { ...two, ...take });
  assert.equal(late.handoff.revision, write.snapshot.revision);
  assert.ok(late.handoff.stale);
  await b.call('release', { ...two, lease: late.lease, handoff });
  const legacy = await blind.call('acquire', { ...one, agent: 'old' });
  assert.ok(!('handoff' in legacy));
  await blind.denied('FORBIDDEN', 'release', { ...one, lease: legacy.lease, handoff });
  await blind.call('release', { ...one, lease: legacy.lease });
  const unread = await b.call('acquire', { ...two, agent: 'no screen' });
  await b.denied('SCREEN_REQUIRED', 'release', { ...two, lease: unread.lease, handoff });
  await b.call('snapshot', two);
  await b.call('release', { ...two, lease: unread.lease, handoff });
  await admin.call('revoke', { principalId: b.principalId });
  const after = await admin.call('acquire', { session, ...take });
  assert.ok(!('handoff' in after));
  await admin.call('release', { session, lease: after.lease, handoff });
  const person = await login('human');
  const { viewId } = await person.call('attach', { session, cols: 100, rows: 30 });
  await person.call('human-takeover', { viewId });
  await person.call('human-grant', { viewId });
  const returned = await admin.call('acquire', { session, ...take });
  assert.ok(!('handoff' in returned));
  await admin.call('release', { session, lease: returned.lease });
  await person.call('detach', { viewId });
  const { ref } = await admin.call('secret', { value: randomUUID() });
  const privateSession = (await admin.call('create', { ...fixture, envRefs: { TEST_VALUE: ref } })).id;
  const confidential = await admin.call('acquire', { session: privateSession, ...take });
  const release = { session: privateSession, lease: confidential.lease };
  await admin.denied('PRIVATE_SESSION', 'release', { ...release, handoff });
  await admin.call('release', release);
  console.log('PASS single-use delivery, stale input, reconnect, legacy acquisition, revocation, human and private controls');
}, { VTB_AUDIT: '1' });
