#!/usr/bin/env node
// Standalone local operator entry point. It must work before npm install.
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';

const help = `Visible Terminal Bridge installation manager

  node manage.mjs install ARCHIVE.tgz --sha256 HEX --root DIR [--offline] [--dry-run]
  node manage.mjs upgrade ARCHIVE.tgz --sha256 HEX --root DIR [--offline] [--dry-run]
  node manage.mjs status|rollback|uninstall --root DIR [--dry-run]
  node manage.mjs cli|tui|clients --root DIR -- [arguments...]

Use an empty directory for the first install. Run as the local operator.
Version changes require idle terminals. Managed bindings and logs stay in
runtime/shared. Unregister host plugins before uninstalling the program.`;
const self = fileURLToPath(import.meta.url);
const windows = process.platform === 'win32';
const name = 'visible-terminal-bridge';
const versionPattern = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/;
const hashPattern = /^[a-f0-9]{64}$/;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => readFileSync(file, 'utf8');
const fileHash = file => digest(readFileSync(file));
const check = (ok, code, message) => { if (!ok) throw Object.assign(new Error(message), { code, public: true }); };
const validVersion = value => typeof value === 'string' && versionPattern.test(value);
const safeJson = data => {
  try { return JSON.parse(data); }
  catch { check(false, 'BAD_JSON', 'Invalid manifest or unexpected command output.'); }
};

function options(args) {
  const command = args.shift();
  const pass = ['cli', 'tui', 'clients'].includes(command);
  const marker = args.indexOf('--');
  const tail = marker < 0 ? [] : args.splice(marker).slice(1);
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    root: { type: 'string' }, sha256: { type: 'string' }, offline: { type: 'boolean' }, 'dry-run': { type: 'boolean' },
  } });
  const needsPackage = ['install', 'upgrade'].includes(command);
  check(values.root?.trim() && (pass || marker < 0) &&
    (pass || needsPackage || ['status', 'uninstall', 'rollback'].includes(command)) &&
    (needsPackage ? positionals.length === 1 && hashPattern.test(values.sha256?.toLowerCase()) :
      !positionals.length && values.sha256 === undefined && !values.offline) && !(pass && values['dry-run']),
  'USAGE', help);
  check(command !== 'clients' || !tail.some(arg => arg === '--root' || arg.startsWith('--root=')),
    'USAGE', 'Supply the installation root once, before --.');
  const root = resolve(values.root);
  check(dirname(root) !== root && !/[\p{Cc}"$%\x60]/u.test(root),
    'UNSAFE_PATH', 'Choose a dedicated installation directory suitable for client commands.');
  const runtime = join(root, 'runtime', 'shared');
  if (!windows) {
    const limit = process.platform === 'linux' ? 107 : 103;
    check(Buffer.byteLength(join(runtime, 'bridge.sock')) <= limit, 'SOCKET_PATH',
      'Choose a shorter install root. The local socket path exceeds ' + limit + ' UTF-8 bytes.');
  }
  return { command, root, runtime, tail, pass, dry: Boolean(values['dry-run']), offline: values.offline,
    archive: positionals[0], sha256: values.sha256?.toLowerCase(), manager: join(root, 'manage.mjs'),
    launcher: join(root, windows ? 'vtbtui.cmd' : 'vtbtui'), state: join(root, 'active.json'), lock: join(root, '.vtb-manage.lock') };
}

function physical(path, kind, optional = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat && optional) return false;
  check(stat && (kind === 'dir' ? stat.isDirectory() : stat.isFile() && stat.nlink === 1) &&
    relative(path, realpathSync.native(path)) === '', 'UNSAFE_PATH', 'Expected a physical ' + kind + ' at ' + path);
  return true;
}

function layout(o, version) {
  check(validVersion(version), 'BAD_STATE', 'Invalid managed version.');
  const prefix = join(o.root, 'install', version);
  const packageRoot = join(prefix, 'node_modules', name);
  return { prefix, packageRoot, cli: join(packageRoot, 'src', 'cli.js'), tui: join(packageRoot, 'src', 'tui.js'),
    clients: join(packageRoot, 'scripts', 'clients.mjs'), codexMarketplace: packageRoot,
    antigravityPlugin: join(packageRoot, 'agent-clients', 'antigravity', 'plugin'),
    dshPlugin: join(packageRoot, 'agent-clients', 'deepseek-harness') };
}

