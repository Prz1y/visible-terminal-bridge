// A DSH sidebar tab for an existing VTB terminal. The tool side can request
// visibility only. The authenticated, interactive host UI owns all viewer I/O.
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { Worker } from 'node:worker_threads';

const unavailable = reason => Object.assign(Error(reason + ' Use vtbtui on the assigned broker for manual viewing.'),
  { code: 'PANEL_UNAVAILABLE' });
const denied = () => ({ ok: false, error: { code: 'vtb/unavailable',
  message: 'This panel or operation is unavailable. Check the active chat and viewer.', details: {} } });
const ok = (value = null) => ({ ok: true, value });

// Long polls carry only the current roster or screen. Keep no transcript.
class Updates extends EventEmitter {
  revision = 0;
  notify() {
    this.revision++;
    this.emit('update');
  }
  async wait(after, signal, ms) {
    if (after !== this.revision) return;
    const timeout = AbortSignal.timeout(ms);
    try { await once(this, 'update', { signal: AbortSignal.any([timeout, signal]) }); }
    catch (error) { if (!timeout.aborted || signal.aborted) throw error; }
  }
}

function policyOf(agent) {
  if (agent.session?.header?.origin === 'subagent' || agent.ctx.get('workingDirectory').host(agent.session)) return;
  const policy = agent.ctx.get('sandboxPolicy').resolve({ session: agent.session });
  if (policy.mode === 'workspace-write') return JSON.stringify(policy);
}

function activeChat(chat) {
  try {
    return !chat.closed && chat.agents.get(chat.agent.id) === chat.agent && policyOf(chat.agent) === chat.policy;
  } catch { return false; }
}

