import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startPty } from '../src/pty.js';
import { userEnvironment } from '../src/secrets.js';
import { cwd, exec, isolated } from './wire.js';

// The viewer runs in a second headless PTY. No desktop, WT or real client.
async function until(condition) {
  const deadline = performance.now() + 20000;
  while (!(await condition())) {
    assert.ok(performance.now() < deadline, 'Timed out waiting for the terminal viewer');
    await delay(25);
  }
}

const shortcut = '\x1b[24;6~';
await isolated(async fixture => {
  await exercise(fixture, 'codex');
  await exercise(fixture, 'antigravity');
  await exercise(fixture, 'antigravity', true);
});

async function exercise({ peer, hello, info, file }, client, alternate = false) {
  const admin = await peer(), agent = await peer();
  await admin.call('hello', { ...hello, role: 'control' });
  await agent.call('hello', hello);
  const { id: session, pid } = await admin.call('create', { cwd, program: process.execPath, args: ['-e', [
    'process.stdin.setRawMode(true);',
    'process.stdin.on("data", data => console.log("INPUT_" + data));',
    'console.log("\\x1b]52;c;DO_NOT_FORWARD\\x07PANEL_READY");',
  ].join('\n')] });
  assert.ok((await admin.call('wait', { session, text: 'PANEL_READY' })).matched);
  const displayName = client + '-viewer';
  const grant = await admin.call('grant', { role: 'human', displayName, sessions: [session],
    permissions: ['read', 'attach', 'human-input'], views: [], managed: true });
  const env = userEnvironment();
  delete env.VTB_RUNTIME_DIR;
  const ready = randomUUID(), marker = join(tmpdir(), 'vtb-view-' + ready + '.json');
  const args = [join(cwd, '..', 'agent-clients', 'view.mjs'), '--client', client, '--session', session,
    '--broker-instance', info.brokerInstanceId, '--ready-id', ready, '--auto-takeover', '0', '--binding', grant.bindingFile];
  const read = () => admin.call('snapshot', { session });
  const held = await agent.call('acquire', { session, agent: 'writer', includeSnapshot: true });
  let terminal, exit, output = '';
  try {
    const reject = (params, code) => assert.rejects(exec(process.execPath, params, { env, cwd, windowsHide: true }),
      error => error.code === 1 && error.stderr.includes(code) && !error.stderr.includes(grant.bindingFile));
    await reject(args, 'TERMINAL_REQUIRED');
    await reject([...args.slice(0, -1), file('operator.json')], 'INVALID_SELECTOR');
    assert.ok(!existsSync(marker));
    if (alternate) args.push('--agy-prefix', 'ctrl-shift-f12');

    terminal = startPty({ program: process.execPath, args, cwd, env, cols: 110, rows: 30 },
      data => { output += data; }, outcome => { exit = outcome; });
    const viewerPid = await terminal.started;
    await until(() => {
      assert.equal(exit, undefined, 'Viewer exited before rendering');
      return output.includes('PANEL_READY') && existsSync(marker) && readFileSync(marker, 'utf8').endsWith('\n');
    });
    const { viewId, ...receipt } = JSON.parse(readFileSync(marker, 'utf8'));
    assert.deepEqual(receipt, { session, brokerInstanceId: info.brokerInstanceId, pid: viewerPid,
      principalId: grant.principalId, role: 'human', displayName, readOnly: false });
    const [item] = await admin.call('list', { status: 'active' });
    const view = item.views.find(v => v.viewId === viewId);
    assert.equal(view.kind, 'manual');
    assert.equal(view.state, 'attached');
    assert.equal(view.viewerPid, viewerPid);
    assert.equal(item.control.generation, held.control.generation);
    assert.ok(!output.includes('DO_NOT_FORWARD'));
    const menuKey = alternate ? 'Ctrl+Shift+F12' : 'Ctrl+]';
    await until(() => output.includes(menuKey + ' c'));
    if (alternate) assert.ok(!output.includes('Ctrl+] c'));

    if (!alternate) {
      // With explicit takeover enabled, an ordinary key is rejected while the agent holds control.
      const mark = output.length;
      await terminal.write(shortcut);
      await until(() => output.slice(mark).includes('Nothing sent.'));
      assert.equal((await read()).control.owner, 'agent');
    }
    const prefix = alternate ? shortcut : '\x1d';
    await terminal.write(prefix + 't');
    await until(async () => (await read()).control.owner === 'human');
    await agent.denied('LEASE_REVOKED', 'input', { session, text: 'X', lease: held.lease, generation: held.control.generation });
    await terminal.write('H');
    assert.ok((await admin.call('wait', { session, text: 'INPUT_H' })).matched);
    await terminal.write(prefix + 'g');
    await until(async () => (await read()).control.owner === 'available');
    await terminal.write('\x1dd');
    await until(() => exit !== undefined);
    assert.equal(exit.exitCode, 0);
    assert.ok(!existsSync(marker));
    const resumed = await agent.call('acquire', { session, agent: 'writer', includeSnapshot: true });
    assert.equal(resumed.snapshot.pid, pid);
    assert.deepEqual(resumed.snapshot.lines.filter(s => s.startsWith('INPUT_')), ['INPUT_H']);
    await agent.call('release', { session, lease: resumed.lease });
    console.log('PASS managed viewer, exact attachment, takeover, handback and detach', client, alternate ? 'Ctrl+Shift+F12' : 'Ctrl+]');
  } finally {
    if (terminal && exit === undefined) await terminal.close().catch(() => {});
    await admin.call('revoke', { principalId: grant.principalId });
    await admin.call('close', { session });
  }
}
