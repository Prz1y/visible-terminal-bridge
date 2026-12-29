// Run from bridge/ after npm ci. Only the isolated broker and two local fixtures are used.
//   node scripts/benchmark-adapters.js --rounds 3 --fast-acquire
//   node scripts/benchmark-adapters.js --rounds 1 --fast-acquire --tokens
// Omit --fast-acquire on older checkouts. Optional --tokens requires Python with
// tiktoken and a cached o200k_base. Counts describe compact JSON before framing.
//
// Cold rows use a new adapter and a ready broker. Warm rows reuse MCP and direct
// processes. CLI always starts afresh. Calls count commands, tools or direct
// exchanges, including direct's startup reply. Elapsed time includes decoding,
// payload measurement and any MCP initialization. Initializations are counted separately. Starts count adapter processes only. WarmAcquire is the
// first part of guardedWrite. Cold acquisitions exclude their cleanup release.
// No model, host orchestration, network time or GUI rendering is measured.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { cliPath, cwd, exec, isolated } from '../test/wire.js';

const { values } = parseArgs({ options: {
  rounds: { type: 'string', default: '3' }, tokens: { type: 'boolean' }, 'fast-acquire': { type: 'boolean' },
} });
const rounds = Number(values.rounds);
assert.ok(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 50, 'Expected 1 to 50 rounds');

const direct = join(cwd, '..', 'agent-clients', 'direct.mjs');
const counter = [
  "process.stdin.setRawMode(true); process.stdin.setEncoding('utf8');",
  "let n = 0; const ack = () => process.stdout.write('\\r\\x1b[2KACK_' + String(n).padStart(4,'0'));",
  "process.stdin.on('data', s => { for (const c of s) if (c === 'x') { n++; ack(); } }); ack();",
].join('\n');
const marker = n => 'ACK_' + String(n).padStart(4, '0');
const wide = [
  "process.stdin.setRawMode(true); process.stdin.on('data', () => {});",
  "const rows = Array.from({length:29}, (_,i) => 'disk ' + i + '  中文 😃  read=' + (4000 + i) + ' MiB/s errors=0  ');",
  "process.stdout.write('\\x1b[2J\\x1b[H' + rows.join('\\r\\n') + '\\r\\nDONE_29');",
].join('\n');
const routes = ['cli', 'mcp', 'direct'];
const samples = [], tokenInputs = [];
let sequence = 0;
const roundMs = n => Number(n.toFixed(3));

