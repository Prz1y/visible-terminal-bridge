// Stage the public distribution without touching the checkout or the user's
// existing installation. npm-shrinkwrap pins the same tree as npm ci.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const destination = process.argv[2];
if (!process.env.npm_execpath || !destination || process.argv.length !== 3) {
  throw Error('Use npm run package -- <new-output-directory>');
}
const output = path.resolve(destination);
const stage = path.join(output, 'package');
await mkdir(output);
await mkdir(stage);
// Keep the installed guides at the package root for offline use.
const guides = path.join(root, '..', 'doc', 'bridge');
for (const name of await readdir(guides)) {
  if (/^[A-Z0-9_-]+(?:\.zh-CN)?\.md$/.test(name)) await cp(path.join(guides, name), path.join(stage, name));
}
for (const item of ['src', 'examples']) {
  await cp(path.join(root, item), path.join(stage, item), { recursive: true });
}
// Only ship adapter source. In particular, a live DSH bundle may have a
// private .local directory with runtime files next to its entry points.
const adapters = {
  codex: ['SKILL.md', 'agents/openai.yaml', 'references/native-terminal.md', 'scripts/terminal.py'],
  antigravity: ['visible-terminal-bridge/SKILL.md'],
  'deepseek-harness': ['package.json', 'client.mjs', 'start.mjs', 'stdio.mjs', 'cordis.patch.yml',
    'icon.svg', 'locale/en.json', 'locale/zh.json', 'skills/visible-terminal-bridge.md'],
};
for (const [client, entries] of Object.entries(adapters)) {
  for (const entry of entries) {
    const file = path.join('agent-clients', client, entry);
    await cp(path.join(root, '..', file), path.join(stage, file));
  }
}
const mcpExample = path.join('doc', 'antigravity', 'mcp_config.example.json');
await cp(path.join(root, '..', mcpExample), path.join(stage, mcpExample));
await cp(path.join(root, '..', 'LICENSE'), path.join(stage, 'LICENSE'));
await cp(path.join(root, 'package-lock.json'), path.join(stage, 'npm-shrinkwrap.json'));
delete manifest.scripts;
delete manifest.devDependencies;
await writeFile(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
const schema = execFileSync(process.execPath, [path.join(root, 'src', 'schema.js')], { maxBuffer: 8 * 1024 * 1024 });
await writeFile(path.join(stage, 'protocol.schema.json'), schema);
const summary = execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts',
  '--pack-destination', output, '--json'], { cwd: stage, encoding: 'utf8' });
const [archive] = JSON.parse(summary);
console.log(JSON.stringify({ path: path.join(output, archive.filename), version: archive.version,
  integrity: archive.integrity, files: archive.files.length }));
