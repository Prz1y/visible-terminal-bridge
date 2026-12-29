// One process (or isolated worker) per agent conversation. Load the selected
// runtime only after its delegated selectors are in place. No operator fallback.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';

const here = fileURLToPath(import.meta.url);
const ownCli = ['../src/cli.js', '../bridge/src/cli.js'].map(path => fileURLToPath(new URL(path, import.meta.url)))
  .find(path => existsSync(path));
const settings = new Set(['VTB_RUNTIME_DIR', 'VTB_CREDENTIAL_FILE', 'VTB_BROKER_INSTANCE_ID',
  'VTB_AUTO_TAKEOVER', 'VTB_AUTO_ATTACH', 'VTB_CAPTURE_SSH_HOST', 'VTB_SSH_CONFIG']);

function check(ok, code, message) {
  if (!ok) throw Object.assign(new Error(message), { name: 'BridgeError', code });
}

function source(cli, file) {
  check(cli && isAbsolute(cli) && basename(cli) === 'cli.js' && existsSync(cli),
    'INVALID_INSTALL', 'Select the absolute path of the installed VTB src/cli.js with --cli.');
  return new URL(file, pathToFileURL(cli));
}

// Use the same schemas for native plugin tools and the JSON-lines client.
export async function directSchemas(cli = ownCli) {
  const { contract, uuid, createFields, acquireFields, inputFields } = await import(source(cli, 'protocol.js'));
  const z = createRequire(cli)('zod/v4');
  const fields = (method, omit) => contract[method].params.omit(omit);
  const action = z.strictObject(inputFields).omit({ conversationId: true, lease: true, generation: true });
  const replies = z.array(z.strictObject({
    prompt: z.string().min(1).max(256).regex(/^[^\x00-\x1f\x7f-\x9f]+$/u),
    answer: z.string().max(256).regex(/^[^\x00-\x1f\x7f-\x9f]*$/u),
  })).min(1).max(16);
  const logs = fields('logs', { details: true, recording: true });
  const { attachOptions, conversationId, ...creation } = createFields;
  return {
    overview: z.strictObject({ session: uuid.optional(), activity: z.literal(true).optional() }),
    list: fields('list', { details: true }),
    read: fields('snapshot', { conversationId: true, preferDelta: true }),
    events: fields('subscribe', { preferDelta: true }).extend({
      generation: z.int().nonnegative().optional(), timeoutMs: contract.wait.params.shape.timeoutMs,
    }),
    wait: fields('wait', { conversationId: true, preferDelta: true }),
    status: fields('operation-status', { conversationId: true }),
    output: contract.output.params, logs, replay: logs, 'secret-status': contract['secret-status'].params,
    create: z.strictObject({ ...creation, attachOptions: attachOptions.unwrap().omit({ autoTakeover: true }).optional() }),
    attach: fields('open', { autoTakeover: true }), focus: contract.focus.params, 'close-view': contract['close-view'].params,
    acquire: z.strictObject({ session: uuid, ttlMs: acquireFields.ttlMs, history: acquireFields.history,
      activity: z.literal(true).optional() }),
    renew: fields('renew', { conversationId: true, lease: true, generation: true }),
    input: action.extend({ capture: z.enum(['bash', 'ssh-bash', 'powershell', 'cmd']).optional(), replies: replies.optional() }),
    release: fields('release', { conversationId: true, lease: true }),
    close: z.strictObject({ session: uuid, confirm: z.literal(true) }),
    forget: contract.forget.params,
  };
}

const methods = { read: 'snapshot', status: 'operation-status', attach: 'open', replay: 'logs' };
const scoped = new Set(['read', 'wait', 'create', 'acquire', 'input', 'renew', 'release', 'status', 'close']);
const writer = new Set(['input', 'renew', 'release', 'close']);

