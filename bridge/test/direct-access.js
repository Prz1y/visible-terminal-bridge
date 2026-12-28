import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliPath, cwd, exec, isolated } from './wire.js';

const direct = join(cwd, '..', 'agent-clients', 'direct.mjs');

await isolated(async ({ cli, env, file, info }) => {
  const clean = { ...env };
  delete clean.VTB_RUNTIME_DIR;
  const codex = await cli('grant', '--name', 'codex', '--role', 'agent');
  const sibling = await cli('grant', '--name', 'antigravity', '--role', 'agent');
  const credential = grant => file('client-' + grant.principalId + '.json');
  const selector = {
    VTB_RUNTIME_DIR: info.runtimeDirectory,
    VTB_CREDENTIAL_FILE: credential(codex),
    VTB_BROKER_INSTANCE_ID: info.brokerInstanceId,
    VTB_AUTO_TAKEOVER: '0',
  };

  async function check(changes = {}, denied, inherited = {}) {
    const settings = Object.entries({ ...selector, ...changes })
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => key + "='" + (process.platform === 'win32' ? value.replaceAll('\\', '/') : value) + "'");
    const path = join(tmpdir(), 'vtb-direct-' + randomUUID() + ' selector.env');
    await writeFile(path, settings.join('\r\n') + '\r\n', { flag: 'wx', mode: 0o600 });
    try {
      const args = [direct, '--client', 'codex', '--env-file', path, '--cli', cliPath, '--once'];
      const result = await exec(process.execPath, args,
        { cwd, env: { ...clean, ...inherited }, windowsHide: true, timeout: 20000 }).catch(error => error);
      assert.equal(result.code ?? 0, denied ? 1 : 0, denied);
      assert.ok(!/[a-f0-9]{64}|"(?:token|lease|conversationId)"\s*:/i.test(result.stdout + result.stderr));
      assert.equal(denied ? result.stdout : result.stderr, '');
      const reply = JSON.parse(denied ? result.stderr : result.stdout);
      if (denied) {
        assert.equal(reply.error.code, denied);
        assert.ok(typeof reply.error.message === 'string' && reply.error.message.length);
        return;
      }
      assert.equal(reply.protocol, 3);
      assert.equal(reply.health.status, 'ready');
      assert.equal(reply.autoTakeover, false);
      assert.equal(reply.brokerInstanceId, info.brokerInstanceId);
      assert.equal(reply.access.displayName, 'codex');
      assert.equal(reply.access.role, 'agent');
      assert.deepEqual(reply.sessions, []);
      return reply.access;
    } finally {
      await unlink(path);
    }
  }

  assert.equal((await check()).principalId, codex.principalId);
  // A missing credential must never select this runtime's local operator.
  await check({ VTB_CREDENTIAL_FILE: undefined }, 'INVALID_SELECTOR');
  await check({ VTB_CREDENTIAL_FILE: file('operator.json') }, 'INVALID_SELECTOR');
  await check({ VTB_BROKER_INSTANCE_ID: undefined }, 'INVALID_SELECTOR');
  await check({}, 'INVALID_SELECTOR', { VTB_RUNTIME_DIR: info.runtimeDirectory });
  await check({}, 'RESTRICTED_PROFILE', { CODEX_PERMISSION_PROFILE: ':workspace' });
  await check({ VTB_CREDENTIAL_FILE: credential(sibling) }, 'FORBIDDEN');
  await check({ VTB_BROKER_INSTANCE_ID: randomUUID() }, 'STALE_INSTANCE');
  await cli('revoke', codex.principalId);
  await check({}, 'AUTHENTICATION_FAILED');

  const managed = await cli('grant', '--managed', '--name', 'codex', '--role', 'agent',
    '--require-conversation', '--allow', 'read', '--allow', 'lease');
  try {
    const access = await check({ VTB_CREDENTIAL_FILE: managed.bindingFile, VTB_BROKER_INSTANCE_ID: undefined });
    assert.equal(access.principalId, managed.principalId);
    assert.equal(access.requireConversation, true);
  } finally {
    await cli('revoke', managed.principalId);
  }
  console.log('PASS direct client identity, operator exclusion, permission profile, broker pin, revocation and managed binding');
});
