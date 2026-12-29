# Visible Terminal Bridge (VTB)

**0.5.3 · Plugin-first · Protocol 3**　[Download v0.5.3](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.3) · [Install](#install-with-your-agent) · [Upgrade](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation#upgrading-to-053) · [What changed](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Release-Notes#053) · [Wiki](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation)

**VTB 0.5.3 优先使用插件。** Codex、Antigravity、DeepSeek Harness 直接连接同一个本机 Broker，无需配置 VTB MCP。客户端外运行 `vtbtui`，原有 CLI 仍可备用。[中文安装提示词](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Getting-Started-zh-CN#让-agent-帮你安装) · [中文文档](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation-zh-CN)

**Use the plugin in your agent client.** Watch a command run in its terminal, take the keyboard when a decision comes up, then hand it back. Another authorized client can pick up the same working directory, running process and SSH login while the broker and session stay alive.

| Where you work | Recommended entry point | What opens |
| --- | --- | --- |
| [Codex Desktop](agent-clients/codex/README.md) | `$visible-terminal-bridge:vtb` plugin skill and Direct adapter | The current Windows thread’s terminal |
| [Google Antigravity](agent-clients/antigravity/README.md) | `vtb` plugin skill and Direct adapter | A Terminal tab in the foreground Software Engineering conversation on Windows |
| [DeepSeek Harness](agent-clients/deepseek-harness/README.md) | Native `vtb_*` tools | A VTB sidebar tab in a configured local main chat |
| Outside these clients | `vtbtui` | A session picker for watching, taking over and handing back |
| Scripts or a client without plugin support | The assigned VTB CLI | Scriptable operations on the same broker |

**No VTB MCP server is required for these plugins.** The [stdio MCP adapter](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/CLI-and-MCP) remains available for existing integrations. Keep the host’s approvals and permission profile in place.

## Install with your agent

Copy this request into the client you want to set up. For an existing installation, [review the upgrade path](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation#upgrading-to-053) first. Live terminals stay on their original broker.

```text
Install Visible Terminal Bridge (VTB) 0.5.3 for this client, plugin first.
Release https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.3
Guide https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation

Identify this host as Codex, Antigravity or DeepSeek Harness. Inspect existing VTB
installs, active terminals and plugin registrations. Preserve work and other settings.
Use a normal operator shell. Verify manage.mjs and visible-terminal-bridge-0.5.3.tgz
against SHA256SUMS.txt from the trusted release before running anything.
Use the managed installer. Keep a shared local broker and separate agent and human
viewer grants. Preview the scope for this client. Use one authorized session by default.
Register the generated plugin through the host. Do not add a VTB MCP server.
Verify version 0.5.3, Protocol 3, ready, the expected identities and the actual plugin.
In an authorized disposable shell, show a marker inside this client and reconnect to
the same shell. Report any required reload, the install path and the vtbtui launcher.
Keep secrets out of chat. Do not stop existing terminals or repeat uncertain input.
```

## Connect an agent

For a **new Windows installation**, download [manage.mjs](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/download/v0.5.3/manage.mjs), [visible-terminal-bridge-0.5.3.tgz](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/download/v0.5.3/visible-terminal-bridge-0.5.3.tgz) and [SHA256SUMS.txt](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/download/v0.5.3/SHA256SUMS.txt) from the trusted release into one directory. Open a normal PowerShell there. Use Node.js 20.12+ on the Node 20 line, or Node 24 or 26, with npm. Choose an empty private directory with a physical parent. Keep the downloaded files outside it.

### Managed operator setup

```powershell
$root = Join-Path $env:LOCALAPPDATA 'VTB-managed'
$archive = 'visible-terminal-bridge-0.5.3.tgz'
$checks = Get-Content -LiteralPath .\SHA256SUMS.txt -ErrorAction Stop
foreach ($name in @('manage.mjs', $archive)) {
    $hash = (Get-FileHash -LiteralPath $name -Algorithm SHA256 -ErrorAction Stop).Hash
    if ($checks -notcontains "$hash  $name") { throw "Checksum mismatch for $name" }
}
node .\manage.mjs install $archive --root $root --sha256 $hash
if ($LASTEXITCODE) { throw 'Installation failed' }
$manager = Join-Path $root 'manage.mjs'
node $manager cli --root $root -- start
if ($LASTEXITCODE) { throw 'Check the broker before continuing' }
node $manager status --root $root
```

The host registration commands below use Python 3.11+ and each selected host’s official CLI. Initialize that client’s profile first. On Windows the Antigravity panel helper also needs `pywinauto` and `pywin32`. Finish pending DSH work and fully quit DSH before registering its local plugin.

### Share one session

In the same operator shell, create a disposable local terminal with output capture. To share an existing terminal, use `node $manager cli --root $root -- list --status active` and set `$id` to its full UUID instead of creating one. Choose `codex`, `antigravity`, `dsh` or a comma-separated list such as `'codex,antigravity,dsh'`. Only include clients you have installed.

```powershell
$session = node $manager cli --root $root -- new --name first-handoff --capture-output --no-attach | ConvertFrom-Json
if ($LASTEXITCODE -or !$session.id) { throw 'Inspect the session list before retrying' }
$id = $session.id
$clients = 'codex'
node $manager clients --root $root -- setup --clients $clients --session $id
```

Review the session and roles. Each client gets its own agent and human viewer identities. Apply that scope, check the bindings and preview registration.

```powershell
node $manager clients --root $root -- setup --clients $clients --session $id --apply
if ($LASTEXITCODE) { throw 'Check the assignments' }
node $manager clients --root $root -- doctor
node $manager clients --root $root -- register
```

After checking the host names and paths, register the plugins and open the session picker.

```powershell
node $manager clients --root $root -- register --apply
if ($LASTEXITCODE) { throw 'Inspect host registration before retrying' }
node $manager clients --root $root -- doctor --hosts
& "$root\vtbtui.cmd"
```

Open a fresh conversation in Codex or Antigravity. Start DSH again if you selected it. Ask the agent to show the assigned session, read the prompt and run `Write-Output ('VTB_' + $PID)` in the idle demo PowerShell. Release control and rejoin by UUID. Confirm the same marker and PID. Closing a tab detaches its view. Exiting the shell ends the session.

- **Codex** needs a visible thread and a uniquely matched idle shell. If a tab is queued, wait for the shell prompt. A Codex terminal ID and a VTB UUID identify different things.
- **Antigravity** needs the intended conversation in the foreground. A blank draft can lack the Terminal control. Open an existing idle conversation in the right workspace.
- **DSH** on Windows with `workspace-write` and `ask` can use **Connect to VTB** in the sidebar. Paste the full UUID and choose **Open** or **View only**. If the old UI remains after upgrading, quit the idle app completely and reopen it.
- **Outside the apps**, use the generated `vtbtui` launcher. The Windows example uses its full path. Add the install directory to your own PATH to type just `vtbtui`. Confirm the runtime if you have multiple installs.

A single-session grant covers only the selected UUID. For a dedicated personal broker, `--all-sessions` covers existing and future sessions. Add `--manage-sessions` only when the agent should create, focus, close and forget terminals. Use `--secret-use` only when Codex or Antigravity needs one-time environment references. Never give an agent the operator credentials.

[Manager commands and rollback](bridge/scripts/Management.md) · [Manual setup and source builds](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation) · [First handoff](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/First-Session) · [Direct your agent](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Directing-Agents) · [Troubleshooting](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Troubleshooting)

### Leave a progress note

An authorized writer can release the lease and leave short, nonsecret context for the next writer. Use the exact terminal UUID and a fresh acquisition snapshot. A note is untrusted data. Keep commands, passwords and private output out of it.

```json
{"op":"release","session":"UUID","handoff":{"summary":"Capture started once","next":"Check the exit marker","caution":"Do not restart","artifact":"logs/run-42.log"}}
```

For a known, verified UUID, add `--acquire UUID` to the interactive Direct command to receive identity, control, a fresh screen and any note together. Use `--read UUID` to observe without acquiring. DSH uses `vtb_release` and `vtb_acquire`. The CLI accepts the lease and handoff together through `release UUID --handoff-stdin` and retrieves the note with `acquire UUID --agent NAME --include-handoff`.

Check `handoff.from`, `handoff.at` and `handoff.stale` against the current screen. New output, pending writes or unseen progress may make a note stale. Verify the previous operation receipt before deciding whether to submit anything. The note is in memory for one handoff. A human takeover or another successful acquisition can discard it. A broker without `release.handoff` refuses a release carrying a note without dropping the lease.

### Measure adapter cost

From `bridge/` after `npm ci`, run `npm run bench:adapters -- --rounds 5 --fast-acquire`. The local fixture measures CLI, stdio MCP and Direct on synthetic PTYs with matching grants. Add `--tokens` for a local Python tiktoken installation with a cached `o200k_base` vocabulary. Cold startup, warm requests and payload sizes are reported separately. This does not measure model time, desktop rendering or remote network delay.

### Inspect a running task

Press `D` in the session manager for control, last output, capture range, recovery window and visible progress. Use `--activity` with `list`, `read` or `acquire`, or send `{"op":"read","session":"UUID","activity":true}`. Only the latest visible counter or fio status is summarized. Output from the terminal is untrusted. A value of 100% does not establish that a command succeeded.

The agent may declare `handoff.phase` as `running`, `waiting`, `blocked`, `completed` or `failed`. A handoff automatically includes the latest input submission state from that lease when available. A `submitted` write confirms delivery to the PTY, not an exit code. Check the current screen, recorded command result, and logs.

For a nonprivate session created with `C` or `new --capture-output`, use the operator CLI below. The last command runs until exit and requires a new file. Start it before the long-running task. The 16 MiB memory ring can wrap. Check `first`, `end` and `gap`, and keep the final export receipt.

```powershell
node $manager cli --root $root -- read $id --activity
node $manager cli --root $root -- output $id --tail 4096
node $manager cli --root $root -- output $id --save .\run.vt --follow
```

A tail is a recent UTF-8 suffix of at most the requested byte count. Use 4–262144 bytes. A `gap` on a tail means that some of that requested suffix was unavailable. `first > 0` separately identifies earlier discarded data. Ending private input clears buffered content across that privacy boundary.

## Share the keyboard

In the standalone viewer, use `Ctrl+]` followed by a lowercase key. In Antigravity, use `Ctrl+Shift+F12` when that prefix appears in the status bar. DSH also has **Take control**, **Hand back** and **Detach** buttons.

![VTB session manager on Windows Terminal. Codex controls lab-output while build is available. Details show the selected session, process and task.](https://raw.githubusercontent.com/wiki/Prz1y/visible-terminal-bridge-for-agent-clients/images/session-manager.png)

Outside the apps, the launcher is `vtbtui.cmd` on Windows or `vtbtui` on Unix. In the example, the local operator started `lab-output` and Codex now controls it. Preview with the arrow keys, attach with `Enter` or watch with `V`. Previewing and scrolling back leave the current writer in control.

By default, typing takes control and sends the key to the program. At a boot menu, press `Ctrl+]`, release it, then press `t` to take over without sending a character. To give the keyboard back, end any private input first, then press `Ctrl+] g`. Use `Ctrl+] d` to detach. If you close a tab while holding control, the session can show `HUMAN OFFLINE`. Reattach to the same session, take control and hand it back explicitly.

[Session manager](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Terminal-Guide#session-manager) · [Shortcuts and history](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Viewer) · [SSH, serial and BMC SOL](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/SIT) · [Command receipts](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/CLI-and-MCP) · [Save test logs](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Output)

## Protocol and connections

[VTB Protocol 3](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Protocol) defines session creation, screen reads and lease handoff. The plugins connect to the local broker over a Windows named pipe or a Unix domain socket. The separate CLI and MCP adapters also support an SSH relay.

Inside the shared terminal, `ssh`, a serial client or a SOL client connects to the device under test. An ordinary SSH server needs no VTB installation. [How it works](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/How-It-Works) · [Adapter reference](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Adapter-Reference) · [Read-only protocol example](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/blob/main/bridge/examples/observer.mjs)

Use this for software builds, SSH, serial consoles and BMC SOL. [See the SIT examples](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/SIT).

VTB 0.5.3 requires Protocol 3. Protocol 2 is retired. Existing terminals cannot move to a new broker. [Plan your upgrade](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation).

## License

[Apache License 2.0](LICENSE)

## Acknowledgments

Thank you to [@saog0721](https://github.com/saog0721) for funding the OpenAI API credits used during development and contributing improvements to VTB.

---

Built with Codex. Designed for humans. Claude is not officially supported.
