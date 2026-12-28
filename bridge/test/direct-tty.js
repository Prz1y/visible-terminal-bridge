import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { spawn } from 'node-pty';
import { cwd, isolated } from './wire.js';

if (process.platform !== 'win32') process.exit(0);

await isolated(async ({ env, peer, hello }) => {
  const admin = await peer();
  await admin.call('hello', { ...hello, role: 'control' });
  // Force both horizontal wrapping and scrolling in an 80-column client.
  const line = '中文终端：' + 'a'.repeat(250) + ' '.repeat(62) + 'Δ 😀 |+';
  const program = 'for (let i=0;i<26;i++) console.log(i+":"+process.argv[1]+":"+i);' +
    'console.log("DIRECT_READY"); process.stdin.resume();';
  const { id: session } = await admin.call('create', {
    cwd, program: process.execPath, args: ['-e', program, line], cols: 420, rows: 32,
  });
  assert.ok((await admin.call('wait', { session, text: 'DIRECT_READY' })).matched);
  const grant = await admin.call('grant', { role: 'agent', displayName: 'codex', managed: true,
    requireConversation: true, permissions: ['read', 'lease'], sessions: [session], views: [] });
  const { VTB_RUNTIME_DIR, ...childEnv } = env;
  const entry = join(cwd, '..', 'agent-clients', 'direct.mjs');
  let child, exited = false, timer;
  try {
    child = spawn(process.execPath, [entry, '--client', 'codex', '--binding', grant.bindingFile],
      { cwd, env: childEnv, useConptyDll: true, cols: 80, rows: 24 });
    const output = new PassThrough();
    child.onData(data => output.write(data));
    const done = new Promise(resolve => child.onExit(({ exitCode }) => {
      exited = true;
      output.end();
      resolve(exitCode);
    }));
    timer = setTimeout(() => child.kill(), 30000);
    const rows = createInterface({ input: output, crlfDelay: Infinity })[Symbol.asyncIterator]();
    async function receive() {
      let json = '';
      for (;;) {
        const row = await rows.next();
        assert.ok(!row.done, 'Incomplete direct reply');
        const text = stripVTControlCharacters(row.value);
        if (!text) continue;
        const match = /^([+=])(.*)\| *$/.exec(text);
        assert.ok(match, 'Unexpected keyboard echo or damaged ConPTY row');
        json += match[2];
        if (match[1] === '=') return JSON.parse(json);
      }
    }
    assert.equal((await receive()).access.principalId, grant.principalId);
    child.write(JSON.stringify({ op: 'acquire', session }) + '\r');
    const held = await receive();
    assert.ok(!Object.hasOwn(held, 'lease'));
    assert.deepEqual(held.snapshot.lines, [
      ...Array.from({ length: 26 }, (_, i) => i + ':' + line + ':' + i), 'DIRECT_READY',
    ]);
    child.write('{"op":"quit"}\r');
    assert.deepEqual(await receive(), { quit: true });
    assert.equal(await done, 0);
    assert.equal((await admin.call('snapshot', { session })).control.owner, 'available');
  } finally {
    clearTimeout(timer);
    if (child && !exited) child.kill();
    await admin.call('revoke', { principalId: grant.principalId });
  }
});

console.log('PASS direct Windows PTY frames, Unicode and spaces, no keyboard echo and quit release');
// node-pty can retain a native Windows worker after its terminal has exited.
process.exit(0);
