import { bridge, checkEnvironment, clientEnvironment, selectedBinding } from './client.mjs';

// DSH negotiates stdio in a disposable process first. Both processes must use
// the same delegated selector, even across a later broker restart.
checkEnvironment();
Object.assign(process.env, clientEnvironment(selectedBinding()));

// ipc.js reads the environment at import time.
const { runMcp } = await import(new URL('mcp.js', bridge));
await runMcp(['--compact', '--allow-write', '--agent', 'dsh']);
