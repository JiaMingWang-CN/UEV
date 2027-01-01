# 在 DeepSeek Harness（dsh）中使用 uev

`uev-dsh` 是 DeepSeek Harness 原生 Host bundle（`engines.dsh`：`^0.4.1-alpha.1`）。它与 Claude Code、Antigravity 适配器共用 `hooks/core.cjs`、`hooks/policy.cjs` 和 `skills/verify/scripts/check.cjs`；技能设计、TAP 验收规则和共享状态限制见 [../README.md](../README.md)。

## 安装

在当前 profile 中打开 **Plugins** → **Add plugin**，选择本仓库目录（或 `uev-dsh-<version>.zip` 解压后的目录）。在拥有插件管理工具的会话里，也可调用 `plugin_manager`，把 `action` 设为 `"install_bundle"`、`target` 设为该目录。

本地目录安装会让 profile 链接到这个包（`source: link:<该目录>`）：移动或删除该目录会使已安装插件失效。bundle 安装名为 `uev-dsh`；新开会话即可加载。停用 `uev-dsh` 会移除它的贡献，但不会删除 `~/.uev`。

五个技能都可通过 `/understand`、`/execute`、`/verify`、`/acceptance`、`/simplify` 调用；模型技能目录只列出 `execute` 和 `verify`，`understand`、`acceptance` 和 `simplify` 仅限用户调用。

## 记忆与历史

- **增量学习**由用户通过 `/understand` 主动发起。它只分析授权项目或指定会话中已完成的 DSH v4 轮次里的用户输入。建议使用支持原生 Zstd 的 Node.js 24+。每批分析成功后，即使没有修改规则，也会按项目、宿主和会话在 `~/.uev/history/` 或 `UEV_HOME/history/` 保存消息指纹。旧会话中新增或修改的输入会再次纳入分析，未完成的批次可以重试。
- **历史召回**由 `/execute` 先检查当前对话，信息不足时可检索用户指定的其他项目。召回和当前会话反思都不会推进学习进度。
- **项目记忆（Beta）**默认开启。首次总结时按需创建 `memory/`，主题保存在 `memory/<name>/MEMORY.md`。主代理自动获得当前项目的名称和摘要列表，按需读取正文。只有用户手动调用 `/understand` 时，代理才整理项目记忆和全局个人偏好并提出更新建议。写入前需要用户确认。

## 贡献内容

| 贡献 | 机制 | 说明 |
| --- | --- | --- |
| `understand`、`execute`、`verify`、`acceptance`、`simplify` | `ctx.skills.register` | 裸名，均可由用户调用；`understand`、`acceptance` 和 `simplify` 仅限手动调用，不出现在模型目录中。 |
| `uev:defaults` 区段 | `ctx.systemPrompt.section` | 只作用于主代理，子代理跳过。 |
| 破坏性 Git 命令守卫 | `ctx.tools.guard` | 同步拦截 `bash`、`pwsh`（`command`）和 `terminal_send`（`text`），覆盖子代理和程序化调用。 |
| `uev_check` 工具 | `ctx.tools.register` | 封装 `check.cjs` 的 `run`、`bind`、`status`、`unbind`。 |
| 回合结束验收 | `agent/pre-step` + `agent/turn-stopping` | 在第 1 步捕获基线，跟踪回合中进入的每个 Git 仓库，失败时通过 `agent.steer` 让回合继续。 |

回合结束时，未变化的项目以及没有登记检查的纯 Markdown 改动会直接通过。发生改动的项目需要当前版本的平铺 TAP 13/14 报告；若项目已登记检查但缺少证据，UEV 会以子进程运行并等待结果。一次未通过的停止会让当前回合继续，最多 `maxBlocks` 次；之后会要求模型报告未验证的结果。待复核结果（改动验收基线、删除或跳过测试、放宽断言）会转告模型，然后重新建立基线，使转告期间所做的新改动仍需新证据。

## uev_check

```text
uev_check { action: "run", command: ["node", "--test", "--test-reporter=tap"] }
uev_check { action: "run" }                  # 使用已登记命令
uev_check { action: "bind", command: [...] } # 仅限用户明确同意；不要传入密钥
uev_check { action: "status" }
uev_check { action: "unbind" }
```

可选 `cwd` 用于指定某个 Git 目录，默认使用会话工作目录。命令输出受 `outputMaxChars` 限制。`status` 在当前工作树没有有效报告时会显示“未验证”，这不代表检查失败。

## 配置

在 profile patch 中覆盖 `uev-dsh` 行（为保持零依赖不导出 Config schema；无效类型会回退到默认值）：

```yaml
- id: uev-dsh
  config:
    guardDestructiveGit: true
    enforce: true
    defaults: true
    skills: true
    checkerTool: true
    autoRunBoundChecks: true
    autoRunTimeoutMs: 90000
    toolTimeoutMs: 0
    maxBlocks: 2
    outputMaxChars: 12000
```

| 键 | 默认值 | 含义 |
| --- | --- | --- |
| `guardDestructiveGit` | `true` | 启用同步的破坏性 Git 命令守卫。 |
| `enforce` | `true` | 记录回合基线并在回合结束时验收。 |
| `defaults` | `true` | 注入 `uev:defaults` 系统提示词区段，包含可用的项目记忆摘要。 |
| `skills` | `true` | 注册五个内置技能。 |
| `checkerTool` | `true` | 注册 `uev_check` 工具。 |
| `autoRunBoundChecks` | `true` | 缺少证据时在回合结束自动运行已登记的检查。 |
| `autoRunTimeoutMs` | `90000` | 单次自动检查的超时时间（毫秒）。 |
| `toolTimeoutMs` | `0` | `uev_check` 的超时时间（毫秒；`0` 表示不由插件限制，仍会响应中止信号）。 |
| `maxBlocks` | `2` | 自动重试在前多少次未通过的停止后终止。 |
| `outputMaxChars` | `12000` | `uev_check` 返回内容的最大字符数。 |

## DSH 特有边界

- 以 `ELECTRON_RUN_AS_NODE=1` 启动 `process.execPath`，因此桌面 Electron 与 CLI Host 中的检查都能运行，且不阻塞事件循环。
- 验收通过和缺少基线的提示只写入宿主日志。验收失败、重试耗尽和待复核警告通过 `agent.steer` 发送。默认指令区段提供项目记忆状态和摘要供参考。
- `uev_check` 可被子代理调用，但回合结束验收只作用于主代理。
- 插件加载时已经在进行的回合没有基线，结束后不会自动验收；Host 日志会记录“UEV 未获取本轮起点，未自动验收。”。
- 若受跟踪的 Git 目录在回合中消失或不再是 Git 仓库，该项目的验收会失败。