export async function openDirect({ client, cli = ownCli, conversationId = randomUUID() }) {
  const { VTB_RUNTIME_DIR: runtime, VTB_CREDENTIAL_FILE: file, VTB_BROKER_INSTANCE_ID: pin } = process.env;
  const { uuid } = await import(source(cli, 'protocol.js'));
  const { isBindingFile } = await import(source(cli, 'bindings.js'));
  const validId = value => uuid.safeParse(value).success;
  check(['codex', 'antigravity', 'dsh'].includes(client) && validId(conversationId),
    'INVALID_SELECTOR', 'Use a supported VTB client and its own conversation.');
  check(!Object.keys(process.env).some(key => /^VTB_/i.test(key) && !settings.has(key)) &&
    runtime && isAbsolute(runtime) && file && isAbsolute(file) && !/[\r\n]/.test(file + runtime) &&
    relative(runtime, dirname(file)) === '',
    'INVALID_SELECTOR', 'Select a local delegated grant in its own runtime directory.');
  const principal = /^client-(.+)\.json$/.exec(basename(file))?.[1];
  check(isBindingFile(file) || validId(principal) && validId(pin),
    'INVALID_SELECTOR', 'Use a managed binding or an instance-pinned client credential.');
  const schemas = await directSchemas(cli);
  const { createBridgePool, invokeOnClient } = await import(source(cli, 'adapter.js'));
  const { runtimeDirectory, checkPermissionProfile } = await import(source(cli, 'ipc.js'));
  const { autoTakeover } = await import(source(cli, 'viewer-input.js'));
  checkPermissionProfile();
  const automatic = autoTakeover();
  const pool = createBridgePool({ role: 'agent' });
  const held = new Map();
  let identity;

  function verify({ hello }) {
    const { access, brokerInstanceId } = hello;
    check(hello.protocol === 3 && runtimeDirectory === resolve(runtime) && access.role === 'agent' &&
      access.displayName === client && (!principal || access.principalId === principal) &&
      (client !== 'dsh' || access.requireConversation), 'FORBIDDEN', 'Unexpected delegated VTB identity.');
    identity ??= { brokerInstanceId, principalId: access.principalId };
    check(identity.brokerInstanceId === brokerInstanceId && identity.principalId === access.principalId,
      'STALE_INSTANCE', 'Broker or principal changed. Verify the new assignment before reconnecting.');
  }

  async function call(request, { signal, identify = false } = {}) {
    check(request && typeof request.op === 'string' && Object.hasOwn(schemas, request.op),
      'INVALID_OPERATION', 'Choose a supported VTB operation.');
    const { op, ...raw } = request;
    if (op === 'release' && raw.handoff !== undefined) {
      check(schemas.release.shape.handoff, 'CAPABILITY_UNAVAILABLE', 'The installed runtime lacks release.handoff.');
    }
    const parsed = schemas[op].safeParse(raw);
    check(parsed.success, 'INVALID_PARAMS', 'Invalid ' + op + ' fields. Use exact UUIDs and omit private control fields.');
    const params = parsed.data;
    const { session } = params;
    const control = held.get(session);
    if (scoped.has(op)) params.conversationId = conversationId;
    if (writer.has(op)) {
      check(control, 'LEASE_REQUIRED', 'Acquire and inspect the session before writing.');
      params.lease = control.lease;
      if (op === 'input' || op === 'renew') params.generation = control.generation;
    }
    if (op === 'input') {
      check(['text', 'line', 'keys'].filter(key => params[key] !== undefined).length === 1 &&
        (params.expectRevision !== undefined || params.keys?.length === 1 && params.keys[0] === 'ctrl-c'),
      'INVALID_INPUT', 'Use one line, text or keys and the revision just inspected.');
      if (!params.capture && !params.replies) params.observe ??= { quietMs: 250, timeoutMs: 3000 };
    }
    if (op === 'input' || op === 'create') params.operationId ??= randomUUID();
    if (op === 'create') {
      params.cwd ??= process.cwd();
      // The client hosts the viewer. A shared CLI selector may enable automatic
      // Windows Terminal launches, but the plugin must request one explicitly.
      params.attach ??= false;
    }
    if (op === 'acquire') Object.assign(params, { agent: client, includeSnapshot: true });
    if (op === 'list') params.status ??= 'active';
    if (op === 'close') params.agent = client;
    if (op === 'replay') params.recording = true;
    const timeoutMs = op === 'wait' || params.observe ?
      (params.observe?.timeoutMs ?? params.timeoutMs ?? 10000) + 3000 : undefined;
    try {
      const result = await pool.withClient({ signal }, async connection => {
        verify(connection);
        if (params.activity) check(schemas.read.shape.activity && connection.hello.capabilities.includes('session.activity'),
          'CAPABILITY_UNAVAILABLE', 'The broker lacks session.activity.');
        if (op === 'acquire' && schemas.release.shape.handoff && connection.hello.capabilities.includes('release.handoff')) {
          params.includeHandoff = true;
        }
        const invoke = (method, args) => invokeOnClient(connection, method, args, { exact: true, compact: true, signal, timeoutMs });
        if (op !== 'overview' && !(identify && op === 'acquire')) return invoke(methods[op] ?? op, params);
        const { version, protocol, runtimeId, brokerInstanceId, access, health } = await invoke('info', {});
        const info = { version, protocol, runtimeId, brokerInstanceId, access, health: { status: health.status },
          autoTakeover: automatic };
        // An explicit startup acquisition already returns a fresh screen. Do
        // not list unrelated terminals or perform a separate screen read.
        if (op === 'acquire') return { ...info, ...await invoke('acquire', params) };
        if (session) return { ...info, snapshot: await invoke('snapshot', { session, conversationId, activity: params.activity }) };
        const sessions = await invoke('list', { status: 'active', creationContext: true, activity: params.activity });
        // Leave per-view window metadata and recovery details to an explicit list.
        return { ...info, sessions: sessions.map(item => ({
          id: item.id, name: item.name, pid: item.pid, program: item.program, status: item.status,
          private: item.private, control: item.control, viewerCount: item.viewerCount,
          ...(item.creationContext && { creationContext: item.creationContext }),
          ...(item.activity && { activity: item.activity }),
        })) };
      });
      if (op === 'acquire') {
        const { lease, ...reply } = result;
        held.set(session, { lease, generation: reply.control.generation, lastSeenRevision: reply.snapshot.revision });
        return reply;
      }
      if (op === 'create') return { ...result, operationId: params.operationId };
      if (op === 'release') {
        if (held.get(session) === control) held.delete(session);
        return { session, brokerInstanceId: identity.brokerInstanceId, owner: result.owner,
          generation: result.generation, lastSeenRevision: control.lastSeenRevision };
      }
      if (control && held.get(session) === control) {
        const screen = result.snapshot ?? result.event?.info ?? result;
        if (op === 'close' || result.reason === 'handoff' || result.stopped === 'handoff' ||
            screen.control && (screen.control.generation !== control.generation || screen.control.owner !== 'agent' ||
              screen.control.principalId !== identity.principalId || screen.status !== 'running')) held.delete(session);
        // The input receipt itself reports the pre-write revision.
        const revision = result.snapshot?.revision ?? result.event?.snapshot?.revision ??
          (op === 'read' || result.settled && result.cursorLine ? result.revision : undefined);
        if (revision !== undefined) control.lastSeenRevision = Math.max(control.lastSeenRevision, revision);
      }
      return result;
    } catch (error) {
      if (control && held.get(session) === control && ['LEASE_REVOKED', 'HUMAN_CONTROL', 'SESSION_LOST', 'SESSION_EXITED']
        .includes(error.code)) held.delete(session);
      if (op === 'create' || op === 'input') error.operationId = params.operationId;
      throw error;
    }
  }

  async function close() {
    try {
      for (const session of held.keys()) await call({ op: 'release', session }).catch(() => {});
    } finally {
      held.clear();
      pool.close();
    }
  }
  return { call, close };
}