function state(o) {
  if (!physical(o.state, 'file', true)) {
    check(!existsSync(o.root) || readdirSync(o.root).every(n => n === basename(o.lock)),
      'UNMANAGED_ROOT', 'Choose a new empty directory. This manager cannot adopt an existing installation.');
    return { format: 1, name, active: null, previous: null, versions: {} };
  }
  const s = safeJson(read(o.state));
  check(s?.format === 1 && s.name === name && s.versions && typeof s.versions === 'object' &&
    !Array.isArray(s.versions) && [s.active, s.previous].every(v => v === null || validVersion(v) && Object.hasOwn(s.versions, v)) &&
    (s.active ? hashPattern.test(s.manager) : !s.manager && s.previous === null && !Object.keys(s.versions).length) &&
    Object.entries(s.versions).every(([v, r]) => validVersion(v) && hashPattern.test(r?.sha256) && hashPattern.test(r?.manifest)),
  'BAD_STATE', 'Invalid VTB installation record. No version selected.');
  for (const path of [join(o.root, 'install'), dirname(o.runtime), o.runtime, join(o.root, 'clients')]) physical(path, 'dir', true);
  if (s.launcher) {
    if (physical(o.launcher, 'file', s.removing === true)) {
      check(fileHash(o.launcher) === s.launcher, 'MODIFIED', 'The vtbtui launcher was modified.');
    }
  }
  if (s.manager && physical(o.manager, 'file', s.removing === true)) {
    check(fileHash(o.manager) === s.manager, 'MODIFIED', 'The local manager was modified. Restore it before switching.');
  }
  return s;
}