async function compare({ info, env, cli }) {
  async function terminal(name, script, text) {
    const result = await cli('new', '--name', name, '--no-attach', '--program', process.execPath, '--', '-e', script);
    assert.ok((await cli('wait', result.id, '--text', text, '--timeout', '8000')).matched, 'Fixture startup');
    return result;
  }
  const { id: session, pid } = await terminal('counter', counter, marker(0));
  const { id: screen } = await terminal('screen', wide, 'DONE_29');
  const grant = await cli('grant', '--managed', '--name', 'codex', '--role', 'agent', '--require-conversation',
    '--session', session, '--session', screen, '--allow', 'read', '--allow', 'lease', '--allow', 'input');
  const delegated = { ...env, VTB_CREDENTIAL_FILE: grant.bindingFile };
  const conversationId = randomUUID();
  const clean = { ...env, CODEX_THREAD_ID: conversationId };
  delete clean.VTB_RUNTIME_DIR;
  const thread = ['--conversation-id', conversationId];
  const operations = new Set();
  let reference;

  function identity(live) {
    assert.ok(live.protocol === 3 && live.version === info.version && live.health.status === 'ready' &&
      live.runtimeId === info.runtimeId && live.brokerInstanceId === info.brokerInstanceId &&
      live.access.principalId === grant.principalId && live.access.requireConversation, 'Identity mismatch');
  }

  // Each pass owns its processes. Start timers before spawn and stop on parsed replies.
  async function pass(round, route, mode) {
    let mcp, child, closed, replies, measured, payloads;
    const viaDirect = route === 'direct';
    function begin(operation) {
      payloads = [];
      measured = { round, route, operation, calls: 0, starts: 0, initialize: 0, bytes: 0, start: performance.now() };
    }
    function record(operation = measured.operation) {
      const { start, ...entry } = measured;
      const sample = { ...entry, operation, ms: roundMs(performance.now() - start) };
      samples.push(sample);
      // Only synthetic screens and the direct entry's lease-free acquisition replies.
      if (values.tokens && (operation.endsWith('Read') || (viaDirect && operation.startsWith('coldAcquire')))) {
        assert.ok(payloads.every(p => !/"(?:lease|token|conversationId)"\s*:/.test(p)));
        tokenInputs.push({ sample, payloads: payloads.slice() });
      }
    }

    async function call(op, args, command, stdin) {
      measured.calls++;
      let value;
      if (route === 'cli') {
        measured.starts++;
        const proc = exec(process.execPath, [cliPath, '--compact', ...command],
          { cwd, env: delegated, windowsHide: true, timeout: 30000 });
        proc.child.stdin.end(stdin ? stdin + '\n' : '');
        value = JSON.parse((await proc).stdout);
      } else if (route === 'mcp') {
        if (!mcp) {
          measured.starts++;
          mcp = new Client({ name: 'vtb-benchmark', version: '1' });
          await mcp.connect(new StdioClientTransport({ command: process.execPath, cwd, env: delegated,
            args: [cliPath, 'mcp', '--allow-write', '--compact', '--agent', 'codex'], stderr: 'ignore' }));
          measured.initialize++;
        }
        const response = await mcp.callTool({ name: 'terminal_' + op, arguments: args });
        assert.ok(!response.isError, 'MCP failed: ' + op);
        value = JSON.parse(response.content[0].text);
      } else {
        if (!child) {
          measured.starts++;
          const flags = mode === 'fast' ? ['--acquire', session] : [];
          child = spawn(process.execPath, [direct, '--client', 'codex', '--binding', grant.bindingFile, ...flags],
            { cwd, env: clean, windowsHide: true, timeout: 60000, stdio: ['pipe', 'pipe', 'ignore'] });
          closed = once(child, 'close');
          replies = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
        } else child.stdin.write(JSON.stringify({ op, ...args }) + '\n');
        const line = await replies.next();
        assert.ok(!line.done && !/"(?:lease|token|conversationId)"\s*:/.test(line.value), 'Missing or unsafe direct reply');
        value = JSON.parse(line.value);
        assert.ok(!value.error, 'Direct failed: ' + op + ' ' + value.error?.code);
      }
      const json = JSON.stringify(value);
      measured.bytes += Buffer.byteLength(json);
      if (values.tokens) payloads.push(json);
      return value;
    }

    async function inventory() {
      const live = viaDirect ? await call('overview') : await call('info', {}, ['info']);
      identity(live);
      const items = viaDirect ? live.sessions : await call('list',
        { status: 'active', creationContext: true }, ['list', '--status', 'active', '--creation-context']);
      assert.ok(items.length === 2 && [session, screen].every(id =>
        items.some(s => s.id === id && s.status === 'running' && s.control.owner === 'available')), 'Inventory mismatch');
    }

    async function acquire() {
      return call('acquire', viaDirect ? { session } : { session, conversationId, includeSnapshot: true },
        ['acquire', session, ...thread, '--agent', 'codex', '--include-snapshot']);
    }

    async function withControl(write) {
      const held = await acquire();
      const { snapshot, lease, control } = held;
      try {
        record();
        if (mode === 'fast') {
          identity(held);
          assert.ok(!Object.hasOwn(held, 'sessions'), 'Fast acquisition returned an inventory');
        }
        assert.ok(snapshot.id === session && snapshot.pid === pid && snapshot.control.owner === 'agent' &&
          snapshot.control.generation === control.generation && snapshot.lines[0] === marker(sequence) &&
          Boolean(lease) !== viaDirect, 'Unsafe acquire');
        if (!write) return;
        const text = marker(++sequence), operationId = randomUUID();
        const args = { session, text: 'x', operationId, expectRevision: snapshot.revision, observe: { text, timeoutMs: 5000 } };
        const reply = await call('input', viaDirect ? args : { ...args, lease, generation: control.generation, conversationId },
          ['text', session, ...thread, '--lease-stdin', '--generation', String(control.generation), '--operation-id', operationId,
            '--expect', String(snapshot.revision), '--text', 'x', '--until', text, '--timeout', '5000'], lease);
        assert.ok(reply.operationId === operationId && !operations.has(operationId) && reply.submitted &&
          reply.reason === 'matched' && reply.snapshot.revision > snapshot.revision &&
          (reply.snapshot.changes?.some(c => c.text === text) || reply.snapshot.lines?.includes(text)), 'Write receipt mismatch');
        operations.add(operationId);
      } finally {
        const release = await call('release', viaDirect ? { session } : { session, conversationId, lease },
          ['release', session, ...thread, '--lease-stdin'], lease);
        assert.ok(release.owner === 'available' && release.generation > control.generation, 'Release failed');
        if (write) record('guardedWrite');
      }
    }

    try {
      if (mode !== 'reads') {
        begin(mode === 'fast' ? 'coldAcquireFast' : 'coldAcquire');
        if (mode !== 'fast') identity(viaDirect ? await call('overview') : await call('info', {}, ['info']));
        await withControl(false);
        return;
      }
      begin('coldInventory');
      await inventory();
      record();
      begin('warmInventory');
      await inventory();
      record();
      for (const delta of [false, true]) {
        const args = { session: screen, ...(delta && { since: reference.revision }) };
        begin(delta ? 'unchangedRead' : 'fullRead');
        const reply = await call(viaDirect ? 'read' : 'snapshot', viaDirect ? args : { ...args, conversationId },
          ['read', screen, ...thread, ...(delta ? ['--since', String(reference.revision)] : [])]);
        record();
        if (delta) {
          assert.ok(reply.id === screen && reply.status === 'running' && reply.control.owner === 'available');
          assert.deepEqual(reply.cursor, reference.cursor);
          assert.ok(reply.incremental && reply.changes.length === 0 && reply.revision === reference.revision, 'Invalid delta');
        } else {
          assert.ok(reply.lines.length === 30 && reply.lines[0].includes('中文 😃') && reply.lines.at(-1) === 'DONE_29', 'Fixture mismatch');
          reference ??= reply;
          assert.deepEqual(reply, reference);
        }
      }
      begin('warmAcquire');
      await withControl(true);
    } finally {
      if (mcp) await mcp.close();
      if (child) {
        child.stdin.end();
        const [code] = await closed;
        assert.equal(code, 0, 'Direct shutdown failed');
      }
    }
  }
  try {
    for (let i = 0; i < rounds; i++) {
      for (let j = 0; j < routes.length; j++) {
        const route = routes[(i + j) % routes.length];
        await pass(i + 1, route, 'reads');
        const modes = ['normal'];
        if (route === 'direct' && values['fast-acquire']) modes.push('fast');
        if (i % 2) modes.reverse();
        for (const mode of modes) await pass(i + 1, route, mode);
      }
    }
    assert.equal(operations.size, rounds * routes.length);
    const final = await cli('read', session);
    assert.ok(final.control.owner === 'available' && final.lines[0] === marker(sequence), 'Final PTY mismatch');
    return { version: info.version, protocol: info.protocol, acknowledgedWrites: operations.size, owner: final.control.owner };
  } finally {
    await cli('revoke', grant.principalId);
  }
}

