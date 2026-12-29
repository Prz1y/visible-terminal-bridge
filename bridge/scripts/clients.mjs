#!/usr/bin/env node
// Provision local plugin sources. The client, not this process, owns its profile.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { isBindingFile, validateBinding } from '../src/bindings.js';
import { BridgeError, requireValue as check } from '../src/errors.js';
import { uuid } from '../src/protocol.js';

const help = `Local VTB client setup
  node clients.mjs setup --root DIR --clients codex,antigravity,dsh
       (--session UUID | --all-sessions) [--manage-sessions] [--secret-use] [--apply]
  node clients.mjs setup --root DIR [--apply]      Refresh existing plugin sources
  node clients.mjs doctor --root DIR [--hosts]    Check broker, grants and local sources
  node clients.mjs register|unregister --root DIR [--only NAME] [--apply]
     [--python FILE] [--codex-cli FILE] [--agy-cli FILE] [--dsh-cli FILE]
  node clients.mjs remove --root DIR [--apply]    Revoke the selected grants and remove generated files

Run from an operator shell after starting the managed broker. Setup and remove
are previews until --apply. Start with one terminal or explicitly select all
current and future terminals. Only --manage-sessions permits creation and close.
--secret-use is for Codex and Antigravity only. The plugin managers are separate.`;
const supported = ['codex', 'antigravity', 'dsh'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const encoded = item => JSON.stringify(item, null, 2) + '\n';
const posix = file => file.split(sep).join('/');
const bool = { type: 'boolean' };
const text = { type: 'string' };
const read = file => {
  const stat = lstatSync(file);
  check(stat.isFile() && stat.nlink === 1 && relative(file, realpathSync(file)) === '',
    'UNSAFE_PATH', 'Use regular files in the managed installation.');
  return readFileSync(file);
};
function json(file) {
  try { return JSON.parse(read(file)); }
  catch { throw new BridgeError('BAD_STATE', 'Check the install and client records. No automatic replacement.'); }
}

function policies({ clients, scope, manage, secrets }) {
  check(Array.isArray(clients) && clients.length && clients.every(name => supported.includes(name)) &&
    new Set(clients).size === clients.length && (scope === '*' || uuid.safeParse(scope).success) &&
    typeof manage === 'boolean' && typeof secrets === 'boolean' && (!manage || scope === '*') &&
    (!secrets || manage && clients.some(name => name !== 'dsh')), 'INVALID_PLAN', help);
  const assignments = [];
  for (const displayName of clients) {
    const sessions = scope === '*' ? '*' : [scope];
    const permissions = ['read', 'history', 'lease', 'input', 'open'];
    if (manage) permissions.push('create', 'focus', 'close-view', 'close', 'forget');
    if (secrets && displayName !== 'dsh') permissions.push('secret-use');
    assignments.push({ role: 'agent', displayName, permissions, sessions, views: manage ? '*' : [],
      ...(displayName === 'dsh' && { requireConversation: true }) },
    { role: 'human', displayName: displayName + '-viewer', sessions, views: [],
      permissions: ['read', 'attach', 'human-input', 'history', 'private-input'] });
  }
  return assignments;
}

function prepare(root, pkg, plan, paths) {
  const files = new Map();
  const location = join(root, 'clients');
  const cli = join(pkg, 'src', 'cli.js');
  function copy(entry) {
    const src = join(pkg, entry);
    if (lstatSync(src).isDirectory()) {
      for (const child of readdirSync(src)) copy(join(entry, child));
    } else files.set(join(location, entry), read(src));
  }
  copy('agent-clients/direct.mjs');
  copy('agent-clients/view.mjs');
  const generated = (name, data) => files.set(join(location, name), Buffer.from(encoded(data)));
  for (const name of plan.clients) {
    const binding = paths[name], viewer = paths[name + '-viewer'];
    if (name === 'dsh') {
      const prefix = 'agent-clients/deepseek-harness';
      const manifest = json(join(pkg, prefix, 'package.json'));
      for (const entry of ['package.json', ...manifest.files]) {
        check(!entry.includes('..') && /^[a-zA-Z0-9./_-]+$/.test(entry) && !entry.startsWith('/'),
          'BAD_STATE', 'Invalid DSH package entry.');
        copy(join(prefix, entry));
      }
      generated(prefix + '/.local/managed.json', { format: 1 });
      generated(prefix + '/.local/client.json', { binding, viewerBinding: viewer });
      continue;
    }
    if (name === 'codex') copy('.agents/plugins/marketplace.json');
    else copy('agent-clients/antigravity/keys.mjs');
    const selector = join(root, name + '.env');
    files.set(selector, Buffer.from([
      'VTB_RUNTIME_DIR="' + posix(dirname(binding)) + '"',
      'VTB_CREDENTIAL_FILE="' + posix(binding) + '"', 'VTB_AUTO_TAKEOVER=1', '',
    ].join('\n')));
    const plugin = join('agent-clients', name, 'plugin');
    copy(plugin);
    const skill = join(location, plugin, 'skills', 'vtb');
    const file = join(skill, 'SKILL.md');
    const terminal = posix(join(pkg, 'agent-clients/codex/scripts/terminal.py'));
    let guide = files.get(file).toString()
      .replace(/For a managed grant, replace [^\n]*?For a standalone adapter, append [^\n]*?\. /,
        'Keep the assigned command prefix. ')
      .replace(/--env-file "<assigned [^>]+>"/, () => '--env-file "' + posix(selector) + '" --cli "' + posix(cli) + '"')
      .replace('agent-clients/codex/scripts/terminal.py list', () => 'python "' + terminal + '" list');
    for (const [key, value] of Object.entries({
      'VTB root': location, skill, 'installed src/cli.js': cli, 'terminal.py': terminal,
      'absolute node.exe': process.execPath, 'node.exe': process.execPath, [name + '.env']: selector,
      'viewer binding': viewer,
    })) guide = guide.replaceAll('<' + key + '>', () => posix(value));
    check(guide.includes('--binding "' + posix(viewer) + '"') && guide.includes('--cli "' + posix(cli) + '"') &&
      !guide.includes('<assigned '), 'BAD_TEMPLATE', 'Check the plugin templates in this build.');
    const launcher = posix(join(root, process.platform === 'win32' ? 'vtbtui.cmd' : 'vtbtui'));
    guide += '\nThe assigned external TUI launcher is ' + JSON.stringify(launcher) + '. Verify this path before using a PATH alias.\n';
    files.set(file, Buffer.from(guide));
  }
  return files;
}

function commands(root, clients) {
  const dir = join(root, 'clients');
  const agents = join(dir, 'agent-clients');
  const steps = {
    codex: [['codex', 'plugin', 'marketplace', 'add', dir], ['codex', 'plugin', 'add', 'visible-terminal-bridge@vtb']],
    antigravity: [['agy', 'plugin', 'install', join(agents, 'antigravity', 'plugin')]],
    dsh: [[process.platform === 'win32' && process.env.LOCALAPPDATA ?
      join(process.env.LOCALAPPDATA, 'Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd') : 'dsh', 'plugin', '--profile', 'desktop', 'add', '--offline', '--ignore-scripts',
      '@local/visible-terminal-bridge@link:' + posix(join(agents, 'deepseek-harness'))]],
  };
  return clients.flatMap(name => steps[name]);
}

// Only installed plugin files can nominate a destination. A receipt may
// describe the previous release if setup follows an upgrade or rollback.
function revisions(root, files, state, previous, remove) {
  const hashes = {};
  const updates = [];
  for (const file of new Set([...previous.keys(), ...files.keys()])) {
    const key = posix(relative(root, file));
    check(key && !key.startsWith('../') && relative(root, file) !== '..',
      'BAD_STATE', 'Invalid client output path.');
    const current = lstatSync(file, { throwIfNoEntry: false }) ? read(file) : undefined;
    const owned = previous.has(file);
    const unchanged = current ? owned && hash(current) === state.hashes[key] : !owned || remove;
    check(unchanged,
      'CLIENT_MODIFIED', 'A generated file has changed or belongs to a different installation. Inspect ' + key);
    const data = files.get(file);
    if (data) hashes[key] = hash(data);
    if (data ? !current?.equals(data) : current !== undefined) updates.push({ file, data, current });
  }
  check(!state || Object.keys(state.hashes).length === previous.size, 'CLIENT_MODIFIED',
    'The previous client source inventory does not match its package.');
  return { hashes, updates };
}

function packageRoot(root, state, version) {
  check(typeof version === 'string' && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version) &&
    Object.hasOwn(state.versions, version), 'BAD_STATE', 'Inspect the managed version record.');
  const pkg = join(root, 'install', version, 'node_modules', 'visible-terminal-bridge');
  const meta = json(join(pkg, 'package.json'));
  check(meta.version === version && meta.name === state.name, 'BAD_STATE', 'Check the installed package.');
  return pkg;
}

