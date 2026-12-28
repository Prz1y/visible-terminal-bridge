import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { userEnvironment } from '../src/secrets.js';
import { cwd, isolated } from './wire.js';

// The DSH viewer renders a broker frame in its own headless xterm. Verify
// the rendered content before acknowledging it. No browser or shell is needed.
await isolated(async ({ env, file, hello, info, peer }) => {
  const admin = await peer();
  await admin.call('hello', { ...hello, role: 'control' });
  const { id: session, pid } = await admin.call('create', { cwd, program: process.execPath, args: ['-e',
    'process.stdin.setRawMode(true); process.stdin.on("data", d => console.log("SEEN_" + d));' +
    'console.log("\\x1b]52;c;PRIVATE_OSC\\x07DSH_READY");',
  ] });
  assert.ok((await admin.call('wait', { session, text: 'DSH_READY' })).matched);
  const list = async () => {
    const live = await admin.call('list', { status: 'active' });
    assert.deepEqual(live.map(s => s.pid), [pid]);
    assert.ok(live[0].views.every(v => v.kind === 'manual'));
    return live[0];
  };
  const writer = await admin.call('grant', { displayName: 'dsh', role: 'agent', sessions: [session], views: [],
    permissions: ['read', 'lease', 'input'], requireConversation: true });
  const agent = await peer();
  await agent.call('hello', { ...hello, ...JSON.parse(await readFile(file('client-' + writer.principalId + '.json'), 'utf8')) });
  const target = { session, conversationId: randomUUID() };
  const held = await agent.call('acquire', { ...target, agent: 'dsh', includeSnapshot: true });
  const viewer = await admin.call('grant', { displayName: 'dsh-viewer', role: 'human', sessions: [session], views: [],
    permissions: ['read', 'attach', 'human-input'], managed: true });
  const { brokerInstanceId } = info;
  async function withViewer(overrides, run, extraEnv = {}) {
    const worker = new Worker(new URL('../../agent-clients/deepseek-harness/viewer-worker.mjs', import.meta.url), {
      workerData: { target: { session, brokerInstanceId, principalId: viewer.principalId,
        cols: 100, rows: 31, autoTakeover: false, readOnly: true, ...overrides } },
      env: { ...userEnvironment(env), ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }),
        VTB_CREDENTIAL_FILE: viewer.bindingFile, VTB_BROKER_INSTANCE_ID: brokerInstanceId, VTB_AUTO_TAKEOVER: '0',
        ...extraEnv },
    });
    const exit = once(worker, 'exit');
    const timeout = setTimeout(() => worker.terminate(), 25000);
    const messages = on(worker, 'message', { signal: AbortSignal.timeout(20000) });
    async function next(type, match = () => true) {
      for (;;) {
        const { value: [message] } = await messages.next();
        if (message.type === 'error') assert.equal(type, 'error', message.code);
        if (message.type === type && match(message)) return message;
      }
    }
    try {
      await run(worker, next);
    } finally {
      worker.postMessage({ type: 'close' });
      await messages.return();
      const [code] = await exit;
      clearTimeout(timeout);
      assert.equal(code, 0);
    }
  }
  try {
    for (const [fields, code, environment] of [
      [{ principalId: randomUUID() }, 'STALE_INSTANCE'],
      [{ session: randomUUID() }, 'FORBIDDEN'],
      [{}, 'RESTRICTED_PROFILE', { CODEX_PERMISSION_PROFILE: ':workspace' }],
    ]) {
      await withViewer(fields, async (_, next) => assert.equal((await next('error')).code, code), environment);
    }
    assert.equal((await list()).views.length, 0);
    // Closing a pending panel never acknowledges a frame or takes the keyboard.
    await withViewer({ readOnly: false }, async (_, next) => {
      assert.equal((await next('frame')).control.owner, 'agent');
    });
    assert.equal((await list()).viewerCount, 0);
    await withViewer({}, async (worker, next) => {
      const frame = await next('frame');
      assert.ok(frame.rows.some(row => row.includes('DSH_READY')));
      for (const marker of ['PRIVATE_OSC', held.lease, target.conversationId, viewer.bindingFile]) {
        assert.ok(!JSON.stringify(frame).includes(marker));
      }
      assert.equal(frame.control.generation, held.control.generation);
      assert.equal((await list()).viewerCount, 0);
      worker.postMessage({ type: 'ready' });
      const attached = await next('attached');
      const view = (await list()).views.find(v => v.viewId === attached.viewId);
      assert.ok(view.readOnly && view.ownerId === viewer.principalId && view.state === 'attached');
      const input = await agent.call('input', { ...target, lease: held.lease, generation: held.control.generation,
        expectRevision: held.snapshot.revision, operationId: randomUUID(), text: 'A', observe: { text: 'SEEN_A', timeoutMs: 5000 } });
      assert.equal(input.reason, 'matched');
      await next('frame', event => event.rows.some(row => row.includes('SEEN_A')));
      const released = await agent.call('release', { ...target, lease: held.lease });
      const idle = await next('frame', event => event.control.generation === released.generation);
      assert.equal(idle.control.owner, 'available');
    });
    assert.equal((await list()).viewerCount, 0);
    assert.equal((await admin.call('snapshot', { session })).control.owner, 'available');
    console.log('PASS native DSH viewer identity, rendered frame, read-only attachment, handoff and PTY preservation');
  } finally {
    await admin.call('revoke', { principalId: viewer.principalId });
    await admin.call('revoke', { principalId: writer.principalId });
  }
});
