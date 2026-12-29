// Stage the public distribution without touching the checkout or the user's
// existing installation. npm-shrinkwrap pins the same tree as npm ci.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const [destination, wiki] = process.argv.slice(2);
if (!process.env.npm_execpath || !destination || process.argv.length > 4) {
  throw Error('Use npm run package -- <new-output-directory> [exported-wiki-directory]');
}
const output = path.resolve(destination);
const stage = path.join(output, 'package');
await mkdir(output);
await mkdir(stage);
for (const file of ['README.md', 'LICENSE', '.agents/plugins/marketplace.json',
  'agent-clients/direct.mjs', 'agent-clients/view.mjs']) {
  await cp(path.join(root, '..', file), path.join(stage, file));
}
for (const entry of ['manage.mjs', 'clients.mjs', 'hosts.py', 'Management.md']) {
  await cp(path.join(root, 'scripts', entry), path.join(stage, 'scripts', entry));
}
const readme = path.join(stage, 'README.md');
await writeFile(readme, (await readFile(readme, 'utf8')).replaceAll('](bridge/scripts/Management.md)', '](scripts/Management.md)'));
// A release may include pairs of public pages from a clean Wiki export.
// Building from the code checkout alone never needs network access to the Wiki.
if (wiki) {
  const pages = new Set((await readdir(wiki, { withFileTypes: true }))
    .filter(entry => entry.isFile()).map(entry => entry.name));
  if (!pages.has('Documentation-zh-CN.md') || !pages.has('Documentation.md')) {
    throw Error('Expected an exported VTB Wiki with both documentation indexes.');
  }
  const guides = new Set(pages.has('Home.md') ? ['Home.md'] : []);
  for (const name of pages) {
    if (!/^[A-Z][A-Za-z0-9-]*-zh-CN\.md$/.test(name)) continue;
    const english = name.replace(/-zh-CN\.md$/, '.md');
    if (english.toLowerCase() === 'readme.md' || !pages.has(english)) throw Error('Unexpected Wiki page: ' + name);
    guides.add(english).add(name);
  }
  const images = new Set();
  for (const page of [...guides, 'README.md']) {
    const source = path.join(guides.has(page) ? wiki : stage, page);
    const markdown = await readFile(source, 'utf8');
    const offline = markdown
      .replace(/\]\(https:\/\/github\.com\/Prz1y\/visible-terminal-bridge-for-agent-clients\/wiki\/([\w-]+)(?=[#)])/g,
        (link, name) => guides.has(name + '.md') ? '](' + name + '.md' : link)
      .replace(/\]\(https:\/\/raw\.githubusercontent\.com\/wiki\/Prz1y\/visible-terminal-bridge-for-agent-clients\/images\/([\w-]+\.png)\)/g,
        (_, name) => {
          images.add(name);
          return '](images/' + name + ')';
        });
    await writeFile(path.join(stage, page), offline);
  }
  for (const image of images) await cp(path.join(wiki, 'images', image), path.join(stage, 'images', image));
}
for (const item of ['src', 'examples']) {
  await cp(path.join(root, item), path.join(stage, item), { recursive: true });
}
// Only ship adapter source. In particular, a live DSH bundle may have a
// private .local directory with runtime files next to its entry points.
const adapters = {
  codex: ['plugin/plugin.json', 'plugin/icon.svg', 'plugin/skills/vtb/SKILL.md',
    'plugin/skills/vtb/agents/openai.yaml', 'plugin/skills/vtb/scripts/panel.py',
    'README.md', 'SKILL.md', 'agents/openai.yaml', 'scripts/terminal.py'],
  antigravity: ['plugin/plugin.json', 'plugin/icon.svg', 'plugin/skills/vtb/SKILL.md', 'plugin/skills/vtb/scripts/panel.py',
    'README.md', 'keys.mjs', 'visible-terminal-bridge/SKILL.md', 'mcp_config.example.json'],
  'deepseek-harness': ['package.json', 'README.md', 'client.mjs', 'start.mjs', 'index.mjs', 'worker.mjs', 'panel.mjs',
    'native-panel.mjs', 'viewer-worker.mjs', 'lib/client.js',
    'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'skills/visible-terminal-bridge.md'],
};
for (const [client, entries] of Object.entries(adapters)) {
  for (const entry of entries) {
    const file = path.join('agent-clients', client, entry);
    await cp(path.join(root, '..', file), path.join(stage, file));
  }
}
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