function publish(root, file, data) {
  const folder = dirname(file);
  let current = root;
  for (const part of relative(root, folder).split(sep).filter(Boolean)) {
    current = join(current, part);
    if (!lstatSync(current, { throwIfNoEntry: false })) mkdirSync(current, { mode: 0o700 });
    check(lstatSync(current).isDirectory() && relative(current, realpathSync(current)) === '',
      'UNSAFE_PATH', 'Refusing to write through a linked directory.');
  }
  const tmp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
  try { renameSync(tmp, file); } finally { if (existsSync(tmp)) unlinkSync(tmp); }
}

function diagnose(cli, runtime, info, paths, assignments, sessionActive) {
  const ids = new Set();
  return assignments.map(spec => {
    const child = spawnSync(process.execPath, [cli, '--compact', 'info'], { windowsHide: true,
      encoding: 'utf8', timeout: 35000, env: { ...process.env, VTB_RUNTIME_DIR: runtime,
        VTB_CREDENTIAL_FILE: paths[spec.displayName], VTB_BROKER_INSTANCE_ID: info.brokerInstanceId } });
    let response;
    try { response = JSON.parse(child.stdout); } catch {}
    const user = response?.access;
    check(child.status === 0 && !child.error && response?.health?.status === 'ready' && response.brokerInstanceId === info.brokerInstanceId &&
      response.protocol === info.protocol && response.version === info.version && user?.role === spec.role &&
      user.displayName === spec.displayName && !ids.has(user.principalId) && user.permissions.length === spec.permissions.length &&
      spec.permissions.every(p => user.permissions.includes(p)) && !!user.requireConversation === !!spec.requireConversation &&
      isDeepStrictEqual(user.views, spec.views) && (isDeepStrictEqual(user.sessions, spec.sessions) ||
        spec.sessions !== '*' && Array.isArray(user.sessions) && !user.sessions.length && !sessionActive),
    'AUTHENTICATION_FAILED', 'Check the ' + spec.displayName + ' assignment and broker. No permissions were changed.');
    ids.add(user.principalId);
    return { name: user.displayName, role: user.role, verified: true };
  });
}