// Read only the regular-file layout emitted by npm pack. Never extract archive
// paths here. npm unpacks the checked bytes into a fresh, isolated prefix.
function archive(o) {
  const file = resolve(o.archive);
  check(statSync(file).isFile(), 'BAD_ARCHIVE', 'Select a regular package archive.');
  const bytes = readFileSync(file);
  check(digest(bytes) === o.sha256, 'CHECKSUM', 'The package SHA-256 differs from the supplied checksum.');
  const tar = gunzipSync(bytes, { maxOutputLength: 128 * 1024 * 1024 });
  const files = new Map();
  for (let offset = 0; offset < tar.length && tar[offset];) {
    const header = tar.subarray(offset, offset + 512);
    const entry = header.toString('utf8', 0, 100).split('\0')[0];
    const len = parseInt(header.toString('ascii', 124, 136), 8);
    offset += 512;
    check(header.length === 512 && [0, 48].includes(header[156]) && !header[345] &&
      entry.startsWith('package/') && !/[\\:\r\n]/.test(entry) &&
      entry.split('/').every(part => part && part !== '.' && part !== '..') &&
      Number.isSafeInteger(len) && len >= 0 && offset + len <= tar.length && !files.has(entry),
    'BAD_ARCHIVE', 'Use an unmodified VTB npm package.');
    files.set(entry, tar.subarray(offset, offset + len));
    offset += Math.ceil(len / 512) * 512;
  }
  const pkg = safeJson(files.get('package/package.json'));
  const lock = safeJson(files.get('package/npm-shrinkwrap.json'));
  check(pkg.name === name && validVersion(pkg.version) && !pkg.scripts && lock.name === name &&
    lock.version === pkg.version && lock.packages?.['']?.version === pkg.version &&
    ['src/cli.js', 'src/tui.js', 'scripts/clients.mjs', 'scripts/hosts.py', 'scripts/manage.mjs', 'agent-clients/direct.mjs',
      'agent-clients/view.mjs', 'agent-clients/codex/plugin/plugin.json', 'agent-clients/antigravity/plugin/plugin.json',
      'agent-clients/deepseek-harness/package.json'].every(f => files.has('package/' + f)) &&
    Object.entries(pkg.dependencies).every(([id, version]) => validVersion(version) &&
      lock.packages['node_modules/' + id]?.version === version) &&
    Object.entries(lock.packages).every(([id, p]) => !id || (!p.link && p.integrity &&
      /^https:\/\//.test(p.resolved))), 'BAD_ARCHIVE', 'Expected a VTB release with locked registry dependencies.');
  return { bytes, version: pkg.version, files };
}

function npmPath() {
  const bin = dirname(process.execPath);
  for (const path of [join(bin, 'node_modules/npm/bin/npm-cli.js'), join(bin, '../lib/node_modules/npm/bin/npm-cli.js'),
    join(bin, '../share/nodejs/npm/bin/npm-cli.js'), process.env.npm_execpath]) {
    if (path && basename(path) === 'npm-cli.js' && existsSync(path) &&
        safeJson(read(join(dirname(path), '../package.json'))).name === 'npm') return realpathSync(path);
  }
  check(false, 'MISSING_NPM', 'Install npm with Node.js or run through npm run.');
}

function run(file, args, { cwd, env, timeout = 120000, pass = false } = {}) {
  const child = spawnSync(process.execPath, [file, ...args], {
    cwd, env, windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    stdio: pass ? 'inherit' : 'pipe', timeout: pass ? undefined : timeout,
  });
  if (pass) {
    process.exitCode = child.status ?? 1;
    return;
  }
  if (child.status !== 0) {
    let code;
    try { code = JSON.parse(child.stderr).error.code; } catch {}
    const npm = basename(file) === 'npm-cli.js';
    check(false, code || (npm ? 'NPM_FAILED' : 'COMMAND_FAILED'), npm ?
      'npm could not install the locked dependencies. Check your npm cache or network.' :
      'The VTB operation failed. Check status and the local broker log.');
  }
  return child.stdout;
}

// A receipt records only files installed by the manager. Untracked files and
// client-local configuration under the prefix are never in the removal list.
function inventory(directory) {
  const files = [];
  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else {
        physical(file, 'file');
        files.push([relative(directory, file), fileHash(file)]);
      }
    }
  }
  visit(directory);
  return files;
}

function verify(o, s, version, quick) {
  const entry = s.versions[version];
  const paths = layout(o, version);
  physical(paths.prefix, 'dir');
  const receipt = join(paths.prefix, '.vtb-managed.json');
  physical(receipt, 'file');
  const contents = readFileSync(receipt);
  check(digest(contents) === entry.manifest, 'MODIFIED', 'The installed file list changed for ' + version);
  const files = safeJson(contents);
  const selected = quick && relative(paths.prefix, paths[quick]);
  if (selected) check(files.some(([path]) => path === selected), 'UNAVAILABLE', 'Command unavailable in this release.');
  check(files.some(([path, hash]) => path === 'package.tgz' && hash === entry.sha256),
    'BAD_STATE', 'Missing or inconsistent source package digest.');
  for (const [path, expected] of files) {
    if (selected && path !== selected && !(quick === 'clients' &&
      path === relative(paths.prefix, join(paths.packageRoot, 'scripts', 'hosts.py')))) continue;
    const file = resolve(paths.prefix, path);
    check(relative(paths.prefix, file) === path && !path.startsWith('..' + sep) && path !== '..' &&
      hashPattern.test(expected), 'BAD_STATE', 'Invalid receipt path.');
    if (!physical(file, 'file', s.removing === true)) continue;
    check(fileHash(file) === expected, 'MODIFIED', 'Restore the original file before switching: ' + file);
  }
  return { paths, files, receipt };
}

// Remove exact file names, then only empty directories. Never recurse into a
// directory supplied by a profile or a caller. Paths do not enter shell code.
function remove(files, dirs = []) {
  if (windows) {
    const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const code = `
      $ErrorActionPreference='Stop'
      [Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
      $directories=$false
      $list=[Collections.Generic.List[string]]::new()
      foreach ($file in [Console]::In.ReadToEnd().Split([char]10)) {
        if (!$file) {
          if ($list.Count) { Remove-Item -LiteralPath $list.ToArray() -Force }
          $directories=$true
        } elseif (!$directories) { $list.Add($file) }
        else {
          if (!(Test-Path -LiteralPath $file)) { continue }
          $dir=Get-Item -LiteralPath $file -Force
          if (!$dir.LinkType -and !$dir.GetFileSystemInfos().Length) { Remove-Item -LiteralPath $file }
        }
      }`;
    const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', code], {
      input: [...files, '', ...dirs].join('\n'), windowsHide: true,
    });
    check(result.status === 0, 'CLEANUP_FAILED', 'A managed file could not be removed. Check open handles.');
    return;
  }
  for (const file of files) unlinkSync(file);
  for (const dir of dirs) {
    try { rmdirSync(dir); }
    catch (error) { if (!['ENOTEMPTY', 'ENOENT'].includes(error.code)) throw error; }
  }
}

