import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { cwd, isolated } from './wire.js';
import { apply } from '../../agent-clients/deepseek-harness/index.mjs';
import { installPanels } from '../../agent-clients/deepseek-harness/native-panel.mjs';
import { panelCalls } from '../../agent-clients/deepseek-harness/panel.mjs';

// Only the managed layout follows active.json. Use a minimal module to
// test package discovery without touching an installed client or its grants.
const dir = await realpath(await mkdtemp(join(tmpdir(), 'vtb-managed-dsh-')));
try {
  const clients = join(dir, 'clients', 'agent-clients');
  const bundle = join(clients, 'deepseek-harness');
  const marker = join(bundle, '.local', 'managed.json');
  await mkdir(join(bundle, '.local'), { recursive: true });
  const entry = join(bundle, 'client.mjs');
  await copyFile(join(cwd, '..', 'agent-clients', 'deepseek-harness', 'client.mjs'), entry);
  for (const file of ['direct.mjs', 'view.mjs']) await writeFile(join(clients, file), '');
  const select = () => import(pathToFileURL(entry).href + '?' + randomUUID());
  const name = 'visible-terminal-bridge';
  const active = '0.5.3';
  const pkg = join(dir, 'install', active, 'node_modules', name);
  const record = { sha256: 'a'.repeat(64), manifest: 'b'.repeat(64) };
  const index = { format: 1, name, active, previous: null, versions: { [active]: record } };
  const setActive = value => writeFile(join(dir, 'active.json'), JSON.stringify(value));
  await mkdir(join(pkg, 'src'), { recursive: true });
  await writeFile(join(pkg, 'src', 'bindings.js'), 'export const isBindingFile = () => false;');
  await writeFile(join(pkg, 'src', 'cli.js'), '');
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name, version: active, type: 'module' }));
  await setActive(index);
  await assert.rejects(select(), /Keep the DSH adapter/);
  await writeFile(marker, '{"format":1}');
  const paths = await select();
  assert.equal(paths.cli, join(pkg, 'src', 'cli.js'));
  assert.equal(paths.viewer, join(clients, 'view.mjs'));
  for (const patch of [{ format: 2 }, { name: 'other' }, { active: null }, { active: '../0.5.3' }, { versions: {} }]) {
    await setActive({ ...index, ...patch });
    await assert.rejects(select(), /Invalid managed VTB installation/);
  }
  await setActive(index);
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name, version: '0.0.1' }));
  await assert.rejects(select(), /Invalid managed VTB installation/);
  console.log('PASS opt-in managed DSH version selection and invalid package refusal');
} finally { await rm(dir, { recursive: true, force: true }); }

// The tool schemas come from the installed API. A guide request cannot be
// redirected or changed by a tool callback while awaiting authorization.
function fixture() {
  const tools = new Map();
  const services = {
    workingDirectory: { host: () => undefined },
    sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
    terminalController: { openForAgent() { assert.fail('Unexpected shell'); } },
    tools,
  };
  const agent = { id: randomUUID(), ctx: { get: name => services[name] }, session: { header: {} } };
  const peer = { principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal };
  const dispose = [];
  let handler;
  const ctx = {
    tools: { register(tool) { tools.set(tool.name, tool); } },
    inject(_, fn) { fn(ctx); },
    agents: new Map([[agent.id, agent]]), webServer: { host: '127.0.0.1' },
    connection: { rpc: { handle(route, fn) { assert.equal(route, '/vtb'); handler = fn; } } },
    on() {}, effect(fn) { dispose.push(fn()); },
  };
  const rpc = (method, params = {}, client = peer) =>
    handler(method, { agentId: agent.id, ...params }, AbortSignal.timeout(18000), client);
  return { ctx, tools, agent, peer, rpc, close: () => Promise.all(dispose.map(fn => fn())) };
}

{
  const { ctx, tools, agent, rpc, close } = fixture();
  apply(ctx);
  const session = randomUUID();
  let attempts = 0;
  tools.execute = async ({ calls: [call], signal }) => {
    const args = JSON.parse(call.arguments);
    assert.equal(call.name, 'vtb_attach');
    assert.deepEqual(args, { session, readOnly: true });
    await assert.rejects(tools.get('vtb_attach').execute({ session }, { agent, signal, callId: call.id }),
      /viewer assignment changed/);
    attempts++;
    return { results: [{ result: { isError: true } }] };
  };
  try {
    assert.equal(tools.size, 20);
    const { properties } = tools.get('vtb_release').parameters;
    assert.deepEqual(properties.handoff.required, ['summary']);
    assert.equal(properties.handoff.additionalProperties, false);
    assert.equal(properties.lease, undefined);
    assert.equal(tools.get('vtb_release').isConcurrencySafe({}), false);
    assert.equal((await rpc('watch')).ok, true);
    for (const extra of [{ readOnly: 'yes' }, { readOnly: true, shell: 'cmd' }, { line: 'not allowed' }]) {
      assert.equal((await rpc('open', { session, ...extra })).ok, false);
    }
    assert.equal((await rpc('open', { session, readOnly: true })).ok, false);
    assert.equal(attempts, 1);
    assert.deepEqual((await rpc('watch')).value.panels, []);
    console.log('PASS DSH native release schema and manual guide dispatch cannot change viewer mode');
  } finally { await close(); }
}