export function failure(error) {
  const known = error.name === 'BridgeError';
  return { error: { code: known ? error.code : 'CLIENT_ERROR', message: known ? error.message :
    'Unable to complete the VTB request. Check the adapter, runtime and delegated selector.',
  ...(error.operationId && { operationId: error.operationId }) } };
}

function send(value, out = process.stdout) {
  const json = JSON.stringify(value);
  if (process.platform !== 'win32' || !out.isTTY) return out.write(json + '\n');
  // A long ConPTY write can repaint and duplicate cells at wrap boundaries.
  // Limit each write to one row, escaping characters of ambiguous cell width.
  const data = json.replace(/[^\x20-\x7e\u3001\u3002\u4e00-\u9fff\uff01-\uff5e]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const width = Math.max(2, Math.min(72, (out.columns || 80) - 4));
  let row = '', cells = 0;
  for (const c of data) {
    const size = c > '~' ? 2 : 1;
    if (cells + size > width || (cells >= width * 0.65 && row.endsWith(','))) {
      out.write('+' + row + '|\n');
      row = '';
      cells = 0;
    }
    row += c;
    cells += size;
  }
  out.write('=' + row + '|\n');
}

async function main() {
  const { values } = parseArgs({ options: {
    client: { type: 'string' }, cli: { type: 'string' }, 'env-file': { type: 'string' },
    activity: { type: 'boolean' }, binding: { type: 'string' }, once: { type: 'boolean' }, read: { type: 'string' }, acquire: { type: 'string' },
  } });
  check(values.acquire === undefined || (!values.once && values.read === undefined && values.acquire),
    'INVALID_ARGUMENTS', 'Use --acquire UUID by itself for an interactive writer.');
  const file = values['env-file'];
  check(Boolean(file) !== Boolean(values.binding) && !Object.keys(process.env).some(key => /^VTB_/i.test(key)),
    'INVALID_SELECTOR', 'Select one --env-file or --binding without inherited VTB overrides.');
  const env = file ? parseEnv(readFileSync(file, 'utf8')) :
    { VTB_CREDENTIAL_FILE: values.binding, VTB_RUNTIME_DIR: dirname(values.binding) };
  check(Object.keys(env).every(key => settings.has(key)), 'INVALID_SELECTOR', 'Unexpected selector setting.');
  Object.assign(process.env, env);
  const thread = process.env.CODEX_THREAD_ID;
  const bridge = await openDirect({ client: values.client, cli: values.cli,
    conversationId: values.client === 'codex' && thread ? thread : randomUUID() });
  let pending;
  const cancel = () => pending?.abort();
  const stop = () => { cancel(); process.stdin.destroy(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.stdout.once('error', stop);
  try {
    if (values.acquire) {
      pending = new AbortController();
      process.stdin.once('end', cancel);
      process.stdin.once('close', cancel);
      const response = await bridge.call({ op: 'acquire', session: values.acquire, activity: values.activity },
        { identify: true, signal: pending.signal });
      if (pending.signal.aborted || process.stdin.destroyed) return;
      pending = undefined;
      send(response);
    } else {
      send(await bridge.call({ op: 'overview', session: values.read, activity: values.activity }));
      if (values.once || values.read || process.stdin.destroyed) return;
      process.stdin.once('end', cancel);
      process.stdin.once('close', cancel);
    }
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    const lines = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
    process.stdin.once('close', () => lines.close());
    for await (const line of lines) {
      if (!line.trim()) continue;
      let request;
      try { request = JSON.parse(line); }
      catch { send({ error: { code: 'INVALID_JSON', message: 'Send one JSON object per line.' } }); continue; }
      if (request?.op === 'quit' && Object.keys(request).length === 1) break;
      if (['wait', 'events', 'input'].includes(request?.op)) pending = new AbortController();
      try { send(await bridge.call(request, { signal: pending?.signal })); }
      catch (error) { send(failure(error)); }
      finally { pending = undefined; }
    }
  } finally {
    if (process.stdin.isRaw) process.stdin.setRawMode(false);
    process.stdin.destroy();
    await bridge.close();
  }
  send({ quit: true });
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(here)) {
  main().catch(error => {
    send(failure(error), process.stderr);
    process.exitCode = 1;
  });
}
