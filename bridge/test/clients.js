import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { access, copyFile, mkdtemp, readFile, readdir, realpath, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cwd, exec, isolatedEnvironment } from './wire.js';

const npm = process.env.npm_execpath;
assert.ok(npm, 'Run through npm run test:clients');
const tmp = await realpath(await mkdtemp(join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'vtb-profiles-')));
const root = join(tmp, 'Install 终端');
const manager = join(root, 'manage.mjs');
const env = isolatedEnvironment(join(tmp, 'unused'));
delete env.VTB_RUNTIME_DIR;
const read = async file => JSON.parse(await readFile(file, 'utf8'));
const absent = file => assert.rejects(access(file), { code: 'ENOENT' });
const checksum = async file => createHash('sha256').update(await readFile(file)).digest('hex');
async function run(path, args, extra = {}) {
  const { stdout } = await exec(process.execPath, [path, ...args], {
    cwd, env, timeout: 240000, windowsHide: true, maxBuffer: 1024 * 1024, ...extra,
  });
  return JSON.parse(stdout);
}
const denied = (result, code) => assert.rejects(result, err => JSON.parse(err.stderr).error.code === code);
const invoke = (action, ...args) => run(manager, [action, '--root', root, ...args]);
const clients = (...args) => invoke('clients', '--', ...args);
const cli = (...args) => invoke('cli', '--', ...args);
const deploy = ['setup', '--clients', 'codex,antigravity,dsh', '--all-sessions', '--manage-sessions', '--secret-use'];
const archive = await run(join(cwd, 'scripts/package.js'), [join(tmp, 'pack')]);
const installed = await run(join(cwd, 'scripts/manage.mjs'),
  ['install', archive.path, '--root', root, '--offline', '--sha256', await checksum(archive.path)]);
