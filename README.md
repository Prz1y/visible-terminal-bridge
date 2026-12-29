# Visible Terminal Bridge (VTB)

**[简体中文](#简体中文) · [English](#english)**　[下载 v0.5.3](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.3) · [中文安装提示词](#让-agent-帮你安装) · [手动安装](#手动安装与插件注册) · [中文 Wiki](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation-zh-CN) · [English Wiki](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation)

## 简体中文

**VTB 让你和 AI Agent 轮流操作同一个终端。** 例如，让 Codex 登录测试机并开始采集，在出现提示时由你接管，再让另一个获准的 Agent 接着做。工作目录、运行中的进程和 SSH 登录都留在原来的会话里。

**0.5.3 优先使用插件。** 三个客户端都可以直连同一个本机终端服务（Broker），无需配置 VTB MCP 服务。离开客户端时运行 `vtbtui`。脚本和备用接入可以继续用 CLI。

| 使用位置 | 从哪里进入 | 在哪里查看 |
| --- | --- | --- |
| [Codex Desktop](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Codex-zh-CN) | 插件技能 `$visible-terminal-bridge:vtb` | Windows 当前对话的内置终端 |
| [Antigravity](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Antigravity-zh-CN) | 插件技能 `vtb` | Windows 前台软件工程对话的 Terminal 标签 |
| [DeepSeek Harness](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/DeepSeek-Harness-zh-CN) | 插件注册的 20 个 `vtb_*` 原生工具 | 本地主对话右侧的 VTB 标签 |
| [独立使用](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/TUI-zh-CN) | `vtbtui` | 会话列表、只读旁观和人工接管 |
| [脚本或其他客户端](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/CLI-and-MCP-zh-CN) | 已授权的 VTB CLI | 命令行输出。已有的 stdio MCP 接入仍可使用 |

### 让 Agent 帮你安装

把下面整段复制到要使用 VTB 的客户端。已有安装时，先看[升级和迁移](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation-zh-CN#升级到-053)。正在运行的终端不能搬到另一个 Broker。

```text
请为当前客户端安装或检查 Visible Terminal Bridge（VTB）0.5.3，优先使用插件。
发布页 https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.3
中文指南 https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation-zh-CN

先确认当前客户端是 Codex、Antigravity 还是 DeepSeek Harness。
检查已有安装、插件、Broker 和活动会话。保留已有任务、授权和无关配置。
如果已经接入，先验证并复用；不要重复安装或另外启动一个 Broker。
全新安装时，用普通用户账号从正式发布页取得 manage.mjs、
visible-terminal-bridge-0.5.3.tgz 和 SHA256SUMS.txt，核对前两个文件的 SHA-256。
使用安装管理器，给当前客户端的 Agent 和人工查看器分别授权。
先预览授权范围，默认只开放一个获准的会话。在客户端注册生成的插件，无需添加 VTB MCP。
核对版本 0.5.3、协议 3、ready 状态和两个身份。在获准的本地练习终端显示进程号，
关闭视图后接回同一会话，核对进程号。告知安装目录、vtbtui 入口和是否需要重载。
不在聊天中显示凭据，不停止已有终端，不重复发送结果不明确的输入。
```

### 手动安装与插件注册

以下是 Windows 全新安装示例。默认只给 Codex 开放一个本地练习终端。要让三端接力，请在第一次预览授权时就选好三个客户端。

<details>
<summary><b>展开 PowerShell 步骤</b>　下载、校验、安装和注册</summary>

用普通用户账号，把 [manage.mjs](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/download/v0.5.3/manage.mjs)、[visible-terminal-bridge-0.5.3.tgz](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/download/v0.5.3/visible-terminal-bridge-0.5.3.tgz) 和 [SHA256SUMS.txt](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/download/v0.5.3/SHA256SUMS.txt) 放在同一下载目录。使用带 npm 的 Node.js 20.12+（20 系列）、24 或 26。选择一个新的本机私有安装目录，下载文件放在目录外。

**第一步　校验文件并启动 Broker**

在下载目录打开普通 PowerShell，确保没有继承 `VTB_*` 连接设置。以下步骤在同一个窗口执行。任何一步报错时，先检查当前状态。

```powershell
$root = Join-Path $env:LOCALAPPDATA 'VTB-managed'
$archive = 'visible-terminal-bridge-0.5.3.tgz'
$checks = Get-Content -LiteralPath .\SHA256SUMS.txt -ErrorAction Stop
foreach ($name in @('manage.mjs', $archive)) {
    $hash = (Get-FileHash -LiteralPath $name -Algorithm SHA256 -ErrorAction Stop).Hash
    if ($checks -notcontains "$hash  $name") { throw "Checksum mismatch for $name" }
    if ($name -eq $archive) { $archiveHash = $hash }
}
node .\manage.mjs install $archive --root $root --sha256 $archiveHash
if ($LASTEXITCODE) { throw 'Installation failed' }
$manager = Join-Path $root 'manage.mjs'
node $manager cli --root $root -- start
if ($LASTEXITCODE) { throw 'Check the broker before continuing' }
node $manager status --root $root
```

**第二步　选择要共享的终端和客户端**

先启动一次相应客户端，完成配置初始化。自动注册需要 Python 3.11 及以上和客户端的官方 CLI。Antigravity 的 Windows 面板还需要 `pywinauto`、`pywin32`。注册 DSH 前，请在任务结束后完整退出 DSH。

下方 `$clients` 可填 `'codex'`、`'antigravity'`、`'dsh'`，或 `'codex,antigravity,dsh'`。只选择已安装的客户端。已有获准的终端时，运行 `node $manager cli --root $root -- list --status active`，将完整 UUID 赋给 `$id`，跳过下面创建会话的三行。

```powershell
$session = node $manager cli --root $root -- new --name first-handoff --capture-output --no-attach | ConvertFrom-Json
if ($LASTEXITCODE -or !$session.id) { throw 'Inspect the session list before retrying' }
$id = $session.id
Write-Output $id
$clients = 'codex'
node $manager clients --root $root -- setup --clients $clients --session $id
```

**第三步　核对授权，再预览注册**

核对终端 UUID 和客户端名称。每个客户端分别使用 Agent 身份和人工查看器身份。三端共用一个终端需要六份独立授权。

```powershell
node $manager clients --root $root -- setup --clients $clients --session $id --apply
if ($LASTEXITCODE) { throw 'Check the assignments' }
node $manager clients --root $root -- doctor
if ($LASTEXITCODE) { throw 'Inspect the client identities' }
node $manager clients --root $root -- register
```

**第四步　注册插件，打开会话列表**

先核对客户端路径。注册后，在 Codex 或 Antigravity 打开新对话，重新启动所选的 DSH。`doctor --hosts` 检查本机注册状态，后面还要在应用中核对实际终端。

```powershell
node $manager clients --root $root -- register --apply
if ($LASTEXITCODE) { throw 'Inspect host registration before retrying' }
node $manager clients --root $root -- doctor --hosts
if ($LASTEXITCODE) { throw 'Check host registration' }
& "$root\vtbtui.cmd"
```

单会话授权只覆盖选定的 UUID。个人专用 Broker 如需覆盖当前和未来的所有终端，可在预览和应用时用 `--all-sessions` 替换 `--session $id`。仅在确需创建和管理终端时加 `--manage-sessions`。`--secret-use` 还要求会话管理权限，供 Codex 或 Antigravity 使用一次性的环境变量引用。不要把操作员凭据交给 Agent。

[安装、升级与回滚](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation-zh-CN) · [管理器命令](bridge/scripts/Management.md) · [其他系统的安装方式](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Terminal-Guide-zh-CN)

</details>

### 第一次接管和交还

1. 在 `vtbtui` 中选中练习终端 `first-handoff`，按 `D` 查看完整 UUID。名称只用来找会话。若短命令尚未加入 PATH，在安装时的 PowerShell 里运行 `& "$root\vtbtui.cmd"`。
2. 请 Agent 在客户端内打开这个 UUID，在空闲的练习 PowerShell 运行 `Write-Output ('VTB_' + $PID)`，报告结果并释放控制权。
3. 在 `vtbtui` 按 `V` 可只读旁观。要输入，先回到列表并按回车进入交互视图。按 `Ctrl+]`，松开后按 `t` 接管，再执行一次上面的命令。两次的进程号应该相同。
4. 按 `Ctrl+]` 后按 `g` 交还，按 `Ctrl+]` 后按 `d` 分离。关闭标签后用同一 UUID 接回。**继续练习时不要输入 `exit`**，它会结束 Shell。

在交互视图直接打字，默认会接管并把第一个按键发给程序。遇到启动菜单或敏感提示时，先显式接管。输入密码前开启私密输入，交还前先结束私密输入。如果状态显示 `HUMAN OFFLINE`，请由获准的人工查看器接回、接管再交还。

| 遇到的情况 | 怎么处理 |
| --- | --- |
| Codex 终端显示 `queued`，没有提示符 | 让当前对话可见，等桌面解锁和 Shell 启动。不要重复登录 SSH |
| Antigravity 找不到终端入口 | 选择已有的空闲软件工程对话并保持前台。状态栏显示 `Ctrl+Shift+F12` 时用它作前缀 |
| DSH 想接回已有终端 | 在本地主对话侧栏选“连接 VTB 终端”，输入完整 UUID，再选“打开”或“只读查看”。默认 `workspace-write + ask` 可用 |
| DSH 升级后仍显示旧界面 | 等待当前任务结束，完整退出应用再重开。仅关闭到托盘可能继续使用旧插件 |

![VTB 会话管理器。选中 lab-output 后可以查看当前控制者、进程号和任务信息。](https://raw.githubusercontent.com/wiki/Prz1y/visible-terminal-bridge-for-agent-clients/images/session-manager.png)

[三客户端接力练习](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Plugin-Handoff-zh-CN) · [如何调整 Agent 的工作](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Directing-Agents-zh-CN) · [快捷键和历史记录](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Viewer-zh-CN) · [故障排查](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Troubleshooting-zh-CN)

### Agent 之间如何交接

上一位 Agent 释放控制权时可以留一条简短备注，包含进度、下一步、注意事项和结果路径。不要写入密码、令牌或私密输出。下面是 Direct 适配器的请求示例，把 `UUID` 替换为已核对的会话标识。

```json
{"op":"release","session":"UUID","handoff":{"summary":"Capture started once","next":"Check the exit marker","caution":"Do not restart","artifact":"logs/run-42.log"}}
```

下一位 Agent 用 `--read UUID` 只读观察，或对已确认且可写的会话用 `--acquire UUID` 一次获取身份、控制权和最新画面。DSH 使用 `vtb_release` 和 `vtb_acquire`。CLI 使用 `release UUID --handoff-stdin` 和 `acquire UUID --agent NAME --include-handoff`。

备注只在内存里保留一次交接。人工接管或另一次成功获取控制权后，备注可能已被清除。检查 `handoff.from`、`at` 和 `stale`，再对照最新画面和命令回执。`submitted` 表示输入已提交，命令结果还需单独确认。缺少 `release.handoff` 能力的 Broker 会拒绝附带备注的释放请求并保留原租约。

### 查看任务进度与日志

在列表中按 `D` 看当前控制者、最近输出、恢复窗口和可见进度。`list`、`read`、`acquire` 可加 `--activity`。进度来自屏幕上的计数或 fio 输出，显示 100% 仍需核对实际退出结果。

对于用 `C` 或 `new --capture-output` 创建的非私密会话，在原操作员 PowerShell 执行以下命令。最后一条会持续写到新文件，建议在长任务开始前启动。

```powershell
node $manager cli --root $root -- read $id --activity
node $manager cli --root $root -- output $id --tail 4096
node $manager cli --root $root -- output $id --save .\run.vt --follow
```

终端内存只保留最近 16 MiB。`--tail` 接受 4 到 262144 字节，返回完整的 UTF-8 字符。检查 `gap` 和 `first` 判断是否丢失过输出。结束私密输入会清除跨越隐私边界的缓冲内容。[保存日志](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Output-zh-CN) · [查看命令回执](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/CLI-and-MCP-zh-CN)

### 连接方式和开发参考

[协议 3](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Protocol-zh-CN) 通过 Windows 命名管道或 Unix 域套接字连接本机 Broker。CLI 和兼容的 MCP 适配器还支持 [SSH 中继](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/SSH-Relay-zh-CN)。如果只是在共享终端中运行普通 SSH，目标服务器无需安装 VTB。做服务器测试时，可以另开会话观察串口或 BMC SOL。参见 [SIT 实操](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/SIT-zh-CN)。

从源码衡量调用开销时，在 `bridge/` 下执行 `npm ci`，再运行 `npm run bench:adapters -- --rounds 5 --fast-acquire`。加 `--tokens` 可使用本机已缓存 `o200k_base` 词表的 Python tiktoken。测试范围是适配器的本地调用，不含模型、桌面渲染或远端网络等待。

[工作原理](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/How-It-Works-zh-CN) · [适配器参考](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Adapter-Reference-zh-CN) · [Apache 2.0 许可证](LICENSE) · [返回顶部](#visible-terminal-bridge-vtb)

感谢 [@saog0721](https://github.com/saog0721) 资助开发期间的 OpenAI API 额度并参与改进。Claude 暂无官方支持。

---

## English

[简体中文](#简体中文) · [Download v0.5.3](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.3) · [Install](#install-with-your-agent) · [Upgrade](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation#upgrading-to-053) · [What changed](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Release-Notes#053) · [All guides](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation)

**VTB 0.5.3 is plugin-first.** Watch a command run in its terminal, take the keyboard when a decision comes up, then hand it back. Another authorized client can pick up the same working directory, running process and SSH login while the broker and session stay alive.

| Where you work | Recommended entry point | What opens |
| --- | --- | --- |
| [Codex Desktop](agent-clients/codex/README.md) | `$visible-terminal-bridge:vtb` plugin skill and Direct adapter | The current Windows thread’s terminal |
| [Google Antigravity](agent-clients/antigravity/README.md) | `vtb` plugin skill and Direct adapter | A Terminal tab in the foreground Software Engineering conversation on Windows |
| [DeepSeek Harness](agent-clients/deepseek-harness/README.md) | 20 native `vtb_*` tools | A VTB sidebar tab in a configured local main chat |
| Outside these clients | `vtbtui` | A session picker for watching, taking over and handing back |
| Scripts or a client without plugin support | The assigned VTB CLI | Scriptable operations on the same broker |

**No VTB MCP server is required for these plugins.** The [stdio MCP adapter](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/CLI-and-MCP) remains available for existing integrations. Keep the host’s approvals and permission profile in place.

## Install with your agent

Copy this request into the client you want to set up. For an existing installation, [review the upgrade path](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation#upgrading-to-053) first. Live terminals stay on their original broker.

```text
Install or check Visible Terminal Bridge (VTB) 0.5.3 for this client. Prefer the plugin.
Release https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.3
Guide https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Documentation

Identify this client as Codex, Antigravity or DeepSeek Harness. Inspect the existing
installation, registered plugins, broker and live sessions. Preserve other settings,
grants and running tasks. Verify and reuse a working setup before creating anything.
For a fresh install, use a regular local account. Download manage.mjs,
visible-terminal-bridge-0.5.3.tgz and SHA256SUMS.txt from the official release.
Verify both SHA-256 digests. Use the installation manager. Preview the scope for
one authorized session and assign separate agent and human viewer identities.
Register the generated client plugin. No VTB MCP server is required.
Verify version 0.5.3, Protocol 3, ready status and both identities. Display the PID
in a disposable local shell and rejoin the same session after closing its view.
Report the PID check, install path, vtbtui launcher and any required reload.
Keep credentials out of chat. Preserve active sessions and never replay uncertain input.
```

## Connect an agent

The example authorizes one local practice terminal for Codex. To share it across clients, select all intended clients before the first setup. See [the handoff walkthrough](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Plugin-Handoff).

<details>
<summary><b>PowerShell setup</b>　Download, verify, install and register</summary>

For a **new Windows installation**, download [manage.mjs](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/download/v0.5.3/manage.mjs), [visible-terminal-bridge-0.5.3.tgz](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/download/v0.5.3/visible-terminal-bridge-0.5.3.tgz) and [SHA256SUMS.txt](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/download/v0.5.3/SHA256SUMS.txt) from the trusted release into one directory. Open a normal PowerShell there. Use Node.js 20.12+ on the Node 20 line, or Node 24 or 26, with npm. Choose an empty private directory with a physical parent. Keep the downloaded files outside it.

### Managed operator setup

```powershell
$root = Join-Path $env:LOCALAPPDATA 'VTB-managed'
$archive = 'visible-terminal-bridge-0.5.3.tgz'
$checks = Get-Content -LiteralPath .\SHA256SUMS.txt -ErrorAction Stop
foreach ($name in @('manage.mjs', $archive)) {
    $hash = (Get-FileHash -LiteralPath $name -Algorithm SHA256 -ErrorAction Stop).Hash
    if ($checks -notcontains "$hash  $name") { throw "Checksum mismatch for $name" }
    if ($name -eq $archive) { $archiveHash = $hash }
}
node .\manage.mjs install $archive --root $root --sha256 $archiveHash
if ($LASTEXITCODE) { throw 'Installation failed' }
$manager = Join-Path $root 'manage.mjs'
node $manager cli --root $root -- start
if ($LASTEXITCODE) { throw 'Check the broker before continuing' }
node $manager status --root $root
```

The host registration commands below use Python 3.11+ and each selected host’s official CLI. Initialize that client’s profile first. On Windows the Antigravity panel helper also needs `pywinauto` and `pywin32`. Finish pending DSH work and fully quit DSH before registering its local plugin.

### Share one session

In the same operator shell, create a disposable local terminal with output capture. To share an existing terminal, use `node $manager cli --root $root -- list --status active` and set `$id` to its full UUID instead of creating one. Choose `codex`, `antigravity`, `dsh` or a comma-separated list such as `'codex,antigravity,dsh'`. Only include clients you have installed. When using an existing session, skip the first three lines of this example.

```powershell
$session = node $manager cli --root $root -- new --name first-handoff --capture-output --no-attach | ConvertFrom-Json
if ($LASTEXITCODE -or !$session.id) { throw 'Inspect the session list before retrying' }
$id = $session.id
Write-Output $id
$clients = 'codex'
node $manager clients --root $root -- setup --clients $clients --session $id
```

Review the session and roles. Each client gets its own agent and human viewer identities. Apply that scope, check the bindings and preview registration.

```powershell
node $manager clients --root $root -- setup --clients $clients --session $id --apply
if ($LASTEXITCODE) { throw 'Check the assignments' }
node $manager clients --root $root -- doctor
if ($LASTEXITCODE) { throw 'Inspect the client identities' }
node $manager clients --root $root -- register
```

After checking the host names and paths, register the plugins and open the session picker.

```powershell
node $manager clients --root $root -- register --apply
if ($LASTEXITCODE) { throw 'Inspect host registration before retrying' }
node $manager clients --root $root -- doctor --hosts
if ($LASTEXITCODE) { throw 'Check host registration' }
& "$root\vtbtui.cmd"
```

</details>

Open a fresh conversation in Codex or Antigravity. Start DSH again if you selected it. Ask the agent to show the assigned session, read the prompt and run `Write-Output ('VTB_' + $PID)` in the idle demo PowerShell. Release control and rejoin by UUID. Confirm the same marker and PID. Closing a tab detaches its view. Exiting the shell ends the session.

- **Codex** needs a visible thread and a uniquely matched idle shell. If a tab is queued, wait for the shell prompt. A Codex terminal ID and a VTB UUID identify different things.
- **Antigravity** needs the intended conversation in the foreground. A blank draft can lack the Terminal control. Open an existing idle conversation in the right workspace.
- **DSH** on Windows with `workspace-write` and `ask` can use **Connect to VTB** in the sidebar. Paste the full UUID and choose **Open** or **View only**. If the old UI remains after upgrading, quit the idle app completely and reopen it.
- **Outside the apps**, use the generated `vtbtui` launcher. The Windows example uses its full path. Add the install directory to your own PATH to type just `vtbtui`. Confirm the runtime if you have multiple installs.

A single-session grant covers only the selected UUID. For a dedicated personal broker, `--all-sessions` covers existing and future sessions. Add `--manage-sessions` only when the agent should create, focus, close and forget terminals. Add `--secret-use` to that management scope only when Codex or Antigravity needs one-time environment references. Never give an agent the operator credentials.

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

VTB 0.5.3 requires Protocol 3. Protocol 2 is retired. Existing terminals cannot move to a new broker. [Plan your upgrade](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/wiki/Installation).

## License

[Apache License 2.0](LICENSE)

## Acknowledgments

Thank you to [@saog0721](https://github.com/saog0721) for funding the OpenAI API credits used during development and contributing improvements to VTB.

---

Built with Codex. Designed for humans. Claude is not officially supported.

[Back to top](#visible-terminal-bridge-vtb) · [简体中文](#简体中文)
