import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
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
const sourcePackage = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
const installedPackage = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
assert.equal(installedPackage.version, sourcePackage.version);
for (const path of ['scripts/manage.mjs', 'scripts/clients.mjs', 'scripts/hosts.py', 'scripts/Management.md']) {
  assert.deepEqual(await readFile(join(installed, path)), await readFile(join(cwd, path)));
}
assert.deepEqual(installedPackage.dependencies, sourcePackage.dependencies);
for (const entry of ['direct.mjs', 'view.mjs', 'codex/SKILL.md', 'codex/scripts/terminal.py', 'codex/agents/openai.yaml',
  'codex/plugin/plugin.json', 'codex/plugin/skills/vtb/SKILL.md', 'codex/plugin/skills/vtb/agents/openai.yaml',
  'codex/plugin/skills/vtb/scripts/panel.py', 'antigravity/plugin/skills/vtb/scripts/panel.py', 'antigravity/keys.mjs',
  'deepseek-harness/index.mjs', 'deepseek-harness/worker.mjs', 'deepseek-harness/panel.mjs',
  'deepseek-harness/native-panel.mjs', 'deepseek-harness/viewer-worker.mjs', 'deepseek-harness/lib/client.js',
  'antigravity/visible-terminal-bridge/SKILL.md', 'antigravity/plugin/plugin.json', 'antigravity/plugin/skills/vtb/SKILL.md']) {
  assert.deepEqual(await readFile(join(clients, entry)), await readFile(join(cwd, '..', 'agent-clients', entry)), entry);
}
const market = JSON.parse(await readFile(join(installed, '.agents/plugins/marketplace.json'), 'utf8'));
const [plugin] = market.plugins;
assert.equal(plugin.name + '@' + market.name, 'visible-terminal-bridge@vtb');
assert.equal(join(installed, plugin.source.path), join(clients, 'codex', 'plugin'));
for (const name of ['codex', 'antigravity']) {
  const directory = join(clients, name, 'plugin');
  const manifest = JSON.parse(await readFile(join(directory, 'plugin.json'), 'utf8'));
  assert.equal(manifest.name, plugin.name);
  assert.equal(manifest.version, installedPackage.version, name);
  assert.equal(manifest.mcpServers, undefined);
  assert.equal(manifest.extensions?.['com.openai']?.mcpServers, undefined);
  const ui = manifest.extensions?.['com.openai']?.interface ?? manifest;
  await access(join(directory, ui.logo));
  for (const file of ['.mcp.json', 'mcp.json', 'mcp_config.json']) {
    await assert.rejects(access(join(directory, file)), { code: 'ENOENT' });
  }
}
console.log('PASS installed native panel helpers, direct plugin manifests and preserved runtime dependencies');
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
  assert.equal(manifest.version, installedPackage.version, 'deepseek-harness');
  assert.equal(manifest.dsh.client.platform, 'web');
  assert.equal(manifest.exports['./client'], './lib/client.js');
  for (const dependency of ['@deepseek-ai/dsh-client-ui-sidebar-right', '@deepseek-ai/dsh-client-connection']) {
    assert.ok(manifest.dsh.client.inject.includes(dependency), dependency);
  }
  for (const file of ['panel.mjs', 'native-panel.mjs', 'viewer-worker.mjs', 'lib/client.js']) {
    assert.ok(manifest.files.includes(file), file);
  }
  assert.equal(manifest.exports['./stdio'], undefined);
  const patch = await readFile(join(bundle, manifest.dsh.bundle.patch), 'utf8');
  assert.ok(patch.includes("'" + manifest.name + "'") && patch.includes(manifest.name + '/skill') && !patch.includes('mcp'));
  await assert.rejects(access(join(bundle, 'stdio.mjs')), { code: 'ENOENT' });
  await access(join(bundle, manifest.exports['./skill']));
  const grant = JSON.parse(await run(cli, 'grant', '--managed', '--name', 'dsh', '--role', 'agent',
    '--require-conversation', '--allow', 'read', '--allow', 'create'));
  const childEnv = { ...env };
  delete childEnv.VTB_RUNTIME_DIR;
  delete childEnv.VTB_BROKER_INSTANCE_ID;
  const selected = await exec(process.execPath, [join(bundle, 'start.mjs'), '--binding', grant.bindingFile],
    { cwd: bundle, env: childEnv, windowsHide: true, timeout: 65000 });
  const assignment = JSON.parse(selected.stdout);
  assert.equal(assignment.brokerInstanceId, started.brokerInstanceId);
  assert.equal(assignment.panel, false);
  const directGrant = JSON.parse(await run(cli, 'grant', '--managed', '--name', 'codex', '--role', 'agent', '--allow', 'read'));
  const overview = await exec(process.execPath, [join(clients, 'direct.mjs'), '--client', 'codex', '--binding',
    directGrant.bindingFile, '--once'], { cwd: prefix, env: childEnv, windowsHide: true, timeout: 20000 });
  assert.equal(JSON.parse(overview.stdout).access.principalId, directGrant.principalId);
  // Native DSH runs in this test process. Keep the host's VTB overrides out of its worker too.
  for (const key of Object.keys(process.env)) if (/^VTB_/i.test(key)) delete process.env[key];
  const { apply } = await import(pathToFileURL(join(bundle, manifest.exports['.'])));
  const tools = new Map();
  let disposeAgent, dispose;
  apply({
    tools: { register: tool => tools.set(tool.name, tool) },
    on(name, handler) { if (name === 'agent/disposed') disposeAgent = handler; },
    effect(start) { dispose = start(); },
  });
  const agent = {};
  const call = (name, args) => tools.get('vtb_' + name).execute(args, { agent });
  try {
    assert.ok(tools.get('vtb_read').isConcurrencySafe({}));
    assert.equal(tools.get('vtb_input').isConcurrencySafe({}), false);
    for (const key of ['agent', 'conversationId', 'lease', 'generation']) {
      assert.ok(!Object.hasOwn(tools.get('vtb_input').parameters.properties, key));
    }
    const live = await call('overview', {});
    assert.equal(live.version, pkg.version);
    assert.equal(live.brokerInstanceId, started.brokerInstanceId);
    assert.equal(live.protocol, 3);
    assert.equal(live.access.principalId, grant.principalId);
    assert.ok(live.access.requireConversation);
    const created = await call('create', { program: process.execPath, args: ['-e', 'setTimeout(()=>{}, 30000)'] });
    try {
      assert.ok(created.operationId);
      assert.equal(created.view, undefined);
      assert.equal(created.attachError, undefined);
      // No native controller or viewer assignment. Never launch an external window as a fallback.
      await assert.rejects(call('attach', { session: created.id }), { code: 'PANEL_UNAVAILABLE' });
      const active = await call('list', {});
      assert.equal(active.find(item => item.id === created.id).viewerCount, 0);
      await assert.rejects(call('acquire', { session: created.id }), { code: 'FORBIDDEN' });
    } finally { await run(cli, 'close', created.id); }
  } finally {
    await disposeAgent({ agent });
    await dispose();
  }
  console.log('PASS installed direct adapter, Codex marketplace, Antigravity skill and native DSH binding');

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