function removePrefix(prefix, files, receipt) {
  const dirs = new Set();
  const targets = files.map(([file]) => {
    const full = join(prefix, file);
    for (let p = dirname(full); p !== prefix; p = dirname(p)) dirs.add(p);
    return full;
  });
  // The receipt outlives every payload file, including interrupted removals.
  const clean = [...dirs].filter(d => physical(d, 'dir', true)).sort((a, b) => b.length - a.length);
  remove(targets.filter(file => physical(file, 'file', true)), clean);
  remove(receipt ? [receipt] : [], [prefix]);
}

// Unix node-gyp emits hard-linked build outputs and may add an interpreter
// link. Keep only the runtime files from the fresh compiler output. No link
// or output from another part of the installation may be followed.
function finishUnixBuild(pty) {
  const build = join(pty, 'build');
  if (!physical(build, 'dir', true)) return;
  function clean(dir) {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, ent.name);
      if (ent.isDirectory()) {
        clean(file);
        if (!readdirSync(file).length) rmdirSync(file);
      } else if (ent.isFile() && ['Release/pty.node', 'Release/spawn-helper'].includes(relative(build, file))) {
        const stats = lstatSync(file);
        if (stats.nlink > 1) {
          const copy = file + '-' + randomUUID();
          writeFileSync(copy, readFileSync(file), { mode: stats.mode & 0o777, flag: 'wx' });
          renameSync(copy, file);
        }
      } else unlinkSync(file);
    }
  }
  clean(build);
  if (!readdirSync(build).length) rmdirSync(build);
}

function stage(o, pkg) {
  const npm = npmPath();
  const paths = layout(o, pkg.version);
  const parent = dirname(paths.prefix);
  if (!physical(parent, 'dir', true)) mkdirSync(parent, { mode: 0o700 });
  const temp = mkdtempSync(join(parent, '.staging-'));
  try {
    const source = join(temp, 'package.tgz');
    writeFileSync(source, pkg.bytes, { flag: 'wx', mode: 0o600 });
    run(npm, ['install', '--prefix', temp, '--no-save', '--ignore-scripts', '--no-audit', '--no-bin-links',
      '--no-fund', '--no-update-notifier', ...(o.offline ? ['--offline'] : []), source],
    { cwd: temp, timeout: 240000 });
    const modules = join(temp, 'node_modules');
    for (const [path, bytes] of pkg.files) {
      const file = join(modules, name, path.slice('package/'.length));
      physical(file, 'file');
      check(fileHash(file) === digest(bytes), 'PACKAGE_DRIFT', 'npm installed unexpected package content.');
    }
    // Build the locked PTY binding only on platforms without a bundled binary.
    // Arbitrary npm install hooks remain disabled.
    const pty = join(modules, 'node-pty');
    physical(pty, 'dir');
    if (!existsSync(join(pty, 'prebuilds', process.platform + '-' + process.arch))) {
      const gyp = join(dirname(npm), '../node_modules/node-gyp/bin/node-gyp.js');
      const headers = resolve(dirname(process.execPath), '..');
      const local = existsSync(join(headers, 'include/node/node.h'));
      check(existsSync(gyp) && (local || !o.offline), 'BUILD_TOOLS',
        'A source build requires the npm node-gyp bundle and local Node headers in offline mode.');
      try {
        run(gyp, ['rebuild', ...(local ? ['--nodedir=' + headers] : [])], { cwd: pty, timeout: 240000 });
      } finally {
        if (!windows) finishUnixBuild(pty);
      }
    }
    const files = inventory(temp);
    const receipt = JSON.stringify(files);
    writeFileSync(join(temp, '.vtb-managed.json'), receipt, { flag: 'wx', mode: 0o600 });
    check(!lstatSync(paths.prefix, { throwIfNoEntry: false }), 'VERSION_EXISTS', 'The target prefix exists.');
    renameSync(temp, paths.prefix);
    return { sha256: o.sha256, manifest: digest(receipt) };
  } catch (error) {
    // Only the unique staging directory belongs to this failed installation.
    const files = inventory(temp);
    // A failed build can leave empty directories with no manifest entries.
    const empty = [];
    function collect(dir) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) collect(join(dir, entry.name));
      }
      if (dir !== temp) empty.push(dir);
    }
    collect(temp);
    remove(files.map(([rel]) => join(temp, rel)), [...empty, temp]);
    throw error;
  }
}

