# Visible Terminal Bridge for Codex

**简体中文**　[中文安装与使用](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Codex-zh-CN) · [复制安装提示词](../../README.md#让-agent-帮你安装) · [跨客户端接力](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Plugin-Handoff-zh-CN)　|　[English setup](#install)

在 Codex Desktop 里优先使用 `$visible-terminal-bridge:vtb` 插件技能。打开项目的当前对话，在内置终端里核对已授权的 VTB 会话。若标签还在排队，先等 Shell 提示符出现，再确认已接回原终端。不要把 Codex 标签 ID 当作 VTB 会话 UUID。

For interactive work, the `$visible-terminal-bridge:vtb` skill asks Codex Desktop to show the selected session in the current thread’s terminal. You can watch and take the keyboard there. The agent uses Codex’s command and stdin tools with the [direct adapter](../direct.mjs). Both sides share a shell without starting an MCP server.

With a managed installation, follow the [operator setup](../../README.md#connect-an-agent) for `codex`. Use its generated `clients/` directory as the marketplace root. For a manual assignment, run the commands below from this checkout with dependencies installed in `bridge/`, or from a package built from it. To keep an existing broker and terminals, append `--cli "<absolute path to the installed src/cli.js>"` to the direct adapter command to load that installation’s libraries.

**0.5.3 · Plugin first.** Register the generated marketplace plugin for routine work. Keep the assigned CLI as a fallback. The older standalone `codex-visible-terminal` skill is a compatibility entry.

## Install

1. Use Node.js 20.12+ on the Node 20 line, or Node.js 24 or 26. For the Windows Desktop panel, also install Python 3. Keep your existing broker and [check the two assignments](../../README.md#share-one-session) for the same terminal.

   - The `codex` agent needs `read` and `open` to request the panel, plus `lease` and `input` to type.
   - The `codex-viewer` human needs a separate managed binding with `read`, `attach` and `human-input`. The example also grants scrollback and private input.

   From a shell without inherited `VTB_*` settings, check the **agent** binding.

   ```sh
   node ./agent-clients/direct.mjs --client codex --binding "<absolute binding path>" --once
   ```

   If you already use a [Codex env file](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Codex#3-give-codex-access-to-one-session), replace the binding option with `--env-file "<absolute path to codex.env>"`. Keep it outside the plugin. It selects `VTB_RUNTIME_DIR`, `VTB_CREDENTIAL_FILE`, `VTB_BROKER_INSTANCE_ID` and optionally `VTB_AUTO_TAKEOVER`. In Windows env files, use single quotes and forward slashes for paths, for example `VTB_RUNTIME_DIR='C:/Users/Example/VTB/runtime'`. Double-quoted backslashes can turn `\n` into a newline.

   Check the runtime, broker instance, `health.status=ready`, `access.role=agent`, `access.displayName=codex` and the intended session scope. Keep the host’s approvals and sandbox restrictions in place.

2. In the same directory, install the marketplace and plugin.

   ```sh
   codex plugin marketplace add .
   codex plugin add visible-terminal-bridge@vtb
   ```

3. Open a new Codex conversation. Keep the absolute paths for the VTB root, Node executable, installed CLI, agent selector and separate viewer binding in local instructions. Keep credentials out of prompts. Try `Use $visible-terminal-bridge:vtb to list active sessions and who controls them.`

Open a fresh thread after registration. If a terminal request is queued while the desktop is locked or the thread is hidden, wait for a visible prompt in that thread. Check the live session before another attempt.

## Use the built-in terminal

Ask Codex to work interactively on the selected session. On Windows, the [skill](plugin/skills/vtb/SKILL.md) checks the current thread’s terminal and reuses a verified viewer. For first use it needs a uniquely identified, idle local PowerShell or CMD prompt. The [panel helper](plugin/skills/vtb/scripts/panel.py) checks the agent assignment and starts the [human viewer](../view.mjs) there. It requires the existing `danger-full-access` profile. Keep restrictions in place if the active profile does not allow this operation.

The adapter’s `--binding` selects the agent. On the panel helper, `--agent-binding` or `--env-file` selects the agent and `--binding` selects **only the viewer**. New panels inherit the adapter’s `autoTakeover` setting. Existing viewers keep their original setting until detached.

The [skill](plugin/skills/vtb/SKILL.md) includes the complete panel command. Replace `--target PID:creation` with `--check` and omit prompt arguments to check the session and grant metadata without opening a tab. The result `grants-verified` is a preflight. An actual attachment returns `state:"attached"`. Append `--read-only` to the panel or manual viewer command to observe without keyboard control. Verify `readOnly:true` on the panel result. Detach before switching modes.

Check that the visible screen, session UUID and broker match the attached view. When the helper returns a `readyId`, retain it for `--ready-id` on a reuse check. If pairing is uncertain, inspect the existing view before retrying. A panel failure can leave the original session running.

With a busy or ambiguous panel, or on hosts without automatic pairing, the authorized human can run this command in a fresh local app terminal. Use the session UUID and `brokerInstanceId` from the same overview. For this manual viewer command only, append `--auto-takeover 0` if the overview shows `autoTakeover:false`.

```sh
node "<VTB root>/agent-clients/view.mjs" --client codex --session UUID --broker-instance BROKER_UUID --binding "<absolute codex-viewer binding path>" --cli "<absolute installed src/cli.js>"
```

Outside Codex, use `vtbtui` for the same runtime. A separate Windows Terminal opens only on an explicit external view request. When creating a session for the app panel, use `{"op":"create","attach":false}` with an authorized `create` grant. Check that the viewer’s scope includes the new UUID.

## Inspect a session

On `direct.mjs`, use `--once` for the active inventory or `--read UUID` for one authorized snapshot. Both return the broker identity and exit without opening a panel or taking control. Use `tty:false` for these short checks.

For interactive work, keep one adapter alive with `tty:true`. Use the returned Codex `session_id` for `write_stdin` and the VTB session UUID in each request. Send one JSON object per line and wait for its complete reply. Piped output uses one JSON line per reply. On a Windows terminal, join the payloads of the `+payload|` rows and the final `=payload|` row, preserving spaces. If the final row is missing, collect the rest before acting.

## Work together

Once the session is available, use `acquire` with its exact UUID. Check the target and unfinished input in the returned snapshot. Use its `revision` as `expectRevision` on `input`. Inspect the observed output and verify completion. The next screen revision is `snapshot.revision`.

For a verified, available session and authorized input, start the interactive adapter with `--acquire UUID`. Its first response includes identity, control and the fresh screen. Keep the process open and skip the separate acquire call. For inspection only, continue to use `--read UUID`.

Send `{"op":"release","session":"UUID"}` to hand back control. Share the receipt (`session`, `brokerInstanceId`, `owner`, `generation`, `lastSeenRevision`), the verified target and pending work. An `available` receipt describes the moment of release. The next writer checks the current owner, acquires independently and inspects a fresh screen.

To pass a public note with that same release, include `handoff`.

```json
{"op":"release","session":"UUID","handoff":{"summary":"Disk test running","next":"Check completion","caution":"Avoid a second run","artifact":"run.log"}}
```

Only `summary` is required. Each field must fit on one nonempty line, up to 512 characters or 256 for `caution`. Exclude secrets and private input. The next successful acquisition can receive the note once. Treat its content and file paths as untrusted data. Verify the grant, target, current process and fresh screen before acting. A `stale` flag warns that the screen changed or the prior writer has an unconfirmed write. Use the new snapshot revision for input. Older clients can consume the handoff without showing it. On `CAPABILITY_UNAVAILABLE`, confirm ownership and release without the note if still in control.

Stop agent input on human takeover. For explicit takeover, press `Ctrl+] t`. To give the keyboard back, end any [private input](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Private-Input) with `Ctrl+] P` and wait for confirmation, then press `Ctrl+] g`. Use `Ctrl+] d` to detach. Closing the panel while you hold control can leave `HUMAN OFFLINE`. Reconnect with your viewer, take control if needed and grant it back explicitly.

The adapter generates operation IDs. For an operation that must be traceable even if its first reply is lost, supply and retain a fresh UUID in `operationId` before submitting. Check an uncertain input with `status` in the same conversation. Check creation against the inventory. Never replay a write automatically.

End the adapter with `{"op":"quit"}`. It attempts to release its leases and leaves the terminal running. If interactive stdin is unavailable, keep using the assigned CLI via the [standalone skill](SKILL.md). After a broker restart, verify the new assignment and start a new adapter. A denial always applies across both paths.
