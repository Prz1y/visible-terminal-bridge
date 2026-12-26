# VTB 更新说明

[English](CHANGELOG.md) · **简体中文** · [终端操作指南](README.zh-CN.md) · [安装与升级](RELEASE.zh-CN.md)

## 0.5.0

从 0.4.0 升级后，最明显的变化是**可以在终端里管理多个会话，Agent 也能拿到单条命令的执行结果**。比如做服务器重启测试时，你可以在串口会话里看开机输出，Agent 在另一个会话里检查 SSH。等系统重新上线，Agent 可以报告某条检查命令的结果，把完整日志留在本机。

### 升级前

**0.5.0 仅支持协议 3，协议 2 已停用。** Broker、CLI、终端视图、MCP 适配器和使用中的 VTB 远程中继需要一起升级。只支持协议 2 的客户端会收到 `UNSUPPORTED_VERSION`。普通 SSH 测试机无需安装或升级 VTB。

运行中的终端无法迁移到新 Broker。请先保存需要的输出，用原客户端完成任务并结束会话。如果旧环境仍在使用，可以把 0.5.0 装在独立目录，并为它指定新的运行目录。[查看升级步骤](RELEASE.zh-CN.md#升级到-050)

### 终端操作

| 变化 | 怎么用 |
| --- | --- |
| [会话管理器](README.zh-CN.md#会话管理器) | 运行 `vtbtui`，或在仓库根目录运行 `node bridge/src/tui.js`。方向键切换预览，`Enter` 进入会话，`V` 只读旁观。预览不会抢控制权，也不会改变终端尺寸。 |
| 会话详情 | 按 `D` 查看创建者、当前控制者以及创建时填写的目标和任务。切换登录主机后，标签不会自动更新，输入前仍要核对现场。 |
| [创建时打开窗口](VIEWER.zh-CN.md#创建时自动打开视图) | Windows 上用 `new --attach` 可以同时打开窗口或标签页。开窗失败时，Shell 可能已经启动。用返回的会话 ID 重新打开即可。 |
| [程序退出后回看](VIEWER.zh-CN.md#退出后保留视图) | `--hold-on-exit onError` 在异常退出时保留最后一屏，`always` 在每次自然退出后都保留。可以只读回看和复制。由 VTB 打开的窗口默认仍为 `never`。 |
| 关闭前确认 | 在 `vtbtui` 中，`K` 结束运行中的会话，`F` 移除已结束的会话记录，两者都会要求确认目标。只想离开窗口时用 `Ctrl+] d`。 |

### 与 Agent 协作

0.5.0 安装包和源码包的 `agent-clients/` 目录均包含 Codex、Antigravity 和 DeepSeek Harness 三套适配器。可以把[项目首页的安装提示词](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/blob/v0.5.0/doc/README.zh-CN.md#让-agent-帮你安装)复制给 Agent，由它完成安装。

- **确认命令有没有跑完。** 有 `history` 权限时，可以用 [`line --capture` 或 `terminal_input.capture`](CLIENTS.zh-CN.md#采集前台命令)采集受支持的前台命令。先看 `state`，再看 `exitCode` 或 `succeeded`。标准输出和错误输出各返回最多 2 KiB 的预览。完整日志保存在运行适配器的电脑上，是否收齐单独看 `logsComplete`。
- **按 Shell 选择采集方式。** 支持 Bash 5 及以上、Windows PowerShell 5.1、PowerShell 7 和 CMD，各自有命令限制。在本地 SSH 终端里采集远端 Bash 命令时，`ssh-bash` 还需要一个指向同一主机、同一账号的已授权 SFTP 别名。普通 SSH 交互不需要配置 SFTP。
- **申请控制权时一并读屏。** 用 `acquire --include-snapshot` 或 MCP 的 `includeSnapshot: true` 可以在取得租约时读到当前画面。先看上一位操作者有没有留下半条命令，再决定下一步。提示文字被终端自动折行后仍可匹配，`settleQuietMs` 还能在匹配后等提示符显示完整。
- **按预设顺序应答。** [引导应答](CLIENTS.zh-CN.md#按预期提示依次应答)默认关闭。本地操作者按 `D` 再按 `G`，只对选中的会话开启。本地 MCP 客户端提供预期提示和答案。提示不符、私密状态改变或人类接管时，后续应答会停止。

### 性能与修复

- 每个 MCP 适配器最多复用 8 条已认证连接，取消一个请求不会中断其他连接。在 [Windows 11 本机基准测试](CLIENTS.zh-CN.md#rpc-延迟测量)中，申请租约、读屏、发送并观察、释放租约这四步的中位耗时从 1,358 毫秒降至 10.7 毫秒。对照组是引入连接池前后的两个协议 3 构建（`d81d507` 和 `968767c`），每组 10 次，不含模型推理、网络和测试机执行耗时。
- 修复了 Windows Terminal 标准 16 色高亮显示异常，改进了窗口定位和冷启动时的置前检查。Windows 仍可能拒绝切换前台。
- 切换会话预览时会保留尚未处理的私密状态变化。判断屏幕静默前会考虑仍在等待解析的输出。Unix 正常退出时返回的信号值 0 不再误触发 `onError`。

### SSH 与硬件测试

新增的 [SIT 实操指南](SIT.zh-CN.md)覆盖 SSH、UART、BMC 串口重定向（SOL）和无板卡软件回环。串口或 SOL 客户端负责连接设备。交互式控制台用[持续日志导出](OUTPUT.zh-CN.md#连续保存到本地)保留现场，采集到的 PTY 输出仍是合流的。

[查看相对 0.4.0 的实现差异](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/compare/v0.4.0...v0.5.0)
