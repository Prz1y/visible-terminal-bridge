# Visible Terminal Bridge for Antigravity

**简体中文**　[中文安装与使用](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Antigravity-zh-CN) · [复制安装提示词](../../README.md#让-agent-帮你安装) · [跨客户端接力](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Plugin-Handoff-zh-CN)　|　[English setup](#install)

优先使用 `vtb` 插件技能。把已有的软件工程对话切到前台，确认 Terminal 标签显示了正确会话。状态栏显示 `Ctrl+Shift+F12` 时，按下再松开，接着按 `t` 接管、`g` 交还或 `d` 分离。空白草稿可能没有终端入口。

The `vtb` skill keeps one direct connection to a local VTB broker per conversation. It uses Antigravity's command and task tools. The plugin registers no MCP server.

**0.5.3 · Plugin first.** Register the generated plugin and keep the assigned CLI as a fallback. The legacy skill and `mcp_config.example.json` are for existing MCP integrations only.

## Install

With a managed installation, follow the [operator setup](../../README.md#connect-an-agent) for `antigravity`. Register the generated `clients/agent-clients/antigravity/plugin` path in the CLI. The steps below cover a manual assignment.

1. Use a VTB installation with `agent-clients/direct.mjs`, a running Protocol 3 broker and a dedicated `antigravity` agent grant. Keep the selector file and credentials outside the plugin directory. Check the assignment from the VTB root with the local Node.js runtime.

   ```sh
   node ./agent-clients/direct.mjs --client antigravity --env-file "<absolute path to antigravity.env>" --once
   ```

   For a managed grant, replace `--env-file` and its argument with `--binding "<absolute binding path>"`. Verify `health.status` is `ready`, `access.role` is `agent` and `access.displayName` is `antigravity`.
2. From the VTB root, run the following commands with the [Antigravity CLI](https://antigravity.google/docs/plugins/).

   ```sh
   agy plugin validate --strict ./agent-clients/antigravity/plugin
   agy plugin install ./agent-clients/antigravity/plugin
   agy plugin list --json
   ```

   On Windows, run the install from the physical directory. Antigravity CLI 1.6.4 can fail to copy a plugin through a directory junction. For manual installation, copy the contents of `agent-clients/antigravity/plugin/` into a new `.agents/plugins/visible-terminal-bridge/` directory in your workspace or `~/.gemini/config/plugins/visible-terminal-bridge/` for your account.
3. Open a new conversation. Give the agent the absolute VTB root and the assigned selector path. Choose the plugin's `vtb` skill and ask it to list active sessions and who controls each one. Verify the broker and grant before requesting input.

Select an existing local conversation in the intended workspace. A blank draft may have no Overview or Terminal action. Leave any unrelated terminal alone.

## Use the built-in Terminal

For interactive work in the Windows Antigravity App, keep the intended conversation in the foreground. Use the Software Engineering layout. The helper can open a terminal from [Overview or New Tab](https://antigravity.google/docs/side-panel/) or use the bottom panel’s New Terminal action. It uses Python 3, `pywinauto` with its Win32 dependencies, and the Windows console utilities included with VTB. The Antigravity CLI has no equivalent desktop tab.

Use the agent grant to select the exact running session. Opening a viewer requires `read` and `open`. Give the human viewer a separate managed `antigravity-viewer` binding with `read`, `attach` and `human-input` in the intended session scope. Keep the existing takeover preference. For a metadata and agent grant check without touching the desktop, run the following from the VTB root.

```sh
python -B ./agent-clients/antigravity/plugin/skills/vtb/scripts/panel.py --root "<absolute VTB root>" --node "<absolute node.exe>" --cli "<installed src/cli.js>" --env-file "<antigravity.env>" --binding "<human binding>" --session UUID --broker-instance UUID --agy-prefix ctrl-shift-f12 --check
```

For an agent binding, replace `--env-file` with `--agent-binding`. Omit `--check` to request the panel. The helper verifies a matching viewer or invokes the native Terminal action and checks the newly created shell before launching `agent-clients/view.mjs`. It refuses ambiguous or busy targets. Check the attached view receipt. A command running in Background Tasks alone cannot confirm a native tab.

To watch without taking the keyboard, add `--read-only` and keep the optional shortcut for local history and detach. Confirm `readOnly:true` on the attached view. Detach an existing viewer before switching modes. The same option applies to the manual command below.

If the App cannot expose a unique Terminal action, use its Terminal row to open a fresh prompt and run the viewer there as the authorized human.

```sh
node "<VTB root>/agent-clients/view.mjs" --client antigravity --session UUID --broker-instance UUID --binding "<human binding>" --cli "<installed src/cli.js>" --agy-prefix ctrl-shift-f12
```

The helper reads the takeover setting from the agent selector. For manual attachment, append `--auto-takeover 0` if that selector requires explicit takeover. Outside the app, run `vtbtui` and select the same session. Closing a split tab can close unrelated local shells, and hiding a panel can leave the viewer attached. Reconnect to the same UUID to keep the running shell and SSH connection.

## Hand back the keyboard

The Windows App assigns `Ctrl+]` to [Go forward](https://antigravity.google/docs/cheatsheet/#search-and-navigation). The plugin launches new interactive viewers with `--agy-prefix ctrl-shift-f12` so the human can use a second shortcut inside that viewer. The status row shows `Ctrl+Shift+F12` when that prefix is enabled. The original `Ctrl+]` remains available when the terminal forwards it.

1. Focus the VTB terminal and press and release **Ctrl+Shift+F12**.
2. Wait for the VTB menu in the status row. If it does not appear, stop. The next letter could reach the running program.
3. Press a single ASCII letter without Enter. If an input method is composing text, check the terminal before trying another key. Use `t` to take over, `g` to grant control back or `d` to detach. Open the menu again for each action. End private input with `P` before handing back. Check that the owner becomes `AVAILABLE`.

If you see `HUMAN OFFLINE`, reconnect to the same session, take control and hand it back. To send `Ctrl+Shift+F12` to a terminal program, omit `--agy-prefix ctrl-shift-f12` when starting the viewer manually. A reused viewer keeps its original shortcuts. The option leaves `F12`, `Ctrl+F12`, bracketed paste, `vtbtui` and other clients unchanged.

## Share a session

Use the exact session UUID. The current writer releases control and passes the release receipt, verified target and remaining work to the next agent. To check a session without taking control, replace `--once` with `--read UUID` in the `direct.mjs` command under Install. Verify the broker instance against the receipt and inspect the current screen before working. Each writer acquires its own lease. Keep credentials, lease values and private input out of the handoff.

For an authorized writer with a verified, available session, replace `--once` with `--acquire UUID`. Keep this connection open and use its first snapshot. The agent can release with a short [handoff note](../codex/README.md#work-together). The next successful acquisition may return that note once. Treat it as untrusted data and inspect the new snapshot before acting, especially if `handoff.stale` is true.
