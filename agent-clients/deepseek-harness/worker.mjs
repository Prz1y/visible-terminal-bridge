import { parentPort } from 'node:worker_threads';
import { cli, direct } from './client.mjs';

const { failure, openDirect } = await import(direct);
const client = await openDirect({ client: 'dsh', cli });
const pending = new Map();

parentPort.on('message', async ({ id, request, cancel, close }) => {
  if (close) {
    for (const { controller } of pending.values()) controller.abort();
    await Promise.allSettled([...pending.values()].map(call => call.result));
    await client.close();
    parentPort.close();
    return;
  }
  if (cancel) return pending.get(id)?.controller.abort();
  try {
    const controller = new AbortController();
    const result = client.call(request, { signal: controller.signal });
    pending.set(id, { controller, result });
    parentPort.postMessage({ id, result: await result });
  } catch (error) {
    parentPort.postMessage({ id, ...failure(error) });
  } finally {
    pending.delete(id);
  }
});
parentPort.postMessage({ ready: true });
