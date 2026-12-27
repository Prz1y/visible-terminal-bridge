// Observe the real TUI child. Windows stdin stops reading on the next tick.
// Restoring the console mode before that point retains a buffer per switch.
const assert = require('node:assert/strict');
const input = process.stdin;
const setRawMode = input.setRawMode;
let pausing = false;
input.on('pause', () => {
  pausing = true;
  process.nextTick(() => { pausing = false; });
});
input.setRawMode = function (mode) {
  if (!mode) assert.equal(pausing, false, 'Console mode restored during an unfinished pause');
  return setRawMode.call(this, mode);
};
