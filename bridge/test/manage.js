import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cwd, exec, isolatedEnvironment } from './wire.js';

const npm = process.env.npm_execpath;
assert.ok(npm, 'Run with npm run test:manage');
const source = join(cwd, 'scripts', 'manage.mjs');
const work = await realpath(await mkdtemp(join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'vtb-manager-')));
const root = join(work, 'prefix 中文');
const manager = join(root, 'manage.mjs');
const env = isolatedEnvironment(join(work, 'unused'));
delete env.VTB_RUNTIME_DIR;
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const absent = path => assert.rejects(access(path), { code: 'ENOENT' });
async function run(entry, args, options = {}) {
  const { stdout } = await exec(process.execPath, [entry, ...args], {
    cwd, env, windowsHide: true, timeout: 360000, maxBuffer: 2 * 1024 * 1024, ...options,
  });
  return JSON.parse(stdout);
}
function control(command, ...args) {
  const pass = command === 'cli' || command === 'clients';
  return run(command === 'install' ? source : manager,
    [command, '--root', root, ...(pass ? ['--'] : []), ...args]);
}
const denied = (promise, code) => assert.rejects(promise, error => JSON.parse(error.stderr).error.code === code);
const cli = (...args) => control('cli', ...args);
const sum = async file => createHash('sha256').update(await readFile(file)).digest('hex');

