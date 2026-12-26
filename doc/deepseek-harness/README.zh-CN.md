# 在 DeepSeek Harness 中使用 VTB

[English](README.md) · **简体中文** · [项目首页](../README.zh-CN.md) · [适配器目录](../../agent-clients/deepseek-harness/) · [Skill 中文译文](SKILL.zh-CN.md)

DeepSeek Harness（DSH）通过本地插件加载一份 Skill 和名为 `vtb` 的 stdio MCP 客户端。桌面端会看到 `mcp__vtb__terminal_info` 等工具。适配器使用独立的 `dsh` 身份，每个对话单独使用一个 UUID。

[VTB 0.5.0 发布页](https://github.com/Prz1y/visible-terminal-bridge-for-agent-clients/releases/tag/v0.5.0)上的安装包和源码包都包含 [agent-clients/deepseek-harness](../../agent-clients/deepseek-harness/)，适配器使用 VTB 协议 3。

## 启动 Broker

准备好 Node.js 24 或 26、npm 和 DeepSeek Harness，打开一个没有加载 VTB 连接配置的操作者 PowerShell。使用源码时在仓库根目录运行，使用[安装包](../bridge/README.zh-CN.md#启动与安装)时进入 `<安装目录>/node_modules/visible-terminal-bridge/`。只有源码尚未安装依赖时才需要执行第一行。

```powershell
npm.cmd ci --prefix .\bridge
$bundle = (Resolve-Path .\agent-clients\deepseek-harness).Path
node "$bundle\start.mjs"
```

首次启动会建立独立的私有运行目录和托管授权。默认只能访问由这个客户端创建的会话，再次启动时复用原绑定。预期结果为 `status` 等于 `ready`、`protocol` 等于 `3`、`agent` 等于 `dsh`。这个 Broker 与 Codex、Antigravity 的实例分开运行。如果要接入已有会话，直接看[共用已有 Broker](#共用已有-broker)。

插件可以直接使用源码目录或安装包内的运行程序。放在 `<安装目录>/agent-clients/deepseek-harness/` 的独立副本也可以使用同一目录下的 `node_modules/visible-terminal-bridge/`。链接后保留目录，替换或卸载前先结束活动会话。不要把 `.local/`、凭据、缓存或会话输出复制到其他安装目录。

## 链接桌面插件

在 DeepSeek Harness 的插件管理界面添加 `$bundle` 指向的本地目录。也可以用 Windows 版自带的 CLI。下面的命令使用默认安装路径，目标是桌面端的 `desktop` 配置。

```powershell
$dsh = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
$link = $bundle.Replace('\', '/')
& $dsh plugin --profile desktop add --offline --ignore-scripts "@local/visible-terminal-bridge@link:$link"
```

插件链接指向包含 `package.json` 和 `cordis.patch.yml` 的目录。DSH 可能先启动一个短暂的 MCP 探测进程，再启动常驻进程。两者都使用现有绑定，只有操作者运行的 `start.mjs` 才能签发授权。

## 验证接入

在 DSH 新对话里，可以用下面这段只读指令检查连接。

> 使用 visible-terminal-bridge 技能，调用 `mcp__vtb__terminal_info` 和 `mcp__vtb__terminal_list`，只列出活动会话。返回版本、协议、Broker 实例、Agent 名称和会话数量。保留所有会话的当前状态。

将返回的 Broker 实例与启动结果对照。应看到 `0.5.0`、协议 3、`ready`、`dsh` 以及 `access.requireConversation: true`。新建的独立实例里可能还没有会话。

Windows 上可以让 DSH 用 `attach: true` 和新的创建操作 ID 打开一个可见的 PowerShell。窗口没出现时先检查 `view` 或 `attachError`。每个对话始终使用各自的 `conversationId`，申请控制权后先核对提示符再输入。人接管后，按 `Ctrl+]`，松开再按 `g` 交回控制权。[SSH 与硬件测试](../bridge/SIT.zh-CN.md) · [命令结果与日志](../bridge/CLIENTS.zh-CN.md#命令回执与引导应答)

## 共用已有 Broker

这一步可选。由目标 Broker 的本地操作者给 DSH 单独签发托管授权。在[首页演示](../README.zh-CN.md#在-windows-11-上试一次)的原始操作者窗口保留 `$cli` 和 `$session`，使用下面的命令取得绑定文件的本地路径。请妥善保管文件内容。

```powershell
$grant = node $cli grant --managed --name dsh --role agent --require-conversation --session $session.id --allow read --allow lease --allow input | ConvertFrom-Json
if ($LASTEXITCODE -or -not $grant.bindingFile) { throw 'Check operator and session access' }
$grant.bindingFile
```

另开一个没有加载 VTB 连接配置的 PowerShell，在仓库根目录运行下面的命令。提示出现时粘贴上一步的本地路径。

```powershell
$bundle = (Resolve-Path .\agent-clients\deepseek-harness).Path
$bindingFile = Read-Host 'Local DSH binding file path'
node "$bundle\start.mjs" --binding $bindingFile
```

切换后重新加载 DSH 插件。示例授权只覆盖指定会话，允许读屏、申请租约和输入。创建会话或增加权限需要操作者另行授权。[托管授权说明](../bridge/BINDINGS.zh-CN.md)

## 重启与断开

- 电脑重启后，运行 `node "$bundle\start.mjs"` 重新启动独立 Broker。外部 Broker 由其操作者维护。
- 绑定丢失或撤销后，需要由操作者提供新的有效绑定。遇到 `CONVERSATION_REQUIRED` 时，请在调用里带上当前对话原有的 UUID。
- 活动会话结束后，执行 `node "$bundle\start.mjs" --stop` 可以停止插件自己的 Broker。该命令只针对插件的独立运行目录。
