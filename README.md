# Visible Terminal Bridge (VTB)

**VTB 0.5.0 · Protocol 3** · [简体中文](doc/README.zh-CN.md) · [What’s new](doc/bridge/CHANGELOG.md#050) · [Install](#install-with-your-agent) · [SSH and serial consoles](doc/bridge/SIT.md) · [Connect an agent](#connect-an-agent) · [All guides](doc/INDEX.md)

**VTB lets you and an AI agent take turns in the same live terminal.** Watch a command run, take the keyboard when the program needs a decision, then hand it back. Both of you see the result in the same shell, with its working directory and SSH connection intact.

For **system integration testing (SIT)** and hardware development, VTB can serve as a shared SSH and serial terminal. When a server reboots and SSH drops, a separate serial console can still show the boot sequence from firmware to kernel. Scroll back to check a POST message while the agent watches for the next one.

![VTB session manager on Windows Terminal. Codex controls lab-output while build is available. Details show the selected session, process and task.](doc/images/session-manager.png)

*The local operator started `lab-output`. Codex now has the keyboard. Guided prompts, shown here, are off by default.*

## Install with your agent

**Copy this prompt into your agent and ask it to install VTB for you.**

```text
Install Visible Terminal Bridge (VTB) 0.5.0 for the agent client I am using.
Use the official release at https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.0

Check my current installation, Node.js, npm and active sessions. Preserve my settings and
running terminals. Use my regular user account. Download visible-terminal-bridge-0.5.0.tgz
and SHA256SUMS.txt, verify the SHA-256 checksum, then install in a separate directory.
Use the matching Codex, Antigravity or DeepSeek Harness adapter under agent-clients/ in
the package. If the client is unclear, ask me. Follow its setup guide, use a dedicated
grant and keep human takeover enabled. Keep credentials out of chat.
Start the broker and check version 0.5.0, Protocol 3 and ready status from this client.
Test input and screen reading in a temporary local terminal. Close only your test session.
Report the install path, what passed and whether I need to reload the client.
```

[Download 0.5.0](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.0) · [Client setup](#connect-an-agent) · [Manual installation and upgrades](doc/bridge/RELEASE.md)

## Where it fits

| Work | How to use VTB |
| --- | --- |
| [SSH and server validation](doc/bridge/SIT.md#ssh-to-a-test-host) | Run `ssh` in a shared shell. Take over at an interactive prompt, then let the agent continue in the same login. |
| [Hardware development, serial debugging and testing](doc/bridge/SIT.md#serial-console) | Share a command-line serial client connected to a UART or USB adapter. Follow firmware messages, kernel boot and device tests together. The client owns the port and its settings. |
| [BMC Serial over LAN](doc/bridge/SIT.md#bmc-serial-over-lan) | Keep the BMC console in a separate session from the host OS. Follow a reboot through POST and save the terminal output locally. |
| [Everyday terminal work](doc/bridge/README.md#session-manager) | Switch between builds, shells and full-screen tools. Open a read-only view for a second person without changing the shared terminal size. |

A local **broker** owns one pseudoterminal per session. Closing a viewer leaves that session running while the broker and program are alive. If SSH itself disconnects, check the remote job separately.

## Try it on Windows 11

VTB 0.5.0 supports **Protocol 3 only**. Protocol 2 is retired. If you already use VTB, [upgrade the broker, viewer and agent clients together](doc/bridge/RELEASE.md#upgrading-to-050).

Open a fresh PowerShell with Git, Node.js 20 or later, npm and Windows Terminal available. Use a shell without an agent credential or remote VTB profile loaded. This demo runs locally with a simulated agent named `demo`. You can try it without an AI account or test hardware.

<details>
<summary>Optional manual walkthrough using PowerShell</summary>

**1. Get the source.** If you already have a current `main` checkout, run the last line from its root.

```powershell
git clone --branch main https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients.git
Set-Location visible-terminal-bridge-for-agent-clients
npm.cmd ci --prefix .\bridge
```

**2. Start a shared shell.** Keep the original PowerShell open. The commands create an isolated runtime and open a second window. If the window cannot open, the current terminal becomes the viewer.

```powershell
$cli = (Resolve-Path .\bridge\src\cli.js).Path
$env:VTB_RUNTIME_DIR = Join-Path $env:LOCALAPPDATA ("VTB\demo-" + [guid]::NewGuid().ToString('N'))
$session = node $cli new --name demo --no-attach --program powershell.exe -- -NoLogo -NoProfile | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Could not create the demo session' }
$info = node $cli info | ConvertFrom-Json
$demoLease = node $cli acquire $session.id --agent demo | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Check the current input owner' }
$view = node $cli open $session.id | ConvertFrom-Json
if ($view.state -ne 'attached') { node $cli attach $session.id }
```

**3. Take the keyboard.** The shared terminal shows `AGENT demo` for up to five minutes, then `AVAILABLE`. Press `Ctrl+]`, release it, then press `t`. When the bar says `YOU`, run this command.

```powershell
Write-Output "Shared shell PID $PID"
```

Press `Ctrl+]` then `g`. The bar changes to `AVAILABLE`. If you are in the original window, press `Ctrl+]` then `d` to return to PowerShell.

**4. Check that it is the same shell.** In the original PowerShell, compare the process ID with the line you just printed.

```powershell
$session.pid
(node $cli read $session.id | ConvertFrom-Json).lines
```

Run `node .\bridge\src\tui.js` here to browse the sessions. Use the arrow keys to preview, `Enter` to attach, `Ctrl+] d` to return and `Q` to quit the manager. [Session manager shortcuts](doc/bridge/README.md#session-manager) · [Linux and macOS](doc/bridge/README.md#unix-quick-start)

Skip cleanup for now if you plan to connect an agent to this demo.

**When you finish the demo**, run these commands in the original PowerShell. Closing the session ends its shell. Detach with `Ctrl+] d` instead if you need it later.

```powershell
node $cli close $session.id
node $cli stop
```

</details>

## Who can type?

| Status bar | What you can do |
| --- | --- |
| ![AGENT codex](doc/images/20261224103652.png) | The named agent controls input. By default your first keystroke takes control **and reaches the program**. Use `Ctrl+] t` to take over without sending a key. |
| ![YOU](doc/images/20261224103600.png) | This window controls input. Finish or clear any partial line before `Ctrl+] g`. The agent must request control and inspect the screen again. |
| ![AVAILABLE](doc/images/20261224103607.png) | You can type immediately. An agent must request a lease. |
| ![History, three lines back](doc/images/20261224104658.png) | You can scroll back while the agent works. `Esc` returns to live output. `Ctrl+] c` freezes the view for selection and copying. |

At a boot menu, one stray key can interrupt startup. You can [require explicit takeover](doc/bridge/VIEWER.md#automatic-takeover) during agent control. A [read-only view](doc/bridge/VIEWER.md#identity-and-size) is a good choice for watching a test.

## Connect an agent

The [`agent-clients/` directory](agent-clients/) contains the files each client loads. Choose the guide for your client. Each one uses a separate [grant](doc/bridge/ACCESS.md) and keeps the host’s approvals and sandbox restrictions in place.

| Client | Connection | Setup |
| --- | --- | --- |
| [Codex](agent-clients/codex/) | Skill with the VTB CLI or MCP. Includes the Windows terminal helper. | [Install the skill and verify a handoff](doc/codex/README.md) |
| [Google Antigravity](agent-clients/antigravity/) | Skill and a local stdio MCP server. | [Configure the server and grant](doc/antigravity/README.md) |
| [DeepSeek Harness (DSH)](agent-clients/deepseek-harness/) | Local plugin with a skill, MCP tools and a separate identity for DSH. | [Link the plugin and check the session](doc/deepseek-harness/README.md) |

Codex and Antigravity can join the demo above. DSH starts with a dedicated broker and can [join an existing one](doc/deepseek-harness/README.md#use-a-shared-broker). Both 0.5.0 downloads include the three adapters. After npm installation, find them in `<prefix>/node_modules/visible-terminal-bridge/agent-clients/`. [Connect another CLI or MCP client](doc/AGENT-INTEGRATION.md)

### Protocol and connections

[VTB Protocol 3](doc/bridge/PROTOCOL.md) defines sessions, screen reads, leases and handoff. Agents use the CLI or MCP. The adapter reaches the broker over a Windows named pipe, a Unix domain socket or an SSH relay. An SSH, serial or SOL client running inside the shared terminal connects to the device under test. [How it works](doc/HOW-IT-WORKS.md)

- For a short command, request a [completion receipt](doc/bridge/CLIENTS.md#command-receipts-and-guided-replies) with separate output previews where supported.
- For a long run, [start a local collector](doc/bridge/OUTPUT.md#drain-a-long-stream-locally) before the test. Keep secrets out of captured output. [Private input](doc/bridge/SECRETS.md) is available for sensitive prompts.
- To build a client, see the [adapter reference](doc/ADAPTER-REFERENCE.md).

## License

[Apache License 2.0](LICENSE)

## Acknowledgments

Thank you to [@saog0721](https://github.com/saog0721) for funding the OpenAI API credits used during development and contributing improvements to VTB.

---

Built with Codex. Designed for humans. Claude is not officially supported.
