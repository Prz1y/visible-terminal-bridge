# Visible Terminal Bridge (VTB)

**VTB 0.5.2 (dev) · Protocol 3** · [简体中文](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Getting-Started-zh-CN) · [中文安装提示词](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Getting-Started-zh-CN#让-agent-帮你安装) · [Install](#install-with-your-agent) · [Clients](#connect-an-agent) · [What’s new](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Release-Notes) · [Wiki](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation)

**VTB lets you and an AI agent take turns in the same live terminal.** Watch a command run, take the keyboard when the program needs a decision, then hand it back. Both of you see the result in the same shell, with its working directory and SSH connection intact.

For **system integration testing (SIT)** and hardware development, VTB can serve as a shared SSH and serial terminal. When a server reboots and SSH drops, a separate serial console can still show the boot sequence from firmware to kernel. Scroll back to check a POST message while the agent watches for the next one.

## Install with your agent

**For the 0.5.2 development build**, use the [direct client plugins](#connect-an-agent) in this checkout. To build the installable archive, run these commands from the repository root with a new output directory.

```sh
cd bridge
npm ci
npm run package -- ../dist-0.5.2
```

Install `dist-0.5.2/visible-terminal-bridge-0.5.2.tgz` in a separate prefix. Check for active terminals before replacing a running broker.

**For the published 0.5.1 release**, copy the following prompt into your agent. Its archive predates the direct plugins.

```text
Install Visible Terminal Bridge (VTB) 0.5.1 for the agent client I am using.
Release https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.1
Setup guides https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation

Check my current installation, Node.js, npm and active sessions. Preserve my settings and
running terminals. Use my regular user account. Download visible-terminal-bridge-0.5.1.tgz
and SHA256SUMS.txt, verify the SHA-256 checksum, then install in a separate directory.
Use the matching Codex, Antigravity or DeepSeek Harness adapter under agent-clients/ in
the package. If the client is unclear, ask me. Follow its setup guide, use a dedicated
grant and keep human takeover enabled. Keep credentials out of chat.
Start the broker and check version 0.5.1, Protocol 3 and ready status from this client.
Test input and screen reading in a temporary local terminal. Close only your test session.
Give me the install path and the exact command to open vtbtui for this runtime.
Report what passed and whether I need to reload the client.
```

[Download 0.5.1](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.1) · [Manual installation and upgrades](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation) · [Windows demo](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Getting-Started#try-it-on-windows-11) · [Linux and macOS](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Terminal-Guide#unix-quick-start)

**After installation**　[First handoff](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/First-Session) · [Using vtbtui](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/TUI) · [Direct your agent](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Directing-Agents)

## Connect an agent

**One session can appear in all three clients.** For interactive work, each plugin opens or reuses a view of the selected terminal inside the app. Inventory and screen checks can run without opening a panel. The [agent adapter](agent-clients/direct.mjs) and the human viewer share the same local broker without an MCP server.

| Plugin and setup guide | Where the terminal appears |
| --- | --- |
| [Codex](agent-clients/codex/README.md) | The `$visible-terminal-bridge:vtb` skill pairs the current Windows Desktop thread’s terminal with the session. |
| [Google Antigravity](agent-clients/antigravity/README.md) | The `vtb` skill uses the foreground conversation’s Terminal in the Windows app’s Software Engineering layout. |
| [DeepSeek Harness (DSH)](agent-clients/deepseek-harness/README.md) | In a configured local main chat, `vtb_attach` shows the selected session in the sidebar. `vtb_acquire` and `vtb_create` request a view by default. |

Start from this checkout with dependencies installed in `bridge/`, or from the root of a package built from it at `<prefix>/node_modules/visible-terminal-bridge/`. Keep the host’s approvals and sandbox restrictions.

**Antigravity** checks for an existing viewer first. To open a new one, it uses a unique Terminal or New Terminal control, or the Terminal action on New Tab. If those controls are hidden, it can expand a verified collapsed Overview and look for Terminal. The helper checks the new shell and focus before starting the [viewer](agent-clients/view.mjs). It stops if the window, control or target is ambiguous.

**DSH on Windows** with the default `workspace-write` and `ask` settings uses the plugin’s **VTB** tab. Keep the local chat visible. The authenticated DSH client and a [viewer worker](agent-clients/deepseek-harness/viewer-worker.mjs) display the authorized session without launching another shell. The client confirms the first rendered screen. Other supported configurations can use DSH’s terminal controller to launch the viewer under the current policy. The plugin leaves DSH’s standard terminal launcher unchanged.

If a client cannot confirm its panel, keep the session running and use `vtbtui` outside the app. The plugins do not automatically launch a separate Windows Terminal.

### Share one session

Keep the current broker, active shells and existing grants. Each app needs two identities on the same session UUID. The agent uses `read` and `open` to request a view, plus `lease` and `input` to type. Its separate human viewer uses `read`, `attach` and `human-input`. The example also enables scrollback and private input for that viewer.

<details>
<summary>Operator setup for one existing terminal in PowerShell</summary>

Leave the [demo terminal](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Getting-Started#try-it-on-windows-11) running after handoff. In the original operator shell, verify the selected broker’s `$cli` and the terminal’s `$session.id`. Edit `$missing` to include only new assignments. For example, if Codex already has its agent grant and needs a viewer, use `$missing = 'codex-viewer'`. Managed bindings persist across broker restarts.

```powershell
$missing = 'codex', 'codex-viewer', 'antigravity', 'antigravity-viewer', 'dsh', 'dsh-viewer'
$broker = node $cli info | ConvertFrom-Json
$live = node $cli list --status active | ConvertFrom-Json
if ($broker.health.status -ne 'ready' -or $broker.access.role -ne 'control' -or !$session.id -or $session.id -notin $live.id) {
    throw 'Select the original operator shell and a running terminal.'
}
$bindings = @{}
foreach ($file in Get-ChildItem -LiteralPath $broker.runtimeDirectory -Filter 'binding-*.json' -File -ErrorAction Stop) {
    $policy = (Get-Content -LiteralPath $file.FullName -Raw -Encoding utf8 -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop).policy
    if ($policy.displayName -notin $missing) { continue }
    if ($policy.sessions -notcontains '*' -and $policy.sessions -notcontains $session.id) { continue }
    if ($bindings.ContainsKey($policy.displayName)) { throw 'Multiple matching bindings. Check the existing assignment.' }
    $bindings[$policy.displayName] = $file.FullName
}
foreach ($name in $missing) {
    if ($bindings.ContainsKey($name)) { continue }
    if ($name -like '*-viewer') {
        $grant = node $cli grant --managed --role human --name $name --session $session.id `
            --allow read --allow attach --allow human-input --allow history --allow private-input | ConvertFrom-Json
    } else {
        $grant = node $cli grant --managed --require-conversation --role agent --name $name `
            --session $session.id --allow read --allow lease --allow input --allow open | ConvertFrom-Json
    }
    if ($LASTEXITCODE -ne 0 -or !$grant.bindingFile) { throw "Grant failed for $name" }
    $bindings[$name] = $grant.bindingFile
}
```

Keep the paths in `$bindings` local. Verify the role, permissions and session scope for each assignment. The example skips existing managed bindings. Creating new terminals and capturing command logs require separate `create` and `history` permissions on the agent. A new terminal also needs viewer access to its UUID.

- For Codex and Antigravity, use the agent path (for example `$bindings.codex`) with `direct.mjs` and the human path (`$bindings['codex-viewer']`) with the panel helper.
- For DSH, pass `--binding $bindings.dsh --viewer-binding $bindings['dsh-viewer']` to `start.mjs`. A first DSH start without a shared binding creates a separate broker.

</details>

Check that each client reports the same `runtimeId`, `brokerInstanceId` and session UUID. At an empty local PowerShell prompt, ask Codex to acquire control, run `Write-Output ('VTB_' + $PID)`, verify the printed process ID and release. Ask Antigravity to check the marker in its own tab. DSH can watch with `vtb_read`. Each new writer acquires control and inspects a fresh snapshot. Keep credentials, leases and private input out of the handoff.

## Share the keyboard

![VTB session manager on Windows Terminal. Codex controls lab-output while build is available. Details show the selected session, process and task.](https://raw.githubusercontent.com/wiki/Prz1y/visible-terminal-bridge-for-agent-clients/images/session-manager.png)

Outside the apps, run `vtbtui` for the same runtime. In the example, the local operator started `lab-output` and Codex now controls it. Preview with the arrow keys, attach with `Enter` or watch with `V`. Previewing and scrolling back leave the current writer in control.

By default, typing takes control and sends the key to the program. At a boot menu, press `Ctrl+]`, release it, then press `t` to take over without sending a character. To give the keyboard back, end any private input first, then press `Ctrl+] g`. Use `Ctrl+] d` to detach. If you close a tab while holding control, the session can show `HUMAN OFFLINE`. Reattach to the same session, take control and hand it back explicitly.

[Session manager](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Terminal-Guide#session-manager) · [Shortcuts and history](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Viewer) · [SSH, serial and BMC SOL](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/SIT) · [Command receipts](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/CLI-and-MCP) · [Save test logs](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Output)

## Protocol and connections

[VTB Protocol 3](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Protocol) defines session creation, screen reads and lease handoff. The plugins connect to the local broker over a Windows named pipe or a Unix domain socket. The separate CLI and MCP adapters also support an SSH relay.

Inside the shared terminal, `ssh`, a serial client or a SOL client connects to the device under test. An ordinary SSH server needs no VTB installation. [How it works](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/How-It-Works) · [Adapter reference](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Adapter-Reference) · [Read-only protocol example](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/blob/main/bridge/examples/observer.mjs)

VTB 0.5.2 requires Protocol 3. Protocol 2 is retired. Existing terminals cannot move to a new broker. [Plan your upgrade](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation).

## License

[Apache License 2.0](LICENSE)

## Acknowledgments

Thank you to [@saog0721](https://github.com/saog0721) for funding the OpenAI API credits used during development and contributing improvements to VTB.

---

Built with Codex. Designed for humans. Claude is not officially supported.
