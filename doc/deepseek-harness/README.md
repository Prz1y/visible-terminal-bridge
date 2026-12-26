# Use VTB with DeepSeek Harness

**English** · [简体中文](README.zh-CN.md) · [Project home](../../README.md) · [Adapter](../../agent-clients/deepseek-harness/) · [Skill](../../agent-clients/deepseek-harness/skills/visible-terminal-bridge.md)

The local DeepSeek Harness (DSH) bundle registers a filesystem skill and a stdio MCP client named `vtb`. The desktop profile sees tools such as `mcp__vtb__terminal_info`. The adapter uses a dedicated `dsh` identity with one conversation UUID per chat.

The adapter was added to `main` after the `v0.5.0` tag. Get it from [agent-clients/deepseek-harness](../../agent-clients/deepseek-harness/). It works with the VTB 0.5.0 runtime and Protocol 3.

## Start the broker

Use a fresh operator PowerShell with Node.js 24 or 26, npm and DeepSeek Harness installed. Run from the root of the current `main` checkout. Leave inherited VTB connection settings out of this shell. If you have already installed dependencies for this checkout, skip the first line.

```powershell
npm.cmd ci --prefix .\bridge
$bundle = (Resolve-Path .\agent-clients\deepseek-harness).Path
node "$bundle\start.mjs"
```

The first start creates a private runtime and a managed grant for sessions created by this client. Later starts reuse the binding. Expect `status` to be `ready`, `protocol` to be `3` and `agent` to be `dsh`. This broker starts independently of Codex and Antigravity. To join an existing session, use the [shared broker option](#use-a-shared-broker) instead.

For a versioned installation, you can also copy the distributed adapter files into `<prefix>/agent-clients/deepseek-harness/` next to `<prefix>/node_modules/visible-terminal-bridge/`. Set `$bundle` to that adapter directory before running `node "$bundle\start.mjs"` and linking the plugin. The source layout uses the sibling `bridge/` tree. The installed layout uses the package under the same prefix. Keep the selected directory in place. Leave `.local/`, credentials, caches and session output out of copied files.

## Link the desktop plugin

In DeepSeek Harness, add the local folder identified by `$bundle` as a plugin. Alternatively, use the bundled Windows CLI. This example targets the desktop profile and uses the default installation path.

```powershell
$dsh = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
$link = $bundle.Replace('\', '/')
& $dsh plugin --profile desktop add --offline --ignore-scripts "@local/visible-terminal-bridge@link:$link"
```

The link points to the folder containing `package.json` and `cordis.patch.yml`. DSH can start a short-lived MCP probe before its serving process. Both use the existing managed grant. Only the operator's `start.mjs` issues a grant.

## Check the connection

In a new DSH chat, try this read-only request.

> Use the visible-terminal-bridge skill. Call `mcp__vtb__terminal_info` and `mcp__vtb__terminal_list` with active status. Report version, protocol, broker instance, agent name and session count. Leave all sessions unchanged.

Compare the broker instance with the startup result. Expect `0.5.0`, Protocol 3, `ready`, agent `dsh` and `access.requireConversation: true`. A new dedicated broker can have an empty list.

For a visible Windows session, request a PowerShell with `attach: true` and a fresh creation ID. Check `view` or `attachError` before retrying a window. Keep a separate `conversationId` for each chat. Read the prompt after acquiring control, then send only the intended input. To hand control back, press `Ctrl+]`, release it, then press `g`. [SSH and hardware consoles](../bridge/SIT.md) · [Command results](../bridge/CLIENTS.md#command-receipts-and-guided-replies)

## Use a shared broker

This is optional. A local operator can issue a separate managed grant on the intended VTB broker. In the operator shell from the [Windows demo](../../README.md#try-it-on-windows-11), keep `$cli` and `$session`. Run this block to print the local binding path. Keep the binding contents private.

```powershell
$grant = node $cli grant --managed --name dsh --role agent --require-conversation --session $session.id --allow read --allow lease --allow input | ConvertFrom-Json
if ($LASTEXITCODE -or -not $grant.bindingFile) { throw 'Check operator and session access' }
$grant.bindingFile
```

Open a fresh operator PowerShell without VTB connection settings at the repository root. Paste the local path at the prompt.

```powershell
$bundle = (Resolve-Path .\agent-clients\deepseek-harness).Path
$bindingFile = Read-Host 'Local DSH binding file path'
node "$bundle\start.mjs" --binding $bindingFile
```

Reload the DSH plugin after changing bindings. This grant is limited to the selected session. It allows reading, taking a lease and sending input. A new session or additional permissions need a separate operator decision. [Managed bindings](../bridge/BINDINGS.md)

## Restart or disconnect

- After a reboot, restart the dedicated broker with `node "$bundle\start.mjs"`. An external broker is managed by its operator.
- A missing or revoked binding needs a valid operator-issued replacement. A `CONVERSATION_REQUIRED` response means the call needs the chat's original UUID.
- To stop the dedicated broker after active sessions finish, run `node "$bundle\start.mjs" --stop`. This command only targets the bundle's own runtime.
