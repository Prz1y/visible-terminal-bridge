// Antigravity uses Ctrl+] for Go Forward by default. The user can opt into one
// additional prefix. Only complete key events may trigger it, never pastes.
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function viewerKeys(tty, client, viewerInput, vtScript) {
  const input = new EventEmitter();
  const send = chunk => input.emit('data', chunk);
  // Let the stock viewer handle all original bytes and timing. Observe the
  // same frames to avoid substituting the chord within a bracketed paste.
  const shortcut = '\x1b[24;6~';
  let recognized = false, pending = '', timer;
  const ignore = () => {};
  const parser = viewerInput({
    keys: key => { recognized = key === shortcut; },
    paste: ignore, mouse: ignore, warning: ignore,
  });
  const forward = text => {
    if (text) {
      parser.write(text);
      send(text);
    }
  };
  const flush = () => {
    clearImmediate(timer);
    const text = pending;
    pending = '';
    forward(text);
  };
  const write = chunk => {
    clearImmediate(timer);
    const text = pending + chunk;
    pending = '';
    let from = 0, at;
    while ((at = text.indexOf(shortcut, from)) !== -1) {
      forward(text.slice(from, at));
      recognized = false;
      parser.write(shortcut);
      send(recognized ? '\x1d' : shortcut);
      from = at + shortcut.length;
    }
    const esc = text.lastIndexOf('\x1b');
    if (esc >= from && shortcut.startsWith(text.slice(esc))) {
      pending = text.slice(esc);
      // A lone Escape already has a timeout in the actual viewer.
      if (pending.length === 1) timer = setImmediate(flush);
      forward(text.slice(from, esc));
    } else forward(text.slice(from));
  };
  const invalidate = () => { flush(); parser.invalidate(); };
  let generation;
  const control = event => {
    if (event.event === 'control' && generation !== event.control.generation) {
      generation = event.control.generation;
      invalidate();
    } else if (['lost', 'exit', 'detach'].includes(event.event)) invalidate();
  };
  const end = () => input.emit('end');
  const close = () => input.emit('close');
  Object.assign(input, {
    isTTY: tty.isTTY, isRaw: tty.isRaw,
    setRawMode(value) {
      tty.setRawMode(value);
      // The stock viewer checks process.stdin identity. With a custom input,
      // older Node builds need the same VT input setup for mouse and paste.
      if (value && process.platform === 'win32' && tty.rawMode !== 'raw') {
        const command = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
        const ok = spawnSync(command, ['-NoProfile', '-NonInteractive', '-File', fileURLToPath(vtScript)],
          { stdio: ['inherit', 'ignore', 'ignore'], windowsHide: true, timeout: 5000 });
        if (ok.status !== 0) throw Object.assign(new Error('VT input unavailable.'), { code: 'VT_INPUT_REQUIRED' });
      }
    },
    setEncoding: value => tty.setEncoding(value),
    resume() {
      client.prependListener('event', control);
      tty.once('end', end);
      tty.once('close', close);
      tty.on('data', write);
      tty.resume();
    },
    pause() {
      tty.pause();
      tty.off('data', write);
      tty.off('end', end);
      tty.off('close', close);
      client.off('event', control);
      clearImmediate(timer);
      parser.dispose();
    },
    invalidate,
  });
  return input;
}