const state = join(root, 'clients', 'assignments.json');
const runtime = installed.runtime;
const bindings = async () => (await readdir(runtime)).filter(n => /^binding-/.test(n)).sort();
const sources = join(root, 'clients', 'agent-clients');
const selector = join(root, 'codex.env');
const code = join(sources, 'codex/plugin/skills/vtb/SKILL.md');
const agy = join(sources, 'antigravity/plugin/skills/vtb/SKILL.md');
const dsh = join(sources, 'deepseek-harness/.local/client.json');
const profile = join(root, 'clients/local-user-note.txt');
const created = [];
try {
  await cli('start');
  await denied(clients('setup', '--clients', 'codex'), 'INVALID_PLAN');
  await denied(clients('setup', '--clients', 'codex', '--session', randomUUID()), 'SESSION_NOT_ACTIVE');
  await denied(clients('setup', '--clients', 'other', '--all-sessions'), 'INVALID_PLAN');
  assert.equal((await clients(...deploy)).assignments.length, 6);
  await absent(state);
  assert.deepEqual(await bindings(), []);
  await writeFile(selector, 'unrelated file');
  for (const extra of [[], ['--apply']]) await denied(clients(...deploy, ...extra), 'CLIENT_MODIFIED');
  assert.deepEqual(await bindings(), []);
  assert.equal(await readFile(selector, 'utf8'), 'unrelated file');
  await unlink(selector);
  const first = await clients(...deploy, '--apply');
  assert.equal(first.dryRun, false);
  const assignments = await read(state);
  const original = await bindings();
  assert.equal(original.length, 6);
  assert.equal((await clients('setup', '--apply')).changedFiles, 0);
  assert.deepEqual(await bindings(), original);
  assert.equal((await clients('doctor')).identities.length, 6);
  await denied(clients('setup', '--clients', 'codex', '--all-sessions', '--apply'), 'PLAN_CHANGED');
  for (const guide of [code, agy]) {
    const text = await readFile(guide, 'utf8');
    assert.doesNotMatch(text, /<(assigned |VTB root|skill|viewer binding|node.exe|installed |terminal.py|absolute )/);
    assert.match(text, /--binding "[^"]+binding-[\da-f-]+\.json"/);
    assert.match(text, /--cli "[^"]+cli\.js"/);
  }
  assert.deepEqual(await read(dsh), { binding: assignments.paths.dsh, viewerBinding: assignments.paths['dsh-viewer'] });
  const cmd = (...rest) => run(join(sources, 'direct.mjs'), ['--cli', installed.cli, '--client', 'codex', '--env-file', selector, ...rest]);
  const prior = await cmd('--once');
  assert.equal(prior.access.displayName, 'codex');
  const session = await cli('new', '--program', process.execPath, '--', '-e', 'setTimeout(()=>{},150000)');
  created.push(session.id);
  await denied(clients('remove', '--apply'), 'SESSIONS_RUNNING');
  await denied(clients('remove'), 'SESSIONS_RUNNING');
  assert.equal((await cmd('--once')).sessions[0].pid, session.pid);
  await cli('close', session.id);
  await cli('stop');
  for (let n = 0; n < 100; n++) {
    if (!(await readdir(runtime)).includes('broker.owner')) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await cli('start');
  assert.deepEqual(await bindings(), original);
  const current = await cmd('--once');
  assert.notEqual(current.brokerInstanceId, prior.brokerInstanceId);
  assert.notEqual(current.access.principalId, prior.access.principalId);
  console.log('PASS dry run, no grant on conflict, six distinct identities and refreshed credentials after restart');

  // Exercise a different plugin file set across a real upgrade and rollback.
  const staged = join(tmp, 'pack/package');
  for (const name of ['package.json', 'npm-shrinkwrap.json', 'agent-clients/codex/plugin/plugin.json',
    'agent-clients/antigravity/plugin/plugin.json', 'agent-clients/deepseek-harness/package.json']) {
    const file = join(staged, name), doc = await read(file);
    doc.version = '999.9.1';
    if (doc.packages) doc.packages[''].version = doc.version;
    await writeFile(file, JSON.stringify(doc));
  }
  const fileAdded = 'codex/plugin/additional-file.txt';
  await writeFile(join(staged, 'agent-clients', fileAdded), 'added');
  const [built] = await run(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', tmp], { cwd: staged });
  const next = join(tmp, built.filename);
  await invoke('upgrade', next, '--offline', '--sha256', await checksum(next));
  await denied(clients('doctor'), 'REFRESH_REQUIRED');
  assert.ok((await clients('setup', '--apply')).changedFiles > 0);
  assert.deepEqual(await bindings(), original);
  assert.equal(await readFile(join(sources, fileAdded), 'utf8'), 'added');
  assert.equal((await clients('doctor')).version, '999.9.1');
  await invoke('rollback');
  await clients('setup', '--apply');
  await absent(join(sources, fileAdded));
  assert.deepEqual(await bindings(), original);
  console.log('PASS client refresh across upgrade and rollback with changed file sets');

  const backup = join(tmp, 'skill.original');
  await copyFile(code, backup);
  await writeFile(code, 'User edits');
  await denied(clients('setup', '--apply'), 'CLIENT_MODIFIED');
  await denied(clients('remove', '--apply'), 'CLIENT_MODIFIED');
  await copyFile(backup, code);
  await writeFile(profile, 'keep me');
  const dshGrant = await read(assignments.paths.dsh);
  await cli('revoke', dshGrant.principalId);
  await denied(clients('doctor'), 'ASSIGNMENT_MISSING');
  await denied(clients('setup', '--apply'), 'ASSIGNMENT_MISSING');
  assert.equal((await bindings()).length, 5);
  await denied(invoke('uninstall'), 'CLIENTS_CONFIGURED');
  await unlink(code); // Simulate interrupted removal of one generated file.
  assert.equal((await clients('remove', '--apply')).revoked, 5);
  await absent(state);
  await absent(selector);
  await absent(dsh);
  assert.deepEqual(await bindings(), []);
  assert.equal(await readFile(profile, 'utf8'), 'keep me');
  console.log('PASS revocation stays revoked, removal resumes, unrelated files preserved');

  const short = await cli('new', '--program', process.execPath, '--', '-e', 'setTimeout(()=>{},90000)');
  created.push(short.id);
  await clients('setup', '--clients', 'codex', '--session', short.id, '--apply');
  const limited = await bindings();
  assert.equal(limited.length, 2);
  await cli('close', short.id);
  await invoke('upgrade', next, '--offline', '--sha256', await checksum(next));
  const refreshed = await clients('setup', '--apply');
  assert.equal(refreshed.sessionActive, false);
  assert.equal((await clients('doctor')).sessionActive, false);
  assert.deepEqual(await bindings(), limited);
  assert.deepEqual((await cmd('--once')).sessions, []);
  await clients('remove', '--apply');
  await absent(state);
  console.log('PASS expired single-session assignment can refresh after upgrade without widening scope');
} finally {
  const info = await cli('info');
  if (info.brokerRunning) {
    for (const s of await cli('list', '--status', 'active')) if (created.includes(s.id)) await cli('close', s.id);
    await cli('stop');
  }
}
