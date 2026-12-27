// Run in the isolated capture test runtime. Simulate the helper's publication
// boundary without ever writing into a real user's shell or interrupting it.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { captureCommand } from '../src/capture.js';
import { runtimeDirectory } from '../src/ipc.js';

assert.equal(runtimeDirectory, process.env.VTB_RUNTIME_DIR);
assert.match(path.basename(runtimeDirectory), /^vtb-wire-/);
for (const kind of ['mismatched', 'malformed', 'late']) {
  const session = randomUUID(), operationId = randomUUID();
  const directory = path.join(runtimeDirectory, 'command-' + session + '-' + operationId);
  const guard = { snapshot: { program: 'powershell.exe' } };
  const client = {
    hello: { access: { permissions: ['history'] } },
    async request(method, { line }) {
      assert.equal(method, 'input');
      const marker = line.match(/'([0-9a-f]{20})'/)[1];
      await writeFile(path.join(directory, 'stdout'), 'unverified');
      await writeFile(path.join(directory, 'stderr'), '');
      guard.paint = { at: performance.now(), revision: 2, cursorLine: 'PS> ' };
      if (kind === 'late') await delay(300);
      const status = { marker: kind === 'mismatched' ? 'other' : marker, exitCode: 0, succeeded: true, complete: true };
      await writeFile(path.join(directory, 'status.json'), kind === 'malformed' ? '{' : JSON.stringify(status));
      return { revision: 1, submitted: true };
    },
  };
  const result = await captureCommand(client, { session, operationId, line: 'Get-Date' },
    { capture: 'powershell', timeoutMs: kind === 'late' ? 200 : 2000, guard });
  assert.equal(result.submitted, true);
  assert.equal(result.state, 'unknown');
  assert.equal(result.reason, kind === 'late' ? 'timeout' : 'INVALID_RECEIPT');
  assert.equal(result.settled, false);
  assert.equal(result.cursorLine, undefined);
  assert.equal(result.logsComplete, false);
  if (kind !== 'late') assert.equal(result.stdout, undefined);
}