// Make two self-contained local release fixtures from the real npm payload.
const output = join(work, 'build');
const first = await run(join(cwd, 'scripts', 'package.js'), [output]);
const initial = [first.path, '--sha256', await sum(first.path), '--offline'];
const staged = join(output, 'package');
async function fixture(version, modify) {
  for (const file of ['package.json', 'npm-shrinkwrap.json', 'agent-clients/codex/plugin/plugin.json',
    'agent-clients/antigravity/plugin/plugin.json', 'agent-clients/deepseek-harness/package.json']) {
    const path = join(staged, file), json = await read(path);
    json.version = version;
    if (file === 'npm-shrinkwrap.json') json.packages[''].version = version;
    await writeFile(path, JSON.stringify(json));
  }
  if (modify) await modify();
  const [result] = await run(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', output], { cwd: staged });
  const file = join(output, result.filename);
  return [file, '--sha256', await sum(file), '--offline'];
}
const next = await fixture('999.1.0');
const broken = await fixture('999.2.0', async () => {
  const file = join(staged, 'src/cli.js');
  const content = await readFile(file, 'utf8');
  assert.ok(content.includes('import '));
  await writeFile(file, content.replace('import ', "if (process.argv.includes('start')) process.exit(1);\nimport "));
});
const hooks = await fixture('999.3.0', async () => {
  const file = join(staged, 'package.json');
  const content = await read(file);
  content.scripts = { postinstall: 'exit 1' };
  await writeFile(file, JSON.stringify(content));
});

const incompatible = await fixture('999.4.0', async () => {
  const pkg = join(staged, 'package.json');
  const doc = await read(pkg);
  delete doc.scripts;
  await writeFile(pkg, JSON.stringify(doc));
  await rename(join(staged, 'scripts/clients.mjs'), join(staged, 'old-client-setup.mjs'));
});
await denied(control('install', ...incompatible, '--dry-run'), 'BAD_ARCHIVE');
const plan = await control('install', ...initial, '--dry-run');
assert.equal(plan.target, first.version);
assert.equal(plan.active, null);
await denied(control('install', first.path, '--sha256', '0'.repeat(64), '--dry-run'), 'CHECKSUM');
await denied(control('install', ...hooks, '--dry-run'), 'BAD_ARCHIVE');
await denied(run(source, ['status', '--root', work]), 'UNMANAGED_ROOT');
await denied(run(source, ['status', '--root', root], { env: { ...env, VTB_RUNTIME_DIR: root } }), 'OPERATOR_ONLY');
await absent(root);
console.log('PASS checksum, package hooks, unmanaged directory, operator-only and read-only dry run');

const installed = await control('install', ...initial);
assert.equal(installed.active, first.version);
assert.equal(installed.launcher, join(root, process.platform === 'win32' ? 'vtbtui.cmd' : 'vtbtui'));
assert.match(await readFile(installed.launcher, 'utf8'), /manage\.mjs.*tui --root/);
assert.equal(installed.manager, manager);
assert.equal(installed.runtime, join(root, 'runtime', 'shared'));
assert.equal(installed.packageRoot, join(root, 'install', first.version, 'node_modules', 'visible-terminal-bridge'));
assert.equal((await control('install', ...initial)).changed, false);
assert.equal((await control('status')).health, 'offline');
await denied(control('rollback'), 'NO_ROLLBACK');
const lock = join(root, '.vtb-manage.lock');
await writeFile(lock, String(process.pid), { flag: 'wx' });
await denied(control('upgrade', ...next), 'BUSY');
await rename(lock, join(work, 'prior-lock'));
const userFile = join(root, 'my notes.txt');
await writeFile(userFile, 'keep me', { flag: 'wx' });
const clientDirectory = join(root, 'clients');
await mkdir(clientDirectory);
const clientNote = join(clientDirectory, 'user-profile');
await writeFile(clientNote, 'unchanged', { flag: 'wx' });
const extra = join(installed.prefix, 'local-notes.txt');
await writeFile(extra, 'extra', { flag: 'wx' });
const marker = join(installed.packageRoot, 'README.md');
const bytes = await readFile(marker);
await writeFile(marker, 'modified');
await denied(control('upgrade', ...next), 'MODIFIED');
await denied(control('uninstall'), 'MODIFIED');
await writeFile(marker, bytes);
console.log('PASS clean versioned install, duplicate receipt, lock contention and local edits protected');

let live, session;
try {
  live = await cli('start');
  const grant = await cli('grant', '--managed', '--all-sessions', '--role', 'agent', '--name', 'codex', '--allow', 'read');
  const binding = await read(grant.bindingFile);
  session = await cli('new', '--capture-output', '--no-attach', '--program', process.execPath, '--', '-e',
    "console.log('VTB_MIGRATION_MARKER');setTimeout(()=>{},120000)");
  assert.ok((await cli('wait', session.id, '--text', 'VTB_MIGRATION_MARKER')).matched);
  await denied(control('upgrade', ...next), 'SESSIONS_RUNNING');
  await denied(control('uninstall'), 'SESSIONS_RUNNING');
  assert.equal((await cli('read', session.id)).pid, session.pid);
  assert.equal((await cli('info')).brokerInstanceId, live.brokerInstanceId);
  await absent(join(root, 'install', '999.1.0'));
  await cli('close', session.id);
  session = null;
  console.log('PASS active PTY blocks upgrade and uninstall without changing the broker or terminal');

  const preview = await control('upgrade', ...next, '--dry-run');
  assert.ok(preview.wouldRestart);
  assert.equal((await cli('info')).brokerInstanceId, live.brokerInstanceId);
  const upgraded = await control('upgrade', ...next);
  assert.equal(upgraded.active, '999.1.0');
  assert.equal(upgraded.previous, first.version);
  assert.equal(upgraded.exported.length, 1);
  assert.equal(upgraded.exported[0].gap, false);
  const log = upgraded.exported[0].path;
  assert.match(await readFile(log, 'utf8'), /VTB_MIGRATION_MARKER/);
  const running = await cli('info');
  assert.equal(running.version, upgraded.active);
  assert.equal(running.cliPath, upgraded.cli);
  assert.notEqual(running.brokerInstanceId, live.brokerInstanceId);
  const renewed = await read(grant.bindingFile);
  assert.deepEqual(renewed.policy, binding.policy);
  assert.notEqual(renewed.principalId, binding.principalId);
  console.log('PASS live idle upgrade preserves managed policies and exports opted-in terminal output');

  await denied(control('upgrade', ...broken), 'COMMAND_FAILED');
  assert.equal((await cli('info')).version, upgraded.active);
  assert.equal((await control('status')).health, 'ready');
  await absent(join(root, 'install', '999.2.0'));
  const rollback = await control('rollback');
  assert.equal(rollback.active, first.version);
  assert.equal(rollback.previous, upgraded.active);
  assert.equal((await cli('info')).version, first.version);
  assert.deepEqual((await read(grant.bindingFile)).policy, binding.policy);
  console.log('PASS injected startup failure restores the prior broker and rollback reactivates the original release');

  const action = await control('uninstall', '--dry-run');
  assert.ok(action.retained.includes('runtime') && action.retained.includes('clients'));
  const done = await control('uninstall');
  live = null;
  assert.equal(done.active, null);
  assert.ok(done.retained.includes('clients') && done.retained.includes('runtime') && done.retained.includes('install'));
  assert.equal((await readFile(userFile, 'utf8')), 'keep me');
  assert.equal((await readFile(clientNote, 'utf8')), 'unchanged');
  assert.equal((await readFile(extra, 'utf8')), 'extra');
  assert.deepEqual((await read(grant.bindingFile)).policy, binding.policy);
  assert.match(await readFile(log, 'utf8'), /VTB_MIGRATION_MARKER/);
  for (const path of [manager, installed.launcher, installed.cli, upgraded.cli, join(installed.runtime, 'broker.json')]) await absent(path);
  console.log('PASS clean uninstall removes only verified managed files and lists retained client data');
} finally {
  if (live) {
    if (session) await cli('close', session.id);
    await cli('stop');
  }
}
