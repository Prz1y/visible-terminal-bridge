import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cliPath, cwd, exec, isolated } from './wire.js';

// Withhold open so a regression fails before Windows Terminal can be launched.
await isolated(async ({ cli, env, file, info }) => {
  const grant = await cli('grant', '--role', 'agent', '--name', 'codex', '--allow', 'read', '--allow', 'create');
  const { VTB_RUNTIME_DIR, ...childEnv } = env;
  const selector = join(tmpdir(), 'vtb-panel-' + randomUUID() + '.env');
  const settings = {
    VTB_RUNTIME_DIR, VTB_CREDENTIAL_FILE: file('client-' + grant.principalId + '.json'),
    VTB_BROKER_INSTANCE_ID: info.brokerInstanceId, VTB_AUTO_ATTACH: '1',
  };
  const program = process.execPath;
  const args = ['-e', "console.log('PANEL_READY'); process.stdin.resume();"];
  await writeFile(selector, Object.entries(settings).map(([key, value]) => key + "='" + value + "'").join('\n'),
    { mode: 0o600, flag: 'wx' });
  try {
    const direct = (...options) => exec(process.execPath, [join(cwd, '..', 'agent-clients', 'direct.mjs'),
      '--client', 'codex', '--env-file', selector, ...options], { cwd, env: childEnv, windowsHide: true, timeout: 30000 });
    const child = direct();
    const create = { op: 'create', program, args };
    child.child.stdin.end([create, { ...create, attach: true }, { op: 'list' }, { op: 'quit' }]
      .map(request => JSON.stringify(request) + '\n').join(''));
    const [ready, created, denied, list, quit] = (await child).stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(ready.sessions, []);
    assert.equal(ready.autoTakeover, true);
    assert.equal(created.error, undefined);
    assert.equal(created.status, 'running');
    assert.ok(!created.view && !created.attachError);
    assert.equal(denied.error.code, 'FORBIDDEN');
    assert.equal(list.length, 1);
    assert.equal(list[0].id, created.id);
    assert.equal(list[0].viewerCount, 0);
    assert.ok(quit.quit);
    assert.ok((await cli('wait', created.id, '--text', 'PANEL_READY')).matched);
    const quick = JSON.parse((await direct('--read', created.id)).stdout);
    assert.equal(quick.autoTakeover, true);
    assert.equal(quick.snapshot.id, created.id);
    // The standalone CLI still honors the shared selector's auto-attach setting.
    await assert.rejects(exec(process.execPath, [cliPath, 'new', '--program', program, '--', ...args],
      { cwd, env: { ...childEnv, ...settings }, windowsHide: true, timeout: 30000 }),
      error => JSON.parse(error.stderr).error.code === 'FORBIDDEN');
    console.log('PASS direct creation leaves the PTY ready for a native panel and CLI auto-attach is unchanged');
  } finally { await unlink(selector); }
});
