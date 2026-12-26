# VTB release notes

**English** · [简体中文](CHANGELOG.zh-CN.md) · [Bridge guide](README.md) · [Installation and upgrades](RELEASE.md)

## 0.5.0

The main changes since 0.4.0 are a terminal session manager and command results that agents can check. For example, you can watch a server reboot on a serial console while an agent checks SSH in another session. When SSH returns, the agent can report the result of a specific command and leave the full logs on your computer.

### Before upgrading

**0.5.0 requires Protocol 3. Protocol 2 is retired.** Upgrade the broker, CLI, viewers, MCP adapters and any remote VTB relay together. A Protocol 2 client receives `UNSUPPORTED_VERSION`. An ordinary SSH server needs no VTB upgrade.

Existing terminals cannot move to a new broker. Save the output you need and finish those sessions with the old client. To try 0.5.0 alongside an active installation, use a separate installation directory and runtime. [Upgrade steps](RELEASE.md#upgrading-to-050)

### Working in a terminal

| Change | How to use it |
| --- | --- |
| [Session manager](README.md#session-manager) | Run `vtbtui` or `node bridge/src/tui.js` from the repository root. Preview a session with the arrow keys, attach with `Enter` or watch with `V`. Previewing leaves the terminal size and input owner unchanged. |
| Session details | Press `D` to see who started the session, who has control, and the target and task declared at creation. Check the live host before typing. The labels stay the same if you change hosts. |
| [Create and open together](VIEWER.md#create-and-open-together) | On Windows, `new --attach` can open a window or a tab. A failed window launch can still leave a working shell. Use the returned session ID to reopen it. |
| [Review after exit](VIEWER.md#hold-on-exit) | Use `--hold-on-exit onError` to keep a failed program’s final screen, or `always` for every natural exit. Scroll and copy in the read-only view. The default remains `never` for managed windows. |
| Confirm before closing | In `vtbtui`, `K` ends a running session and `F` forgets an ended one. Both ask you to confirm the target. `Ctrl+] d` detaches just the view. |

### Working with an agent

Both 0.5.0 archives include `agent-clients/` for Codex, Antigravity and DeepSeek Harness. The [project README](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/blob/v0.5.0/README.md#install-with-your-agent) includes a prompt you can paste into your agent to install VTB.

- **Check a command result.** With `history` permission, use [`line --capture` or `terminal_input.capture`](CLIENTS.md#capture-a-foreground-command) for a supported foreground command. Check `state`, then `exitCode` or `succeeded`. The reply includes up to 2 KiB per stream. Check `logsComplete` separately. Full logs stay on the adapter host.
- **Choose the shell.** Capture supports Bash 5+, Windows PowerShell 5.1, PowerShell 7 and CMD, subject to each shell’s command restrictions. For a remote Bash prompt in a local SSH terminal, `ssh-bash` also needs an authorized SFTP alias for that same host and account. Ordinary interactive SSH needs no SFTP configuration.
- **Inspect a handoff in one call.** `acquire --include-snapshot` or MCP `includeSnapshot: true` returns the current screen with the lease. Inspect unfinished input before sending anything. Text matching now follows soft wraps. `settleQuietMs` lets an agent wait briefly for a prompt to finish drawing after a match.
- **Answer known prompts.** [Guided replies](CLIENTS.md#answer-a-fixed-set-of-prompts) are off by default. A local operator can enable them for one session with `D` then `G`. A local MCP client supplies the expected prompts and answers. Unexpected prompts, a change in privacy or a human takeover stop further replies.

### Performance and fixes

- Each MCP adapter can reuse up to eight authenticated connections. Cancelling a call leaves unrelated connections available. In a [Windows 11 benchmark](CLIENTS.md#rpc-latency-measurements), median time to acquire, read, send with observation and release fell from 1,358 ms to 10.7 ms. This compared two Protocol 3 builds before and after pooling (`d81d507` and `968767c`), ten local samples each. Model, network and test-host latency were outside the measurement.
- Windows Terminal renders standard 16-color highlights correctly. Window discovery and cold-start focus checks also improved. Windows can still decline a foreground request.
- Switching previews now respects pending privacy changes. Quiet waits account for output queued for parsing. A normal Unix exit with signal zero no longer triggers `onError`.

### SSH and hardware testing

The [SIT guide](SIT.md) covers SSH, UART, BMC Serial over LAN and a software loopback exercise. Your serial or SOL client manages the connection. Use [continuous output export](OUTPUT.md#drain-a-long-stream-locally) for an interactive console. Its PTY output is merged, even when individual shell commands support separate capture.

[Compare the implementation with 0.4.0](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/compare/v0.4.0...v0.5.0)
