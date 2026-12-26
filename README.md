# Visible Terminal Bridge (VTB)

**VTB 0.5.0 · Protocol 3** · [简体中文](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Getting-Started-zh-CN) · [中文安装提示词](#让-agent-帮你安装) · [Install](#install-with-your-agent) · [Clients](#connect-an-agent) · [What’s new](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Release-Notes) · [Wiki](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation)

**VTB lets you and an AI agent take turns in the same live terminal.** Watch a command run, take the keyboard when the program needs a decision, then hand it back. Both of you see the result in the same shell, with its working directory and SSH connection intact.

For **system integration testing (SIT)** and hardware development, VTB can serve as a shared SSH and serial terminal. When a server reboots and SSH drops, a separate serial console can still show the boot sequence from firmware to kernel. Scroll back to check a POST message while the agent watches for the next one.

## Install with your agent

**Copy this prompt into your agent and ask it to install VTB for you.**

```text
Install Visible Terminal Bridge (VTB) 0.5.0 for the agent client I am using.
Release https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.0
Setup guides https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation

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

## 让 Agent 帮你安装

**把以下这份提示词输入给你的 Agent，让你的 Agent 帮你安装。**

```text
请帮我安装 Visible Terminal Bridge（VTB）0.5.0，并接入当前使用的 Agent 客户端。
官方发布页 https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.0
安装指南 https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation-zh-CN

先检查现有安装、Node.js、npm 和正在运行的会话。保留我的配置和活动终端，使用当前用户权限。
下载 visible-terminal-bridge-0.5.0.tgz 和 SHA256SUMS.txt，核对 SHA-256 后安装到独立目录。
按当前客户端选择安装包 agent-clients/ 下的 Codex、Antigravity 或 DeepSeek Harness 适配器。
按对应指南配置独立授权，保留人工优先接管。不要在聊天中输出凭据。若无法识别客户端，先问我。
启动 Broker，从当前客户端核对版本 0.5.0、协议 3 和 ready 状态。用临时本地终端验证输入和读屏，
只关闭你创建的测试会话。完成后告诉我安装位置、验证结果和是否需要重载客户端。
```

[Download 0.5.0](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.0) · [Manual installation and upgrades](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation) · [Windows demo](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Getting-Started#try-it-on-windows-11) · [Linux and macOS](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Terminal-Guide#unix-quick-start)

## Connect an agent

Both the install and source archives include [`agent-clients/`](agent-clients/). After npm installation, find the adapters under `<prefix>/node_modules/visible-terminal-bridge/agent-clients/`. Give each client its own grant and keep the host’s approvals and sandbox restrictions in place.

| Client | Adapter files | Guide |
| --- | --- | --- |
| Codex | [Skill and native terminal helper](agent-clients/codex/) | [Install and try a handoff](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Codex) |
| Google Antigravity | [Skill](agent-clients/antigravity/visible-terminal-bridge/) · [Example MCP configuration](agent-clients/antigravity/mcp_config.example.json) | [Configure stdio MCP](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Antigravity) |
| DeepSeek Harness (DSH) | [Local plugin, skill and MCP entry point](agent-clients/deepseek-harness/) | [Link the plugin and choose a broker](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/DeepSeek-Harness) |

Codex and Antigravity can connect to the same broker. DSH starts with a dedicated broker and can join an existing session with a separate grant. [Connect another agent](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Agent-Integration)

## Share the keyboard

![VTB session manager on Windows Terminal. Codex controls lab-output while build is available. Details show the selected session, process and task.](https://raw.githubusercontent.com/wiki/Prz1y/visible-terminal-bridge-for-agent-clients/images/session-manager.png)

Run `vtbtui` to browse sessions. In the example, the local operator started `lab-output` and Codex now controls it. Preview with the arrow keys, attach with `Enter` or watch with `V`. Previewing and scrolling back leave the current writer in control.

By default, typing takes control and sends the key to the program. At a boot menu, press `Ctrl+]`, release it, then press `t` to take over without sending a character. Use `Ctrl+] g` to hand back control and `Ctrl+] d` to detach. You can rejoin while the broker and program are running.

[Session manager](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Terminal-Guide#session-manager) · [Shortcuts and history](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Viewer) · [SSH, serial and BMC SOL](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/SIT) · [Command receipts](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/CLI-and-MCP) · [Save test logs](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Output)

## Protocol and connections

[VTB Protocol 3](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Protocol) defines session creation, screen reads and lease handoff. All three clients follow these rules. An agent calls an adapter via CLI or MCP. The adapter connects to the broker over a Windows named pipe, a Unix domain socket or an SSH relay.

Inside the shared terminal, `ssh`, a serial client or a SOL client connects to the device under test. An ordinary SSH server needs no VTB installation. [How it works](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/How-It-Works) · [Adapter reference](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Adapter-Reference) · [Read-only protocol example](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/blob/main/bridge/examples/observer.mjs)

VTB 0.5.0 requires Protocol 3. Protocol 2 is retired. Existing terminals cannot move to a new broker. [Plan your upgrade](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation#upgrading-to-050).

## License

[Apache License 2.0](LICENSE)

## Acknowledgments

Thank you to [@saog0721](https://github.com/saog0721) for funding the OpenAI API credits used during development and contributing improvements to VTB.

---

Built with Codex. Designed for humans. Claude is not officially supported.