function median(rows, key) {
  const v = rows.map(s => s[key]).sort((a, b) => a - b);
  return roundMs((v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2);
}

// No network fallback. Never pass leases or tool arguments to the tokenizer.
function tokenize() {
  const python = [
    'import json,sys,socket',
    'def offline(*a,**k): raise RuntimeError("Pre-cache o200k_base before using --tokens")',
    'socket.create_connection=offline',
    'socket.socket.connect=offline',
    'import tiktoken',
    'enc=tiktoken.get_encoding("o200k_base")',
    'print(json.dumps([sum(len(enc.encode_ordinary(s)) for s in payloads) for payloads in json.load(sys.stdin.buffer)]))',
  ].join('\n');
  const result = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-c', python],
    { input: JSON.stringify(tokenInputs.map(row => row.payloads)), windowsHide: true, timeout: 30000 }));
  tokenInputs.forEach(({ sample }, i) => { sample.tokens = result[i]; });
}

const started = new Date().toISOString();
let verification;
await isolated(async context => { verification = await compare(context); });
if (values.tokens) tokenize();
const medians = {};
for (const { operation, route } of samples) {
  const group = (medians[operation] ??= {});
  if (group[route]) continue;
  const rows = samples.filter(s => s.operation === operation && s.route === route);
  assert.equal(rows.length, rounds);
  assert.ok(rows.every(s => s.calls === rows[0].calls && s.starts === rows[0].starts));
  group[route] = Object.fromEntries(['ms', 'bytes', 'calls', 'starts', 'initialize', ...(rows[0].tokens ? ['tokens'] : [])]
    .map(key => [key, median(rows, key)]));
}
console.log(JSON.stringify({ started, ended: new Date().toISOString(), platform: process.platform, node: process.version,
  ...verification, rounds, ...(values.tokens && { encoding: 'o200k_base' }), medians, samples }, null, 2));
