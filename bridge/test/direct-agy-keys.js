import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { setImmediate as tick } from 'node:timers/promises';
import { viewerKeys } from '../../agent-clients/antigravity/keys.mjs';
import { viewerInput } from '../src/viewer-input.js';
import { cwd, exec } from './wire.js';

const viewer = join(cwd, '..', 'agent-clients', 'view.mjs');
for (const [name, prefix, ...options] of [
  ['codex', 'ctrl-shift-f12'], ['dsh', 'ctrl-shift-f12'],
  ['antigravity', 'ctrl-shift-f12', '--read-only'], ['antigravity', 'f12'],
]) {
  await assert.rejects(exec(process.execPath, [viewer, '--client', name, '--agy-prefix', prefix, ...options],
    { cwd, windowsHide: true }), error => error.code === 1 && error.stderr.includes('INVALID_AGY_PREFIX'));
}

// Exercise every split point between the terminal and the stock viewer parser.
const tty = new PassThrough(), client = new EventEmitter();
const input = viewerKeys(tty, client, viewerInput);
const seen = [];
const parser = viewerInput({
  keys: text => seen.push(['key', text]), paste: text => seen.push(['paste', text]),
  mouse: text => seen.push(['mouse', text]), warning: message => seen.push(['warning', message]),
});
const chord = '\x1b[24;6~', payload = '中文 ' + chord + 't\x1dg';
input.setEncoding('utf8');
input.on('data', parser.write);
client.on('event', parser.invalidate);
input.resume();
for (const [raw, type, expected = raw] of [
  [chord, 'key', '\x1d'], ['\x1d', 'key'], ['\x1b[24~', 'key'], ['\x1b[24;2~', 'key'],
  ['\x1b[24;5~', 'key'], ['\x1b[<64;8;4M', 'mouse'], ['\x1b[200~' + payload + '\x1b[201~', 'paste', payload],
]) {
  for (let cut = 0; cut <= raw.length; cut++) {
    tty.write(raw.slice(0, cut));
    tty.write(raw.slice(cut));
    assert.deepEqual(seen.splice(0), [[type, expected]]);
  }
}
// A partial CSI remains one key across reads. A lone Escape goes straight to the stock parser.
for (const [cut, expected] of [[2, '\x1d'], [1, chord]]) {
  tty.write(chord.slice(0, cut));
  await tick();
  tty.write(chord.slice(cut));
  assert.deepEqual(seen.splice(0), [['key', expected]]);
}
tty.write(chord.slice(0, 4));
client.emit('event', { event: 'control', control: { generation: 2 } });
tty.write(chord.slice(4));
assert.deepEqual(seen, []);
input.pause();
parser.dispose();
client.off('event', parser.invalidate);
assert.equal(client.listenerCount('event'), 0);
assert.equal(tty.listenerCount('data'), 0);
console.log('PASS Antigravity opt-in scope, fragmented keys, literal paste, mouse frames and handoff invalidation');