function runtimeEnv(o, pin) {
  return { ...process.env, VTB_RUNTIME_DIR: o.runtime, ...(pin && { VTB_BROKER_INSTANCE_ID: pin }) };
}
function operator(o, current, ...args) {
  return safeJson(run(current.cli, args, { env: runtimeEnv(o, current.pin) }));
}

function inspect(o, paths, version) {
  const info = operator(o, paths, 'info');
  check(info.version === version && info.protocol === 3 && info.cliPath === paths.cli &&
    info.runtimeDirectory === o.runtime && (info.health.status === 'offline' ||
      info.health.status === 'ready' && info.brokerRunning && info.access.role === 'control'),
  'WRONG_BROKER', 'The selected runtime is unavailable or belongs to another broker. Inspect it before switching.');
  const pin = info.brokerInstanceId;
  const current = { ...paths, pin, pid: info.health.pid };
  const sessions = pin ? operator(o, current, 'list', '--status', 'all') : [];
  const recovery = windows ? operator(o, paths, 'recover') : [];
  return { ...current, sessions, recovery, health: info.health.status };
}

function requireIdle(current) {
  check(!current?.recovery.length, 'RECOVERY_ACTIVE', 'Recover surviving PTYs before switching.');
  check(!current?.sessions.some(s => !['exited', 'lost'].includes(s.status) || s.viewerCount ||
    s.views.some(v => ['opening', 'attached'].includes(v.state))),
  'SESSIONS_RUNNING', 'Close or detach active terminals explicitly before switching versions.');
}

async function stop(o, current) {
  requireIdle(current);
  if (!current?.pin) return [];
  const exports = [];
  for (const s of current.sessions) {
    if (!s.captureOutput) continue;
    check(!s.private, 'PRIVATE_SESSION', 'Resolve private sessions before switching versions.');
    const { first, end } = operator(o, current, 'output', s.id, '--limit', '0');
    const path = join(o.runtime, 'saved-' + randomUUID() + '.vt');
    const saved = operator(o, current, 'output', s.id, '--after', String(first), '--save', path);
    check(saved.bytes === end - first, 'SAVE_FAILED', 'Captured output changed before the broker stopped.');
    exports.push({ session: s.id, path, bytes: saved.bytes, gap: first > 0 });
  }
  check(operator(o, current, 'stop', '--idle-views').stopping, 'STOP_FAILED', 'The active broker did not acknowledge shutdown.');
  for (let i = 0; i < 200; ++i) {
    try { process.kill(current.pid, 0); }
    catch (error) { if (error.code === 'ESRCH') return exports; }
    await delay(50);
  }
  check(false, 'STOP_TIMEOUT', 'The broker has not exited. No replacement started.');
}

function save(o, next) {
  const tmp = join(o.root, '.active-' + randomUUID());
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  try { renameSync(tmp, o.state); }
  catch (error) { remove([tmp]); throw error; }
}

function result(o, s, more = {}) {
  const details = s.active ? { ...layout(o, s.active), sha256: s.versions[s.active].sha256 } : {};
  return { action: o.command, dryRun: o.dry, root: o.root, manager: o.manager, launcher: o.launcher, runtime: o.runtime,
    active: s.active, previous: s.previous, installed: Object.keys(s.versions), ...details, ...more };
}

function removeInstallation(o, s, versions, exported) {
  if (!s.removing) save(o, { ...s, removing: true, exported });
  for (const { paths, files, receipt } of versions) removePrefix(paths.prefix, files, receipt);
  const tools = [o.manager, ...(s.launcher ? [o.launcher] : [])].filter(file => existsSync(file));
  remove(tools, [join(o.root, 'install')]);
  const empty = { format: 1, name, active: null, previous: null, versions: {} };
  const retained = readdirSync(o.root).filter(file => ![basename(o.state), basename(o.lock)].includes(file));
  if (retained.length) { save(o, empty); retained.push(basename(o.state)); }
  else remove([o.state]);
  return result(o, empty, { retained, exported });
}