function hostRegistration(root, pkg, command, args, record, inUse) {
  const python = args.python ?? (process.platform === 'win32' ? 'python.exe' : 'python3');
  const argv = ['-B', join(pkg, 'scripts', 'hosts.py'), command, '--root', root];
  for (const key of ['only', 'codex-cli', 'agy-cli', 'dsh-cli']) {
    if (args[key]) argv.push('--' + key, args[key]);
  }
  if (args.apply) argv.push('--apply');
  if (inUse) argv.push('--in-use');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^VTB_/i.test(k)));
  env.PYTHONIOENCODING = 'utf-8';
  const result = spawnSync(python, argv, { env, encoding: 'utf8', windowsHide: true, timeout: 480000 });
  let summary;
  for (const line of (result.stdout ?? '').split(/\r?\n/).filter(Boolean)) {
    const event = JSON.parse(line);
    if (event.record && args.apply) {
      if (Object.keys(event.record).length) publish(root, record, encoded({ format: 1, profiles: event.record }));
      else if (existsSync(record)) unlinkSync(record);
    } else summary = event;
  }
  check(!result.error && result.status === 0 && summary?.hosts, 'HOST_REGISTRATION',
    summary?.error ?? 'Check Python 3.11+, the host CLI and profile. Run doctor --hosts.');
  return summary;
}

