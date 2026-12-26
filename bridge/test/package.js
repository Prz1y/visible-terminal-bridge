import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { cwd, exec, isolatedEnvironment } from './wire.js';

const npm = process.env.npm_execpath;
assert.ok(npm, 'Run with npm run test:package');
const root = await mkdtemp(join(tmpdir(), 'vtb-package-'));
const stage = join(root, 'artifacts');
const prefix = join(root, 'install');
const env = isolatedEnvironment(join(root, 'runtime'));
const run = async (entry, ...args) => {
  const { stdout } = await exec(process.execPath, [entry, ...args],
    { cwd, env, windowsHide: true, timeout: 180000, maxBuffer: 4 * 1024 * 1024 });
  return stdout.trim();
};
const pkg = JSON.parse(await run('scripts/package.js', stage));
// A local source build needs no Wiki. A release can bring a separate, public snapshot.
const wiki = await mkdtemp(join(root, 'wiki-'));
const withGuides = join(root, 'with-guides');
await writeFile(join(wiki, 'Documentation.md'),
  '[中文](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation-zh-CN#usage)');
await writeFile(join(wiki, 'Documentation-zh-CN.md'), '## Usage');
await mkdir(join(wiki, 'images'));
await writeFile(join(wiki, 'images', 'session-manager.png'), 'fixture');
await writeFile(join(wiki, 'private.env'), 'fixture');
await run('scripts/package.js', withGuides, wiki);
assert.equal(await readFile(join(withGuides, 'package', 'Documentation.md'), 'utf8'),
  '[中文](Documentation-zh-CN.md#usage)');
assert.match(await readFile(join(withGuides, 'package', 'README.md'), 'utf8'), /\]\(images\/session-manager\.png\)/);
await access(join(withGuides, 'package', 'images', 'session-manager.png'));
await assert.rejects(access(join(withGuides, 'package', 'private.env')), { code: 'ENOENT' });
await assert.rejects(access(join(stage, 'package', 'Documentation.md')), { code: 'ENOENT' });
console.log('PASS standalone build and optional offline Wiki links');
await run(npm, 'install', '--prefix', prefix, '--no-audit', '--no-fund', '--prefer-offline', pkg.path);
const modules = join(prefix, 'node_modules');
const installed = join(modules, 'visible-terminal-bridge');
const clients = join(installed, 'agent-clients');
for (const entry of ['codex/SKILL.md', 'codex/scripts/terminal.py', 'codex/agents/openai.yaml',
  'antigravity/visible-terminal-bridge/SKILL.md']) {
  assert.deepEqual(await readFile(join(clients, entry)), await readFile(join(cwd, '..', 'agent-clients', entry)));
}
const cli = join(installed, 'src', 'cli.js');
const info = JSON.parse(await run(cli, 'info'));
assert.equal(info.brokerRunning, false);
assert.equal(info.runtimeDirectory, env.VTB_RUNTIME_DIR);
assert.equal(info.version, pkg.version);
// Node resolves the entry module through /var -> /private/var on macOS.
assert.equal(await realpath(info.cliPath), await realpath(cli));
assert.ok((await run(cli, '--help')).includes('renew'));
await access(join(modules, '.bin', process.platform === 'win32' ? 'vt-bridge.cmd' : 'vt-bridge'));
await access(join(modules, '.bin', process.platform === 'win32' ? 'vtbtui.cmd' : 'vtbtui'));
assert.match(await run(join(installed, 'src', 'tui.js'), '--help'), /vtbtui/);
for (const name of ['examples/client.mjs', 'examples/observer.mjs', 'src/capture.bash', 'src/capture-windows.ps1',
  'src/capture-windows-runner.js', 'LICENSE', 'npm-shrinkwrap.json', 'README.md']) await access(join(installed, name));
