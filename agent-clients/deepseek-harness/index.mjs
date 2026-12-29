import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { checkEnvironment, cli, clientEnvironment, direct, selectedClient } from './client.mjs';
import { panelCalls } from './panel.mjs';
import { installPanels } from './native-panel.mjs';

export const name = 'visible-terminal-bridge';
export const inject = ['tools'];

const { directSchemas, failure } = await import(direct);
const schemas = await directSchemas(cli);
// Native panels belong to this DSH chat. Windows Terminal tab options and
// broker launch requests are intentionally absent from the plugin's surface.
schemas.attach = schemas.attach.pick({ session: true, readOnly: true });
schemas.acquire = schemas.acquire.extend({ attach: schemas.create.shape.attach });
schemas.create = schemas.create.omit({ attachOptions: true });
const reads = new Set(['overview', 'list', 'read', 'events', 'wait', 'status', 'output', 'logs', 'replay', 'secret-status']);
const descriptions = {
  overview: 'Verify VTB identity and active sessions or one session snapshot. Set activity:true for observed progress and output gaps.',
  list: 'List accessible VTB sessions. Creation labels are historical hints.',
  create: 'Create one VTB terminal. An enabled DSH panel opens by default. Use attach:false for headless work. Check attachError.',
  acquire: 'Take available control. Inspect the fresh snapshot and any untrusted handoff note. Use attach:false for headless work.',
  read: 'Read a screen. Set since to the last revision for changes.',
  input: 'Send one line, text or keys using the inspected expectRevision. Use observe or capture to get the result.',
  wait: 'Wait for fresh text after a revision. Echo alone cannot confirm completion.',
  events: 'Get a structured base, then wait with since and generation for a screen or control change. Check ownership.',
  renew: 'Extend the current input lease for this chat.',
  release: 'Release input. Optionally leave one nonsecret handoff summary, phase, next step, caution and artifact path for the next writer. No secrets.',
  status: 'Check a prior input operationId before considering another action. Never replay uncertain input.',
  attach: 'Show the exact VTB session in this DSH sidebar. Reuse a matching panel. Use readOnly to observe.',
  focus: 'Request focus for an attached Windows Terminal view.',
  'close-view': 'Detach one authorized view without terminating its session.',
  output: 'Use tail for a bounded UTF-8 suffix or after/limit for paging. Check gap and next. Requires history.',
  logs: 'Read one authorized audit metadata page.',
  replay: 'Read one authorized recording page for offline review.',
  'secret-status': 'Check an authorized one-use reference. Never send a secret value.',
  close: 'Close only with user authorization, current control, exact UUID and confirm=true. Check pending and status.',
  forget: 'Discard an exited or lost session only after saving evidence and obtaining authorization.',
};

// DSH supports a subset of JSON Schema. Keep the full VTB validators at dispatch.
function parameters(schema) {
  if (schema.anyOf) {
    // Output limit permits 0 or an integer >= 4. Range bounds are not part of the DSH vocabulary.
    if (schema.anyOf.every(item => ['integer', 'number'].includes(item.type))) return { type: 'integer' };
    return { oneOf: schema.anyOf.map(parameters) };
  }
  const result = {};
  for (const key of ['type', 'description', 'required', 'enum', 'const']) {
    if (Object.hasOwn(schema, key)) result[key] = schema[key];
  }
  if (schema.format === 'uuid') result.description ??= 'UUID';
  if (schema.properties) {
    result.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, parameters(v)]));
  }
  if (schema.items) result.items = parameters(schema.items);
  if (schema.additionalProperties === false) result.additionalProperties = false;
  return result;
}