function viewerEnvironment(runtime, binding, target) {
  const env = { VTB_RUNTIME_DIR: runtime, VTB_CREDENTIAL_FILE: binding, VTB_BROKER_INSTANCE_ID: target.brokerInstanceId,
    VTB_AUTO_TAKEOVER: target.autoTakeover ? '1' : '0' };
  const keys = ['SystemRoot', 'ComSpec', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'HOME',
    'LOCALAPPDATA', 'CODEX_PERMISSION_PROFILE'];
  // The viewer runs the same PowerShell ACL and pipe checks as the CLI.
  // Preserve Windows profile and module discovery paths without inheriting
  // credentials, host-specific connection settings or VTB_INHERIT_ENV.
  if (process.platform === 'win32') keys.push('SystemDrive', 'windir', 'PATHEXT', 'APPDATA',
    'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'OS', 'PROCESSOR_ARCHITECTURE',
    'NUMBER_OF_PROCESSORS', 'ProgramData', 'ALLUSERSPROFILE', 'ProgramFiles', 'ProgramFiles(x86)',
    'ProgramW6432', 'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432',
    'PSModulePath', 'PSModuleAnalysisCachePath', 'POWERSHELL_TELEMETRY_OPTOUT');
  for (const key of keys) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

function createPanel(chat, target, runtime, binding) {
  const panelId = randomUUID();
  const screen = new Updates();
  let settle, worker, stopped, timer;
  const attached = new Promise(resolve => { settle = resolve; });
  const panel = {
    panelId, target, screen, attached, sequence: 0, rendered: false, reveal: 0,
    send(data) { worker.postMessage(data); },
    start(peer) {
      if (worker) return;
      panel.peer = peer;
      worker = new Worker(new URL('./viewer-worker.mjs', import.meta.url), {
        workerData: { target: { ...target, cols: 100, rows: 31 } },
        env: viewerEnvironment(runtime, binding, target), execArgv: [],
      });
      stopped = new Promise(resolve => worker.once('exit', () => {
        resolve();
        close();
      }));
      worker.on('error', close);
      worker.on('message', message => {
        if (panel.closed) return;
        if (message.type === 'frame') {
          const { type, ...frame } = message;
          panel.frame = frame;
          screen.notify();
        } else if (message.type === 'attached' && panel.rendered && message.readOnly === target.readOnly) {
          panel.viewId = message.viewId;
          panel.refresh();
          settle(message.viewId);
        } else if (message.type === 'input-accepted' || message.type === 'input-rejected') {
          if (panel.writing && message.sequence === panel.sequence) {
            panel.writing(message.type === 'input-accepted');
            panel.writing = undefined;
          }
        } else close();
      });
      peer.signal.addEventListener('abort', close, { once: true });
    },
    refresh() {
      if (!panel.viewId) return;
      clearTimeout(timer);
      timer = setTimeout(close, 45000);
    },
    close,
  };
  function close() {
    if (panel.closed) return stopped;
    panel.closed = true;
    clearTimeout(timer);
    panel.peer?.signal.removeEventListener('abort', close);
    panel.frame = undefined;
    chat.panels.delete(panelId);
    screen.notify();
    chat.notify();
    settle();
    panel.writing?.(false);
    worker?.postMessage({ type: 'close' });
    return stopped;
  }
  timer = setTimeout(close, 20000);
  chat.panels.set(panelId, panel);
  chat.notify();
  return panel;
}

async function route(chat, method, params, signal, peer, open) {
  const { panelId, after } = params;
  const active = () => !signal.aborted && activeChat(chat);
  if (!active()) return denied();
  if (method === 'watch') {
    chat.watches.set(peer, performance.now());
    await chat.wait(after, signal, 20000);
    if (!active()) return denied();
    const panels = [];
    for (const panel of chat.panels.values()) {
      if (panel.peer && panel.peer !== peer || panel.requestedBy && panel.requestedBy !== peer) continue;
      // A hidden panel has no mounted screen. Retain it while its authenticated
      // chat is still watching, without polling or delivering hidden frames.
      panel.refresh();
      panels.push({ panelId: panel.panelId, session: panel.target.session, readOnly: panel.target.readOnly, reveal: panel.reveal });
    }
    return ok({ revision: chat.revision, panels });
  }
  if (method === 'open') {
    // A guide action can reveal one authorized terminal in the watched chat.
    // Never accept arbitrary dispatch options or redirect another viewer.
    const { session } = params;
    const readOnly = params.readOnly === true;
    if (typeof session !== 'string' || Object.keys(params).length !== (readOnly ? 3 : 2) || chat.manual ||
        !(performance.now() - chat.watches.get(peer) < 45000)) return denied();
    const request = { agent: chat.agent, peer, session, readOnly, signal };
    chat.manual = request;
    try {
      const view = await open(chat.agent, session, signal, request);
      const panel = view && chat.panels.get(view.terminalId);
      if (!active() || !panel || panel.peer !== peer || panel.viewId !== view.viewId ||
          panel.target.session !== session || panel.target.readOnly !== readOnly) return denied();
      request.accepted = true;
      return ok({ panelId: panel.panelId, session, readOnly, reused: view.reused });
    } finally {
      chat.manual = undefined;
      if (!request.accepted && request.created) await request.created.close();
    }
  }
  const panel = chat.panels.get(panelId);
  if (!panel || (panel.peer && panel.peer !== peer) || (panel.requestedBy && panel.requestedBy !== peer)) return denied();
  if (method === 'close') {
    await panel.close();
    return ok();
  }
  if (method === 'frame') {
    panel.start(peer);
    panel.refresh();
    const { screen, target } = panel;
    await screen.wait(panel.frame ? after : 0, signal, 12000);
    if (panel.closed || !active()) return denied();
    if (screen.revision === after || !panel.frame) return ok({ revision: screen.revision });
    panel.delivered = screen.revision;
    return ok({ ...panel.frame, revision: screen.revision, nextSequence: panel.sequence + 1,
      session: target.session, readOnly: target.readOnly });
  }
  if (panel.peer !== peer || !panel.delivered) return denied();
  if (method === 'ready') {
    if (!Number.isSafeInteger(params.revision) || params.revision < 1 || params.revision > panel.delivered) return denied();
    if (!panel.rendered) {
      panel.rendered = true;
      panel.send({ type: 'ready' });
    }
    const attached = await panel.attached;
    if (!activeChat(chat)) await panel.close();
    return attached && !signal.aborted && !panel.closed ? ok() : denied();
  }
  if (!panel.viewId) return denied();
  if (method === 'history' && panel.target.readOnly) {
    if (!['previous', 'next', 'live'].includes(params.direction)) return denied();
    panel.send({ type: 'history', direction: params.direction });
    return ok();
  }
  if (panel.target.readOnly) return denied();
  if (method === 'resize') {
    const { cols, rows } = params;
    if (!Number.isInteger(cols) || cols < 20 || cols > 240 || !Number.isInteger(rows) || rows < 6 || rows > 100) return denied();
    panel.send({ type: 'resize', cols, rows });
    return ok();
  }
  if (method !== 'input' || panel.writing) return denied();
  const { text, sequence, generation } = params;
  if (typeof text !== 'string' || !text || Buffer.byteLength(text) > 65536 || sequence !== panel.sequence + 1 ||
      !Number.isSafeInteger(generation) || generation < 0) return denied();
  // The viewer owns the live generation and can distinguish its own automatic
  // takeover from a privacy switch or a handoff to another writer.
  panel.sequence = sequence;
  const delivered = new Promise(resolve => { panel.writing = resolve; });
  panel.send({ type: 'input', text, sequence, generation });
  return await delivered ? ok({ nextSequence: sequence + 1 }) : denied();
}

export function installPanels(ctx, open) {
  const chats = new Map();
  let host;
  function chatFor(agent) {
    if (!host || host.agents.get(agent.id) !== agent) return;
    if (chats.has(agent) && !activeChat(chats.get(agent))) dispose(agent);
    const policy = policyOf(agent);
    if (!policy) return;
    if (!chats.has(agent)) chats.set(agent, Object.assign(new Updates(), {
      agent, agents: host.agents, policy, panels: new Map(), watches: new WeakMap(),
    }));
    return chats.get(agent);
  }
  function dispose(agent) {
    const chat = chats.get(agent);
    if (!chat) return;
    chats.delete(agent);
    chat.closed = true;
    chat.notify();
    return Promise.all([...chat.panels.values()].map(p => p.close()));
  }
  ctx.inject?.(['connection', 'webServer', 'agents'], scope => {
    if (!['127.0.0.1', '::1', 'localhost'].includes(scope.webServer.host)) return;
    host = scope;
    scope.on('agent/disposed', ({ agent }) => dispose(agent));
    scope.effect(() => () => {
      host = undefined;
      return Promise.all([...chats.keys()].map(dispose));
    });
    // The host registers this channel behind DSH's normal authenticated
    // transport. No listener, browser credential, or RPC proxy of our own.
    scope.connection.rpc.handle('/vtb', async (method, params, signal, peer) => {
      if (peer?.principal?.kind !== 'owner' || peer.interactions !== 'answer' || peer.signal.aborted ||
          typeof params?.agentId !== 'string') return denied();
      try {
        const agent = scope.agents.get(params.agentId);
        const chat = agent && chatFor(agent);
        if (chat) return await route(chat, method, params, AbortSignal.any([signal, peer.signal]), peer, open);
      } catch { /* Keep errors and input contents off the wire. */ }
      return denied();
    });
  });

  return async function show(agent, target, runtime, binding, signal, reveal = false, request, keepMode = false) {
    signal.throwIfAborted();
    const chat = chatFor(agent);
    if (!chat || !activeChat(chat)) throw unavailable('No active local DSH panel provider.');
    const existing = [...chat.panels.values()].find(p => p.target.session === target.session);
    // Carry the exact request through any delayed tool approval and broker
    // discovery. A new workspace has a new chat record even for the same Agent.
    if (request && (chat.manual !== request || request.agent !== agent || request.session !== target.session ||
        request.readOnly !== target.readOnly ||
        request.signal.aborted || !(performance.now() - chat.watches.get(request.peer) < 45000) ||
        (existing?.peer && existing.peer !== request.peer))) {
      throw unavailable('The original viewer request is no longer active.');
    }
    if (existing && keepMode && !request) target = { ...target, readOnly: existing.target.readOnly };
    if (existing && (existing.target.principalId !== target.principalId ||
        existing.target.brokerInstanceId !== target.brokerInstanceId || existing.target.readOnly !== target.readOnly)) {
      throw unavailable('The open panel belongs to another assignment or mode.');
    }
    const panel = existing ?? createPanel(chat, target, runtime, binding);
    if (request && !existing) {
      panel.requestedBy = request.peer;
      request.created = panel;
    }
    if (existing && reveal) {
      panel.reveal++;
      chat.notify();
    }
    const cancel = () => { if (!existing && !panel.viewId) panel.close(); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const viewId = await panel.attached;
      if (!activeChat(chat) || (!existing && signal.aborted)) await panel.close();
      signal.throwIfAborted();
      if (!viewId || panel.closed) throw unavailable('No DSH client confirmed a rendered VTB frame.');
      return { kind: 'dsh-panel', state: 'attached', sessionId: target.session, brokerInstanceId: target.brokerInstanceId,
        terminalId: panel.panelId, viewId, readOnly: target.readOnly, reused: Boolean(existing) };
    } finally { signal.removeEventListener('abort', cancel); }
  };
}
