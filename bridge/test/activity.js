import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { OutputBuffer } from '../src/output.js';
import { activityOf } from '../src/activity.js';
import { TerminalSession } from '../src/session.js';
import { contract } from '../src/protocol.js';
import { cwd, isolated } from './wire.js';

const output = new OutputBuffer();
output.append('123世界🙂ok');
for (let tail = 4; tail <= 32; tail++) {
  const suffix = output.read({ tail });
  assert.equal(suffix.next, output.end);
  assert.equal(Buffer.byteLength(suffix.text), suffix.next - suffix.start);
  assert.ok(Buffer.byteLength(suffix.text) <= tail && '123世界🙂ok'.endsWith(suffix.text));
  assert.equal(suffix.gap, false);
}
output.clear();
output.append('公开');
assert.equal(output.read({ tail: 4096 }).gap, true);
assert.equal(output.read({ tail: 4 }).text, '开');
const sample = new TerminalSession({ program: 'fixture', captureOutput: true });
try {
  sample.enqueueOutput('Progress: 4/50');
  assert.ok(activityOf(sample, true).pendingBytes);
  await sample.pending;
  assert.deepEqual(activityOf(sample, false).progress, { source: 'counter', current: 4, total: 50 });
  assert.ok(!('retained' in activityOf(sample, false)));
  sample.enqueueOutput('\r\x1b[KJobs: 4 (f=4): [w(4)][ 42.3%][w=50MiB/s]');
  await sample.pending;
  assert.deepEqual(activityOf(sample, false).progress, { source: 'fio', percent: 42.3 });
  sample.enqueueOutput('\r\x1b[Kconsole.log("step 1/2")\r\nStep 7/4');
  await sample.pending;
  assert.equal(activityOf(sample, false).progress, undefined);
  sample.privateView = {};
  assert.equal(activityOf(sample, true), undefined);
} finally { sample.dispose(); }
console.log('PASS UTF-8 tail alignment, gap reporting and bounded visible counter/fio hints');

await isolated(async ({ peer, cli, hello, file }) => {
  const owner = await peer();
  await owner.call('hello', { ...hello, role: 'control', requireCapabilities: ['session.activity', 'output.tail'] });
  const { id: session } = await owner.call('create', {
    cwd, program: process.execPath, captureOutput: true,
    args: ['-e', "console.log('progress 7/19');setTimeout(()=>{},90000)"],
  });
  assert.ok((await owner.call('wait', { session, text: '7/19' })).matched);
  const [item] = await cli('list', '--activity');
  assert.equal(item.id, session);
  assert.equal(item.activity.progress.current, 7);
  assert.ok(item.activity.lastOutputAt);
  assert.equal(item.activity.retained.first, 0);
  assert.ok(contract.list.result.safeParse([item]).success);
  const latest = await cli('read', session, '--activity');
  assert.ok(contract.snapshot.result.safeParse(latest).success);
  assert.equal(latest.activity.revision, latest.revision);
  assert.equal((await owner.call('snapshot', { session })).activity, undefined);
  const tail = await cli('output', session, '--tail', '1024');
  assert.ok(tail.text.includes('progress 7/19'));
  assert.equal(tail.end, latest.activity.retained.end);
  await owner.denied('INVALID_PARAMS', 'output', { session, tail: 4, after: 1 });
  await owner.denied('INVALID_PARAMS', 'output', { session, tail: 4, limit: 4 });
  for (const permissions of [[], ['read']]) {
    const id = randomUUID();
    const grant = await owner.call('grant', { role: 'agent', displayName: 'limited',
      permissions, sessions: [session], views: [] });
    const a = await peer();
    const secret = JSON.parse(await readFile(file('client-' + grant.principalId + '.json'), 'utf8'));
    await a.call('hello', { ...hello, ...secret, role: 'agent' });
    const [row] = await a.call('list', { activity: true });
    if (permissions.length) {
      assert.equal(row.activity.progress.total, 19);
      assert.equal(row.activity.retained, undefined);
      assert.equal((await a.call('snapshot', { session, activity: true, conversationId: id })).activity.retained, undefined);
    } else assert.equal(row.activity, undefined);
    await a.denied('FORBIDDEN', 'output', { session, tail: 64 });
  }
  const held = await cli('acquire', session, '--activity', '--agent', 'reviewer');
  assert.equal(held.snapshot.activity.progress.current, 7);
  await owner.call('release', { session, lease: held.lease });
  const human = await peer();
  await human.call('hello', { ...hello, role: 'human' });
  const view = await human.call('attach', { session, cols: 100, rows: 30 });
  await human.call('human-private', { viewId: view.viewId, active: true });
  assert.equal((await owner.call('list', { activity: true }))[0].activity, undefined);
  await owner.denied('PRIVATE_SESSION', 'output', { session, tail: 64 });
  await owner.denied('PRIVATE_SESSION', 'snapshot', { session, activity: true });
  await human.call('detach', { viewId: view.viewId });
  console.log('PASS activity opt-in, history grants, private input and same-snapshot metadata');
});