const schema = JSON.parse(await readFile(join(installed, 'protocol.schema.json'), 'utf8'));
assert.ok(schema.$defs['request.hello'] && schema.$defs['request.subscribe']);
assert.deepEqual(JSON.parse(await run(join(installed, 'src', 'schema.js'))), schema);
const mcpExample = JSON.parse(await readFile(join(clients, 'antigravity', 'mcp_config.example.json'), 'utf8'));
const vtbServer = mcpExample?.mcpServers?.['visible-terminal-bridge'];
assert.ok(vtbServer && typeof vtbServer.command === 'string' && vtbServer.command.length > 0);
assert.ok(Array.isArray(vtbServer.args) && vtbServer.args.includes('mcp') && vtbServer.args.includes('--compact'));
assert.ok(vtbServer.env && typeof vtbServer.env === 'object');
for (const key of ['VTB_RUNTIME_DIR', 'VTB_CREDENTIAL_FILE', 'VTB_BROKER_INSTANCE_ID', 'VTB_AUTO_TAKEOVER']) {
  assert.equal(typeof vtbServer.env[key], 'string', 'Missing mcp_config.example.json env key ' + key);
}
console.log('PASS clean prefix install, CLI, export, mcp_config.example.json and public sample', pkg.version, pkg.files, 'files');
await assert.rejects(access(env.VTB_RUNTIME_DIR), { code: 'ENOENT' });
const started = JSON.parse(await run(cli, 'start'));
assert.equal(started.runtimeId, info.runtimeId);
env.VTB_BROKER_INSTANCE_ID = started.brokerInstanceId;
let session;
try {
  // Use the installed adapter as shipped, with no files supplied by the checkout.
  const bundle = join(clients, 'deepseek-harness');
  await assert.rejects(access(join(bundle, '.local')), { code: 'ENOENT' });
  for (const file of ['locale/en.json', 'locale/zh.json', 'icon.svg']) await access(join(bundle, file));
  const manifest = JSON.parse(await readFile(join(bundle, 'package.json'), 'utf8'));
  const patch = await readFile(join(bundle, manifest.dsh.bundle.patch), 'utf8');
  for (const entry of ['stdio', 'skill']) {
    assert.ok(patch.includes(manifest.name + '/' + entry));
    await access(join(bundle, manifest.exports['./' + entry]));
  }
  const grant = JSON.parse(await run(cli, 'grant', '--managed', '--name', 'dsh', '--role', 'agent',
    '--require-conversation', '--allow', 'read', '--allow', 'create'));
  const childEnv = { ...env };
  delete childEnv.VTB_RUNTIME_DIR;
  delete childEnv.VTB_BROKER_INSTANCE_ID;
  const selected = await exec(process.execPath, [join(bundle, 'start.mjs'), '--binding', grant.bindingFile],
    { cwd: bundle, env: childEnv, windowsHide: true, timeout: 65000 });
  assert.equal(JSON.parse(selected.stdout).brokerInstanceId, started.brokerInstanceId);
  const dsh = new Client({ name: 'dsh-package-test', version: '1' });
  try {
    await dsh.connect(new StdioClientTransport({ command: process.execPath, cwd: bundle, env: childEnv,
      args: [join(bundle, manifest.exports['./stdio'])] }));
    const reply = await dsh.callTool({ name: 'terminal_info', arguments: {} });
    assert.ok(!reply.isError);
    const live = JSON.parse(reply.content[0].text);
    assert.equal(live.version, pkg.version);
    assert.equal(await realpath(live.cliPath), await realpath(cli));
    assert.equal(live.protocol, 3);
    assert.equal(live.access.principalId, grant.principalId);
    assert.ok(live.access.requireConversation && live.compact && live.writeEnabled);
    const rejected = await dsh.callTool({ name: 'terminal_create', arguments: { attach: false } });
    assert.ok(rejected.isError);
    assert.equal(JSON.parse(rejected.content[0].text).code, 'CONVERSATION_REQUIRED');
  } finally { await dsh.close(); }
  console.log('PASS client layout and DeepSeek Harness delegated stdio binding');

  // Let the collector create the file before the PTY emits its final line.
  const capture = join(root, 'package-output.vt');
  session = JSON.parse(await run(cli, 'new', '--capture-output', '--program', process.execPath, '--', '-e', [
    "const fs = require('node:fs');",
    "console.log('PACKAGE_READY');",
    "const timer = setInterval(() => {",
    "  if (!fs.existsSync(process.argv[1])) return;",
    "  clearInterval(timer); console.log('FOLLOW_DONE');",
    "}, 50);",
    "setTimeout(() => process.exit(2), 60000).unref();",
  ].join('\n'), capture));
  const ready = JSON.parse(await run(cli, 'wait', session.id, '--text', 'PACKAGE_READY'));
  assert.equal(ready.matched, true);
  assert.equal(ready.snapshot.pid, session.pid);
  await assert.rejects(run(cli, 'stop'), error => JSON.parse(error.stderr).error.code === 'SESSIONS_RUNNING');
  console.log('PASS installed PTY, guarded instance and active upgrade refusal');
  const receipt = JSON.parse(await run(cli, 'output', session.id, '--save', capture, '--follow'));
  const page = JSON.parse(await run(cli, '--compact', 'output', session.id));
  assert.equal(receipt.status, 'exited');
  assert.equal(receipt.exit.exitCode, 0);
  assert.equal(receipt.bytes, page.end);
  assert.ok(!page.gap && !page.more && page.text.includes('FOLLOW_DONE'));
  await assert.rejects(run(cli, 'output', session.id, '--save', capture), error => JSON.parse(error.stderr).error.code === 'EEXIST');
  assert.equal(await readFile(capture, 'utf8'), page.text);
  console.log('PASS installed follow includes the last line and refuses to overwrite an existing file');
} finally {
  if (session) await run(cli, 'close', session.id);
  await run(cli, 'stop');
}
for (let attempt = 0; attempt < 100; attempt++) {
  try { process.kill(started.pid, 0); }
  catch (error) { if (error.code === 'ESRCH') break; throw error; }
  await delay(50);
}
assert.throws(() => process.kill(started.pid, 0), { code: 'ESRCH' });
await run(npm, 'uninstall', '--prefix', prefix, '--no-audit', '--no-fund', 'visible-terminal-bridge');
await assert.rejects(access(cli), { code: 'ENOENT' });
await assert.rejects(access(join(env.VTB_RUNTIME_DIR, 'broker.json')), { code: 'ENOENT' });
console.log('PASS uninstall scoped to disposable prefix; package preserved in', stage);