async function manage(o) {
  const s = state(o);
  if (s.removing === true) {
    check(o.command === 'uninstall', 'REMOVAL_PENDING',
      'Repeat uninstall with the original management script to finish interrupted removal.');
    check(!existsSync(join(o.runtime, 'broker.json')) && !existsSync(join(o.runtime, 'broker.owner')),
      'BUSY', 'Check the registered broker before completing removal.');
    const versions = [];
    for (const version of Object.keys(s.versions)) {
      const prefix = layout(o, version).prefix;
      if (!physical(prefix, 'dir', true)) continue;
      if (physical(join(prefix, '.vtb-managed.json'), 'file', true)) versions.push(verify(o, s, version));
      else if (!readdirSync(prefix).length) versions.push({ paths: { prefix }, files: [] });
    }
    return o.dry ? result(o, s, { pending: true }) : removeInstallation(o, s, versions, s.exported);
  }
  if (o.pass) {
    check(s.active, 'NOT_INSTALLED', 'Install a version first.');
    const { paths } = verify(o, s, s.active, o.command);
    if (o.command === 'clients') return run(paths.clients, [...o.tail, '--root', o.root], { pass: true });
    return run(paths[o.command], o.tail, { env: runtimeEnv(o), pass: true });
  }
  const old = s.active && verify(o, s, s.active);
  const prior = old && inspect(o, old.paths, s.active);
  const configured = physical(join(o.root, 'clients', 'assignments.json'), 'file', true);
  const refresh = configured ? {
    refresh: [process.execPath, o.manager, 'clients', '--root', o.root, '--', 'setup', '--apply'],
    register: [process.execPath, o.manager, 'clients', '--root', o.root, '--', 'register', '--apply'],
    reminder: 'Refresh the generated sources, register your selected hosts again and start a new chat.',
  } : {};
  if (o.command === 'status') return result(o, s, { health: prior?.health ?? 'absent', clientsConfigured: configured,
    pid: prior?.pid, activeSessions: prior?.sessions.filter(item => ['running', 'closing'].includes(item.status)).length ?? 0,
    recoverable: prior?.recovery.length ?? 0 });
  if (o.command === 'uninstall') {
    const keep = (existsSync(o.root) ? readdirSync(o.root) : []).filter(file =>
      ![basename(o.state), basename(o.manager), basename(o.launcher), basename(o.lock), 'install'].includes(file));
    if (configured) {
      const message = 'Run clients unregister --apply, then run node "' + o.manager +
        '" clients --root "' + o.root + '" -- remove --apply while the broker is running.';
      check(o.dry, 'CLIENTS_CONFIGURED', message);
      return result(o, s, { blocked: 'CLIENTS_CONFIGURED', reminder: message, retained: keep });
    }
    requireIdle(prior);
    const versions = Object.keys(s.versions).map(v => v === s.active ? old : verify(o, s, v));
    if (o.dry || !s.active) return result(o, s, { retained: keep });
    const exported = await stop(o, prior);
    return removeInstallation(o, s, versions, exported);
  }
  const pkg = o.archive ? archive(o) : null;
  const next = pkg?.version ?? s.previous;
  check(next, 'NO_ROLLBACK', 'There is no previous release.');
  check(o.command === 'install' || s.active, 'NOT_INSTALLED', 'Install a version first.');
  const entry = s.versions[next];
  check(!pkg || !entry || entry.sha256 === o.sha256, 'CHECKSUM_CONFLICT', 'This version was installed from a different archive.');
  if (s.active === next) return result(o, s, { changed: false });
  check(o.command !== 'install' || !s.active, 'ALREADY_INSTALLED', 'Use upgrade to select a different release.');
  requireIdle(prior);
  const paths = layout(o, next);
  if (entry) verify(o, s, next);
  else check(!lstatSync(paths.prefix, { throwIfNoEntry: false }), 'VERSION_EXISTS', 'The target prefix already exists.');
  if (!s.active) check(!lstatSync(o.launcher, { throwIfNoEntry: false }),
    'EXISTING_LAUNCHER', 'Move the existing vtbtui launcher to a separate directory.');
  if (o.dry) return result(o, s, { target: next, wouldRestart: Boolean(prior?.pin), ...refresh });
  const record = entry ?? stage(o, pkg);
  const updated = { ...s, active: next, previous: s.active, versions: { ...s.versions, [next]: record } };
  let stopped = false, started, managerCreated = false;
  try {
    // Loading the new CLI must work before any live broker is touched.
    const test = { ...o, runtime: join(o.root, '.probe-' + randomUUID()) };
    check(inspect(test, paths, next).health === 'offline', 'PROBE_FAILED', 'The candidate did not pass its offline check.');
    if (!s.active) {
      const script = readFileSync(self);
      writeFileSync(o.manager, script, { flag: 'wx', mode: 0o700 });
      updated.manager = digest(script);
      managerCreated = true;
      const launcher = windows
        ? '@echo off\r\nsetlocal DisableDelayedExpansion\r\nnode "%~dp0manage.mjs" tui --root "%~dp0." -- %*\r\nexit /b %errorlevel%\r\n'
        : '#!/bin/sh\nroot=$(CDPATH= cd -P "$(dirname "$0")" && pwd) || exit 1\nexec node "$root/manage.mjs" tui --root "$root" -- "$@"\n';
      writeFileSync(o.launcher, launcher, { flag: 'wx', mode: 0o700 });
      updated.launcher = digest(launcher);
    }
    let exported = [];
    if (prior) {
      const fresh = inspect(o, old.paths, s.active);
      check(fresh.pin === prior.pin, 'STALE_INSTANCE', 'The broker changed while the package was staged.');
      requireIdle(fresh);
      if (fresh.pin) {
        exported = await stop(o, fresh);
        stopped = true;
        started = operator(o, paths, 'start');
        check(inspect(o, paths, next).pin === started.brokerInstanceId, 'START_FAILED', 'The candidate broker did not become ready.');
      }
    }
    save(o, updated);
    return result(o, updated, { changed: true, restarted: stopped, exported, ...refresh });
  } catch (error) {
    if (stopped) {
      if (started) {
        const current = inspect(o, paths, next);
        check(current.pin === started.brokerInstanceId, 'STALE_INSTANCE', 'Inspect the candidate before retrying.');
        await stop(o, current);
      }
      const restored = operator(o, old.paths, 'start');
      check(inspect(o, old.paths, s.active).pin === restored.brokerInstanceId, 'RESTORE_FAILED', 'Inspect the prior broker before retrying.');
    }
    if (!entry) {
      const { files, receipt } = verify(o, updated, next);
      removePrefix(paths.prefix, files, receipt);
    }
    if (managerCreated) remove([o.manager, ...(updated.launcher ? [o.launcher] : [])]);
    throw error;
  }
}