// ipc.js binds selectors on import. Each DSH Agent owns one lazy worker with a
// private environment, conversation and leases. No settings leak into the host.
function connect(agent, native, onExit) {
  checkEnvironment();
  const { binding, viewerBinding } = selectedClient();
  const env = { ...process.env, ...clientEnvironment(binding) };
  // Windows workers are case-sensitive even when the launcher inherited SYSTEMROOT.
  if (process.platform === 'win32' && process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
    env,
    execArgv: [],
  });
  const pending = new Map();
  let next = 0, ready = false, closing = false;
  const disconnected = () => Error('VTB worker disconnected. Inspect the session before retrying. Never replay input.');
  function asError({ code, message, operationId }) {
    return Object.assign(Error([code, message, operationId].filter(Boolean).join(' ')), { code, operationId });
  }
  function rejectAll(error) {
    for (const call of pending.values()) call.reject(error);
    pending.clear();
  }
  worker.on('error', error => {
    closing = true;
    rejectAll(asError(failure(error).error));
  });
  worker.on('message', message => {
    if (message.ready && !ready && !closing) {
      ready = true;
      for (const [id, { request }] of pending) worker.postMessage({ id, request });
      return;
    }
    const call = pending.get(message.id);
    if (!call) return;
    if (message.error) call.reject(asError(message.error));
    else call.resolve(message.result);
  });
  const stopped = new Promise(resolve => worker.once('exit', () => {
    closing = true;
    rejectAll(disconnected());
    onExit();
    resolve();
  }));
  const client = {
    async call(request, signal) {
      signal?.throwIfAborted();
      if (closing) throw disconnected();
      const id = ++next;
      // Keep calls here until startup completes. An aborted queued write must
      // never race its cancellation message in the worker.
      const cancel = () => {
        if (ready) return worker.postMessage({ id, cancel: true });
        pending.get(id)?.reject(signal.reason);
        pending.delete(id);
      };
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        return await new Promise((resolve, reject) => {
          pending.set(id, { request, resolve, reject });
          if (ready) worker.postMessage({ id, request });
        });
      } finally {
        pending.delete(id);
        signal?.removeEventListener('abort', cancel);
      }
    },
    close() {
      if (closing) return stopped;
      closing = true;
      if (ready) worker.postMessage({ close: true });
      else {
        // No request has reached this worker yet, so it cannot hold a lease.
        rejectAll(disconnected());
        void worker.terminate();
      }
      return stopped;
    },
  };
  return { close: client.close, call: panelCalls(agent, env.VTB_RUNTIME_DIR, viewerBinding, client.call, native) };
}

export function apply(ctx) {
  const clients = new Map();
  let attachTool;
  const fromGuide = new Map();
  const native = installPanels(ctx, async (agent, session, signal, request) => {
    const tools = agent.ctx.get('tools');
    if (!schemas.attach.shape.session.safeParse(session).success ||
        !attachTool || tools.get('vtb_attach', agent) !== attachTool) return;
    // Use normal DSH dispatch, including restrictions, approval and guards.
    // Only the session UUID and a request for stricter read-only mode
    // can come from the guide. Dispatch still runs the ordinary tool.
    const id = randomUUID();
    fromGuide.set(id, { agent, session, request });
    try {
      const args = request.readOnly ? { session, readOnly: true } : { session };
      const { results } = await tools.execute({ agent, signal,
        calls: [{ id, name: 'vtb_attach', arguments: JSON.stringify(args) }] });
      const result = results[0].result;
      if (!result.isError) return result.value;
    } finally { fromGuide.delete(id); }
  });
  const retired = new WeakSet();
  let disposed = false;
  ctx.on('agent/disposed', ({ agent }) => {
    retired.add(agent);
    return clients.get(agent)?.close();
  });
  ctx.effect(() => () => {
    disposed = true;
    return Promise.all([...clients.values()].map(client => client.close()));
  });
  for (const [op, description] of Object.entries(descriptions)) {
    const schema = schemas[op];
    const tool = {
      name: 'vtb_' + op.replaceAll('-', '_'),
      description,
      parameters: parameters(schema.toJSONSchema()),
      isConcurrencySafe: () => reads.has(op),
      timeoutMs: 330000,
      output: {
        schema: {},
        render: (_, result) => [{ type: 'text', text: JSON.stringify(result) }],
      },
      async execute(args, { agent, signal, callId }) {
        signal?.throwIfAborted();
        if (disposed || !agent || retired.has(agent)) throw Error('VTB requires an active DSH Agent.');
        const parsed = schema.safeParse(args);
        if (!parsed.success) throw Error('Invalid VTB ' + op + ' arguments. Check the tool schema.');
        const guide = fromGuide.get(callId);
        if (guide && (op !== 'attach' || guide.agent !== agent || guide.session !== parsed.data.session ||
            guide.request.readOnly !== (parsed.data.readOnly ?? false))) {
          throw Error('The requested VTB viewer assignment changed.');
        }
        if (!clients.has(agent)) clients.set(agent, connect(agent, native, () => clients.delete(agent)));
        return clients.get(agent).call({ ...parsed.data, op }, signal, guide?.request);
      },
    };
    if (op === 'attach') attachTool = tool;
    ctx.tools.register(tool);
  }
}
