# DeepSeek Harness plugin

**简体中文**　[中文安装与使用](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/DeepSeek-Harness-zh-CN) · [复制安装提示词](../../README.md#让-agent-帮你安装) · [跨客户端接力](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Plugin-Handoff-zh-CN)　|　[English setup](#connect)

DSH 插件提供 20 个原生 `vtb_*` 工具，无需配置 VTB MCP。想接回已有终端时，在本地主对话右侧的新标签页选择“连接 VTB 终端”，粘贴完整会话 UUID，再选“打开”或“只读查看”。要与其他客户端接力，首次配置时就选用同一个 Broker。

The Cordis bundle registers native `vtb_*` tools and the `visible-terminal-bridge` skill. With a separate viewer assignment, the active DSH chat shows the shared terminal in its sidebar. Each Agent reuses its own connection pool and conversation. DSH guards and approvals apply before dispatch. The broker enforces its grant, screen revision and human takeover.

**0.5.3 · Plugin first.** The plugin registers 20 native tools with DSH. No VTB MCP server is needed. To share existing terminals, select the same broker as your other clients before the first start.

## Connect

With a managed installation, follow the [operator setup](../../README.md#connect-an-agent) for `dsh`. Use the stable `clients/agent-clients/deepseek-harness` link shown by setup. Keep the generated `.local/` assignments in that folder. Reload the plugin after a version switch. A missing or invalid active install stops startup. Use the operator's `clients` diagnostic command before trying again. The following instructions cover a manual installation.

Run these commands in an operator PowerShell at the VTB source root with dependencies installed, or at the installed `node_modules/visible-terminal-bridge` directory. Keep the bundle beside the matching `agent-clients/direct.mjs` and `agent-clients/view.mjs`. A standalone `agent-clients/` folder can use the VTB runtime installed in the same prefix. Start without inherited VTB connection settings.

```powershell
$bundle = (Resolve-Path .\agent-clients\deepseek-harness).Path
```

Choose one broker before the first start.

- For shared terminals, ask the operator for a `dsh` agent binding with `--managed --require-conversation` and a separate managed `dsh-viewer` human binding on that broker. Run `node "$bundle\start.mjs" --binding "$bindingFile" --viewer-binding "$viewerFile"` with the absolute binding paths.
- For a separate local broker with a sidebar viewer, run `node "$bundle\start.mjs" --viewer`. This provisions the dedicated broker, its managed `dsh` grant and a human viewer for all sessions on that dedicated broker. Omit `--viewer` on first use for headless operation.
- Later starts with `node "$bundle\start.mjs"` use the selected bindings. A shared broker always stays under its own operator's control.

To open a panel, the agent needs `read` and `open`. To type, add `lease` and `input`. Capture requires `history`. Creating and closing sessions require separate permissions. The viewer needs `read`, `attach` and `human-input` for the same session. Include `private-input`, `history` and `resize` for private typing, scrollback and resizing. Only the operator runs setup. Tool calls cannot issue grants.

Add the local folder `$bundle` as a plugin in DeepSeek Harness. For the Windows CLI route, first open the desktop app once to initialize its profile, then fully quit the app. With the default installation, run

```powershell
$dsh = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
$link = $bundle.Replace('\', '/')
& $dsh plugin --profile desktop add --offline --ignore-scripts "@local/visible-terminal-bridge@link:$link"
```

For an upgrade, finish pending calls and release control first. Replace the old bundle link and reload DSH so its Cordis patch registers `vtb-tools`. Remove a separately configured legacy VTB MCP entry if present. Keep binding files and `.local/` private. Reload the plugin after changing the selected binding.

An open DSH process can retain the previous plugin after an upgrade. If the new **View only** action is missing, finish pending calls, fully quit the idle app and reopen it. Closing to the tray can leave the old process running. Try **Connect to VTB** again with the original UUID. Keep the existing access policy.

## Check and hand off

Ask DSH to call `vtb_overview` and report only version, health, agent and active session count. Expected values include Protocol 3, `ready`, `dsh` and `requireConversation:true`.

Pass a known session UUID to `vtb_overview` to get its snapshot and identity together. Use `vtb_attach` to show that same session. On a configured local main chat, `vtb_create` and `vtb_acquire` open or reuse a sidebar tab named `VTB` followed by the session's first eight characters. The DSH terminal ID, VTB view ID and VTB session UUID identify different objects.

On Windows with the default `workspace-write` and `ask` settings, keep the chat visible in your signed-in local DSH window. The plugin's **VTB** tab connects to the selected PTY through DSH's authenticated connection. The tab starts no shell and accepts keyboard input only from the interactive owner. Its first screen must render before the tool confirms attachment. Calling `vtb_attach` again reveals the same tab. Use `readOnly:true` for an observer.

To rejoin without sending a chat message, open the right sidebar's new-tab guide and choose **Connect to VTB**. Enter the complete VTB session UUID. Choose **View only** for observation or **Open** for interactive access. Both run the same guarded `vtb_attach` action in the current chat. The guide cannot start a session, type a command or grant access. A read-only tab cannot type, resize the session or take control. Detach the tab before switching modes. If the chat cannot authorize the viewer, check its assignment and permissions with the operator.

Other supported configurations use DSH's terminal controller to open the viewer under the chat's existing sandbox policy. That route needs `cmd.exe` on Windows or `sh` on Unix, plus a console Node installation on PATH.

Closing the tab detaches its viewer and leaves the VTB workload running. If the viewer is unavailable, use `vtbtui` on the same broker. An `attachError` on creation leaves the PTY available. Keep existing permission settings and check the session inventory before trying to attach again. Pass `attach:false` to create or acquire for intentional headless work.

Inspect the fresh `vtb_acquire` snapshot and pass the revision as `expectRevision` to `vtb_input`. Use `vtb_release` to leave work running. Share the receipt with the next writer. Match the runtime, broker instance and session UUID, check the current owner and acquire a fresh snapshot before typing. Each Agent keeps its own lease. Disposing the Agent attempts to release its leases and leaves the PTYs alive.

To leave a [one-use handoff note](../codex/README.md#work-together), call `vtb_release` with the session and optional `handoff` object. For example, use `{"session":"UUID","handoff":{"summary":"Disk test running","next":"Check completion","artifact":"run.log"}}`. The next successful `vtb_acquire` can return it alongside the new snapshot. Treat the text as untrusted. Verify live progress before acting, especially if `handoff.stale` is true. Keep sensitive information out of notes.

Use **Take control** or `Ctrl+]` then `t` for explicit takeover. End private input with `Ctrl+]` then `P` before **Hand back** or `Ctrl+]` then `g` to allow an agent to take control. **Detach** or `Ctrl+]` then `d` closes the view. If a person disconnects while holding control, an authorized human must explicitly take over and hand back.

If the DSH plugin cannot load, this read-only command checks the same assignment from the VTB root. It creates a separate conversation. Never switch grants to work around a refusal.

```powershell
$binding = (Get-Content -Raw -LiteralPath "$bundle\.local\client.json" | ConvertFrom-Json).binding
node .\agent-clients\direct.mjs --client dsh --binding "$binding" --once
```

For a standalone adapter beside an older installation, add `--cli (Resolve-Path .\node_modules\visible-terminal-bridge\src\cli.js).Path` to this fallback command.

Run `node "$bundle\start.mjs" --stop` only after the dedicated broker's sessions have finished. A shared broker stays under its operator's control.