function configure(args, prior) {
  if (!args.clients && !args.session && !args['all-sessions'] && !args['manage-sessions'] && !args['secret-use']) {
    check(prior, 'NO_CLIENTS', 'Run setup with --clients and select a session or --all-sessions.');
    return prior.plan;
  }
  check(args.clients && !!args.session !== !!args['all-sessions'], 'INVALID_PLAN', help);
  const plan = { clients: args.clients.split(',').sort(), scope: args.session?.toLowerCase() ?? '*',
    manage: !!args['manage-sessions'], secrets: !!args['secret-use'] };
  check(!prior || isDeepStrictEqual(prior.plan, plan), 'PLAN_CHANGED',
    'Review the current assignments. Remove them explicitly before changing their scope.');
  return plan;
}

async function execute(root, command, args) {
  const state = json(join(root, 'active.json'));
  const version = state.active;
  check(state.format === 1 && state.name === 'visible-terminal-bridge' && typeof version === 'string' &&
    /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version) && state.versions?.[version],
  'NOT_INSTALLED', 'Run the VTB installation manager and check status first.');
  const pkg = packageRoot(root, state, version);
  const cli = join(pkg, 'src/cli.js');
  const runtime = join(root, 'runtime/shared');
  const record = join(root, 'clients', 'assignments.json');
  const prior = lstatSync(record, { throwIfNoEntry: false }) ? json(record) : undefined;
  check(!prior || prior.format === 1 && prior.plan && prior.paths && prior.hashes,
    'BAD_STATE', 'The stored client assignments are invalid.');
  const plan = configure(args, prior);
  const assignments = policies(plan);
  const apply = !!args.apply;
  const remove = command === 'remove';
  const doctor = command === 'doctor';
  const registration = command === 'register' || command === 'unregister';
  const hostRecord = join(root, 'clients', 'hosts.json');
  if (lstatSync(hostRecord, { throwIfNoEntry: false })) {
    const receipt = json(hostRecord);
    check(receipt?.format === 1 && receipt.profiles && typeof receipt.profiles === 'object' &&
      !Array.isArray(receipt.profiles) && Object.entries(receipt.profiles).every(([name, entry]) =>
        plan.clients.includes(name) && typeof entry?.home === 'string' && isAbsolute(entry.home) &&
        (name === 'dsh' ? entry.digest === 'linked' : /^[0-9a-f]{64}$/.test(entry.digest))),
    'BAD_STATE', 'Check the local host registration receipt.');
    check(!remove || !Object.keys(receipt.profiles).length,
      'HOSTS_REGISTERED', 'Use clients unregister --apply before removing these clients.');
  }
  const dryRun = !doctor && !apply;
  check(relative(runtime, realpathSync(runtime)) === '', 'BAD_STATE', 'Expected the managed runtime and package.');
  process.env.VTB_RUNTIME_DIR = runtime;
  const { connectBridge, requireLocalOperator, readBridgeInfo, verifyPath } = await import('../src/ipc.js');
  requireLocalOperator();
  const client = await connectBridge({ role: 'control' });
  const issued = [];
  const written = [];
  try {
    const info = await readBridgeInfo(client);
    check(info.protocol === 3 && info.health.status === 'ready' && info.access.role === 'control' &&
      info.version === version && relative(info.cliPath, cli) === '' && relative(info.runtimeDirectory, runtime) === '',
    'WRONG_BROKER', 'Use the operator shell for the active installation and its shared broker.');
    const active = await client.request('list', { status: 'active' });
    const sessionActive = plan.scope === '*' || active.some(item => item.id === plan.scope && item.status === 'running');
    if (!prior) check(sessionActive,
      'SESSION_NOT_ACTIVE', 'The selected session must still be running.');
    const assigned = new Map();
    for (const name of readdirSync(runtime).filter(isBindingFile)) {
      const path = join(runtime, name);
      await verifyPath(path, 'file');
      const binding = validateBinding(runtime, path, json(path), info.runtimeId);
      const spec = assignments.find(a => a.displayName === binding.policy.displayName);
      if (!spec) continue;
      check(!assigned.has(spec.displayName) && prior?.paths[spec.displayName] === path &&
        binding.brokerInstanceId === info.brokerInstanceId && isDeepStrictEqual(binding.policy, spec),
      'ASSIGNMENT_CONFLICT', 'Inspect the existing ' + spec.displayName + ' binding. Automatic replacement is disabled.');
      assigned.set(spec.displayName, binding);
    }
    const paths = {};
    for (const spec of assignments) {
      const name = spec.displayName;
      if (prior) {
        const file = prior.paths[name];
        check(typeof file === 'string' && isBindingFile(file) && dirname(file) === runtime,
          'BAD_STATE', 'Check the stored client binding paths.');
        check(remove || command === 'unregister' || assigned.has(name), 'ASSIGNMENT_MISSING',
          name + ' was revoked or removed. Consult the operator. No replacement grant was issued.');
        paths[name] = file;
      } else paths[name] = join(runtime, 'binding-' + randomUUID() + '.json');
    }
    const report = { command, dryRun, version, protocol: info.protocol, broker: info.health.status,
      activeSessions: active.length, assignments, hostRegistration: 'separate', commands: commands(root, plan.clients),
      launcher: join(root, process.platform === 'win32' ? 'vtbtui.cmd' : 'vtbtui'),
      ...(!sessionActive && { sessionActive: false,
        reminder: 'The assigned session is no longer active. Remove this assignment before selecting a new UUID.' }) };
    if (doctor) check(prior.version === version, 'REFRESH_REQUIRED',
      'Run clients setup --apply, then refresh the selected hosts.');
    const previous = prior ? prepare(root, packageRoot(root, state, prior.version), plan, paths) : new Map();
    const generate = () => revisions(root, remove ? new Map() : prepare(root, pkg, plan, paths), prior, previous, remove);
    // Check conflicts before issuing even one grant. Preview never writes.
    let { hashes, updates } = generate();
    report.changedFiles = updates.length;
    if (doctor || registration) {
      if (command !== 'unregister') {
        check(!updates.length && prior.version === version, 'REFRESH_REQUIRED', 'Refresh the generated plugins first.');
        report.identities = diagnose(cli, runtime, info, paths, assignments, sessionActive);
      }
      if (registration || args.hosts) {
        report.hostRegistration = hostRegistration(root, pkg, command, args, hostRecord,
          active.some(s => plan.scope === '*' || plan.scope === s.id));
        if (doctor && !report.hostRegistration.ready) process.exitCode = 1;
      }
      return report;
    }
    if (prior && (remove || updates.length)) {
      check(!active.some(s => plan.scope === '*' || plan.scope === s.id), 'SESSIONS_RUNNING', 'Finish the active sessions before refreshing or removing clients.');
    }
    if (remove) report.reminder = 'Unregister any manually installed hosts before removing client sources.';
    if (dryRun) return report;
    if (remove) {
      try {
        for (const { principalId } of assigned.values()) await client.request('revoke', { principalId });
        // Keep the receipt until the last removal. A retry tolerates missing
        // generated files, but never removes modified or unrelated files.
        for (const { file } of updates) unlinkSync(file);
        unlinkSync(record);
      } catch {
        throw new BridgeError('RECOVERY_REQUIRED', 'Removal was interrupted. Check the installation and repeat remove --apply.');
      }
      const dirs = new Set();
      for (const file of previous.keys()) {
        for (let d = dirname(file); d !== root; d = dirname(d)) dirs.add(d);
      }
      for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
        if (existsSync(dir) && relative(dir, realpathSync(dir)) === '' && readdirSync(dir).length === 0) rmdirSync(dir);
      }
      return { command, version, revoked: assigned.size, removedFiles: updates.length, hostRegistration: 'separate' };
    }
    if (prior && !updates.length && prior.version === version) return report;
    if (!prior) {
      for (const spec of assignments) {
        const g = await client.request('grant', { ...spec, managed: true });
        issued.push(g.principalId);
        paths[spec.displayName] = g.bindingFile;
      }
      ({ hashes, updates } = generate());
    }
    for (const change of updates) {
      if (change.data) publish(root, change.file, change.data);
      else unlinkSync(change.file);
      written.push(change);
    }
    publish(root, record, encoded({ format: 1, version, plan, paths, hashes }));
    return report;
  } catch (error) {
    // Only undo files and managed grants from this attempt.
    let partial = false;
    for (const { file, current } of written.reverse()) {
      try { if (current) publish(root, file, current); else unlinkSync(file); } catch { partial = true; }
    }
    for (const principalId of issued) {
      try { await client.request('revoke', { principalId }); } catch { partial = true; }
    }
    check(!partial, 'RECOVERY_REQUIRED', 'Inspect managed assignments before running setup again.');
    throw error;
  } finally { client.close(); }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    root: text, clients: text, session: text, 'all-sessions': bool, 'manage-sessions': bool,
    'secret-use': bool, apply: bool, help: bool, hosts: bool, only: text, python: text,
    'codex-cli': text, 'agy-cli': text, 'dsh-cli': text,
  } });
  if (values.help) return console.log(help);
  const [command] = positionals;
  const flags = {
    setup: ['clients', 'session', 'all-sessions', 'manage-sessions', 'secret-use', 'apply'],
    remove: ['apply'], doctor: ['hosts'], register: ['apply'], unregister: ['apply'],
  };
  const hostFlags = ['only', 'python', 'codex-cli', 'agy-cli', 'dsh-cli'];
  const hosts = values.hosts || command === 'register' || command === 'unregister';
  check(positionals.length === 1 && values.root?.trim() && Object.hasOwn(flags, command) &&
    Object.keys(values).every(k => k === 'root' || flags[command].includes(k) || hosts && hostFlags.includes(k)),
  'INVALID_PLAN', help);
  check(!Object.keys(process.env).some(k => /^VTB_/i.test(k)),
    'INHERITED_SELECTOR', 'Run as the local operator without inherited VTB settings.');
  const root = resolve(values.root);
  check(relative(root, realpathSync(root)) === '' && !/[\p{Cc}"$%\x60]/u.test(root + process.execPath),
    'UNSAFE_PATH', 'Use an absolute, physical install root suitable for quoted commands.');
  const lock = join(root, '.vtb-manage.lock');
  if (values.apply) writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  try {
    const report = await execute(root, command, values);
    console.log(encoded(report).trimEnd());
  } finally { if (values.apply) unlinkSync(lock); }
}

main().catch(error => {
  const hints = {
    ENOENT: 'Check the installation path and start the broker with the managed CLI.',
    BROKER_UNAVAILABLE: 'Start the shared broker with the managed CLI, then run doctor again.',
    EEXIST: 'Another installation operation may be in progress. Check status before retrying.',
  };
  console.error(JSON.stringify({ error: { code: error.code ?? 'CLIENT_SETUP_FAILED',
    message: hints[error.code] ?? (error instanceof BridgeError ? error.message : 'Run clients --help and check the installation.') } }));
  process.exitCode = 1;
});