// Use the real worker, broker, binding and PTY with an in-memory DSH peer.
await isolated(async ({ env, peer, hello, info }) => {
  const admin = await peer();
  await admin.call('hello', { ...hello, role: 'control' });
  const { id: session, pid } = await admin.call('create', { cwd, program: process.execPath, args: ['-e',
    'console.log("GUIDE_READY");process.stdin.resume();'] });
  assert.ok((await admin.call('wait', { session, text: 'GUIDE_READY' })).matched);
  const viewer = await admin.call('grant', { displayName: 'dsh-viewer', role: 'human', sessions: [session],
    views: [], permissions: ['read', 'attach', 'human-input'], managed: true });
  const host = fixture();
  const { agent, rpc } = host;
  // The public panel API intentionally hides internal errors. Keep only a
  // worker error code in this isolated test so a failed frame is actionable.
  let failure;
  const observe = worker => {
    worker.on('message', message => {
      if (message.type === 'error') failure = message.code;
    });
    worker.once('error', error => { failure = error.code ?? error.name; });
  };
  process.on('worker', observe);
  const native = installPanels(host.ctx, (a, s, signal, request) =>
    show({ op: 'attach', session: s, readOnly: request.readOnly }, signal, request));
  const show = panelCalls(agent, env.VTB_RUNTIME_DIR, viewer.bindingFile, async request => {
    if (request.op === 'acquire') {
      return admin.call('acquire', { session, agent: 'dsh', includeSnapshot: true });
    }
    assert.deepEqual(request, { op: 'overview', session });
    return { brokerInstanceId: info.brokerInstanceId, autoTakeover: true,
      access: { permissions: ['read', 'open'], principalId: hello.principalId },
      snapshot: await admin.call('snapshot', { session }) };
  }, native);
  try {
    for (const readOnly of [true, false]) {
      const request = readOnly ? { session, readOnly } : { session };
      const other = readOnly ? { session } : { session, readOnly: true };
      const { revision } = (await rpc('watch')).value;
      const pending = rpc('open', request);
      const { panels } = (await rpc('watch', { after: revision })).value;
      assert.equal(panels.length, 1);
      const { panelId } = panels[0];
      const reply = await rpc('frame', { panelId });
      assert.ok(reply.ok && Array.isArray(reply.value?.rows),
        `Missing DSH ${readOnly ? 'observer' : 'interactive'} frame: ${failure ?? reply.error?.code ?? 'no rows'}`);
      const frame = reply.value;
      assert.ok(frame.rows.some(row => row.includes('GUIDE_READY')));
      assert.equal(frame.readOnly, readOnly);
      assert.ok((await rpc('ready', { panelId, revision: frame.revision })).ok);
      assert.equal((await pending).value.readOnly, readOnly);
      assert.equal((await rpc('open', request)).value.reused, true);
      assert.equal((await rpc('open', other)).ok, false);
      if (readOnly) {
        assert.equal((await rpc('input', { panelId, sequence: 1, generation: frame.control.generation, text: 'X' })).ok, false);
        assert.equal((await rpc('resize', { panelId, cols: 130, rows: 36 })).ok, false);
        for (const direction of ['previous', 'next', 'live']) {
          assert.ok((await rpc('history', { panelId, direction })).ok);
        }
        assert.equal((await rpc('history', { panelId, direction: 'takeover' })).ok, false);
        if (process.platform === 'win32') {
          const held = await show({ op: 'acquire', session });
          assert.ok(held.view.readOnly && held.view.reused);
          assert.equal(held.view.viewId, (await admin.call('list'))[0].views.find(v => v.state === 'attached').viewId);
          await admin.call('release', { session, lease: held.lease });
        }
      }
      const [one] = await admin.call('list', { status: 'active' });
      assert.equal(one.pid, pid);
      assert.equal(one.viewerCount, 1);
      assert.equal(one.views.find(v => v.state === 'attached').readOnly, readOnly);
      assert.equal(one.control.owner, 'available');
      assert.ok((await rpc('close', { panelId })).ok);
    }
    console.log('PASS DSH manual observe and interactive modes, reuse, isolation and reconnection to the same PTY');
  } finally {
    process.off('worker', observe);
    await host.close();
    await admin.call('revoke', { principalId: viewer.principalId });
  }
});