async function main() {
  if (process.argv.length < 3 || ['-h', '--help', 'help'].includes(process.argv[2])) return console.log(help);
  const o = options(process.argv.slice(2));
  check(!Object.keys(process.env).some(key => /^VTB_/i.test(key)) &&
    (!('CODEX_PERMISSION_PROFILE' in process.env) || process.env.CODEX_PERMISSION_PROFILE.replace(/^:/, '') === 'danger-full-access'),
  'OPERATOR_ONLY', 'Run as the local operator without inherited VTB overrides or a restricted permission profile.');
  physical(dirname(o.root), 'dir');
  const present = physical(o.root, 'dir', true);
  check(!lstatSync(o.lock, { throwIfNoEntry: false }), 'BUSY', 'A management operation is already in progress.');
  if (o.dry || o.pass || o.command === 'status') return manage(o);
  if (!present && o.command !== 'install') return manage(o);
  if (!present) mkdirSync(o.root, { mode: 0o700 });
  writeFileSync(o.lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  const install = join(o.root, 'install');
  const fresh = !lstatSync(install, { throwIfNoEntry: false });
  try { return await manage(o); }
  finally {
    if (fresh && !existsSync(o.state) && physical(install, 'dir', true) && !readdirSync(install).length) {
      remove([], [install]);
    }
    remove([o.lock]);
  }
}

try {
  const value = await main();
  if (value) console.log(JSON.stringify(value, null, 2));
} catch (error) {
  const message = error.public ? error.message : 'Check the installation directory, npm availability and arguments.';
  console.error(JSON.stringify({ error: { code: error.code ?? 'MANAGE_FAILED', message } }));
  process.exitCode = 1;
}
