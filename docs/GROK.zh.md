# 在 Grok Build 中使用 uev

uev 为 Grok Build 提供两套原生适配，并与其他宿主共用 `hooks/core.cjs`、`hooks/policy.cjs` 和 `skills/verify/scripts/check.cjs`。Grok Build 的终端界面和 Agents Window 使用不同的事件名与 JSON 约定，一套钩子不能原样跑在另一套表面上。

| 表面 | 配置 | uev 使用的事件 |
| --- | --- | --- |
| 终端界面（`grok`） | 插件内 `hooks/grok-tui.json`，或 `~/.grok/hooks/*.json` | `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`Stop` |
| Agents Window | 插件内 `hooks/grok-window.json`，或 `.cursor/hooks.json` | `sessionStart`、`beforeSubmitPrompt`、`beforeShellExecution`、`preToolUse`、`stop` |

技能从插件的 `skills/` 目录加载。个人模式默认写到终端界面的 `~/.grok/skills/`；若希望两个表面都能看到，使用 `~/.agents/skills/`。

## 安装

终端界面，从本仓库或 `uev-grok-<version>.zip` 运行：

```bash
node install.cjs --grok
node install.cjs --grok --force
```

默认目标：`~/.grok/plugins/uev`（自动信任）。Grok Build 2.0.31 仍要求在 `~/.grok/config.toml` 的 `[plugins].enabled` 中启用 `uev`，然后新开会话。放到项目 `.grok/plugins/` 时需要先 `/hooks-trust`。

Agents Window：

```bash
node install.cjs --cursor
node install.cjs --cursor --force
```

默认目标：`~/.cursor/plugins/uev`。也可以把本仓库加为 marketplace（终端界面读 `.grok-plugin/marketplace.json`，Agents Window 读 `.cursor-plugin/marketplace.json`）。本地插件钩子只对桌面生效；云端代理请使用下面的仓库级安装方式。

### 云端代理

云端代理不加载本地插件和用户级 `~/.cursor/hooks.json`，不运行 `sessionStart`，只读阶段的回合也不运行任何钩子。UEV 改用仓库内文件适配云端。在本仓库或 `uev-grok-<version>.zip` 中运行：

```bash
node install.cjs --cursor-cloud /path/to/repo
node install.cjs --cursor-cloud --force /path/to/repo   # 更新；不加 --force 时拒绝覆盖已有安装
```

安装器会在目标仓库（默认当前目录）写入三部分：

- `.cursor/uev/`：自包含运行时（`hooks/grok.cjs`、`core.cjs`、`policy.cjs`、`io.cjs` 以及 `skills/`）。
- `.cursor/rules/uev-cloud.mdc`：`alwaysApply: true` 项目规则，包含默认约定、使用要求、检查器命令（`node .cursor/uev/skills/verify/scripts/check.cjs`）以及 `execute`、`verify` 和手动调用的 `acceptance`、`simplify` 的 `SKILL.md` 路径。
- `.cursor/hooks.json`：使用相对于项目根目录路径的命令钩子（`node ".cursor/uev/hooks/grok.cjs"`），保留并合并你原有的非 UEV 钩子。事件包括 `sessionStart`（托管云端忽略，本地和自托管 worker 使用）、`beforeSubmitPrompt`、`beforeShellExecution`（`failClosed: true`）、`preToolUse`（`failClosed: true`，不设 matcher，以便任何写文件工具前先记录基线）和 `stop`（`loop_limit: 5`）。

**开始前必须把这三处提交并推送到云端代理使用的分支。** 多仓环境需要对每个仓库分别安装；每个仓库的 `.cursor/hooks.json` 会从各自仓库目录执行。

云端的缺口这样补齐：

- **没有 `sessionStart` 时的默认约定**：`alwaysApply` 规则从第一轮起就在模型上下文里，包括钩子不运行的只读探索回合。
- **没有 `sessionStart` 或没触发提示钩子的基线**：`beforeSubmitPrompt` 会记录基线；若环境从只读切换为可写后才开始跑钩子（本轮没经过 `beforeSubmitPrompt`），首个 `preToolUse` 或 `beforeShellExecution` 会在首次修改或执行命令前惰性记录基线。
- **续跑不丢基线**：`stop` 返回 `followup_message`（未通过验收）时，UEV 会记下这段原文。若宿主随后针对自动提交的 follow-up 再次触发 `beforeSubmitPrompt`，UEV 只清除续跑标记，不重置基线和重试计数，避免把未验证的改动洗成新起点。
- **多仓基线**：同一云端会话里不同仓库的钩子共享 `conversation_id`；UEV 按仓库分别保留基线（按 `generation_id` 合并并在工具事件里补充新仓库），不会互相覆盖。

云端仍存在的限制：

- 云端虚拟机必须有 **Node.js 18+ 和 git**。由于 shell 钩子设了 `failClosed: true`，自定义镜像若 PATH 里没有 `node` 会拦截 shell 命令；请先在 `.cursor/environment.json` 的 `baseInstall`/`install` 或 Dockerfile 中装好 Node 再推送钩子。
- 只读探索回合完全不跑钩子，但这些回合也不能改文件或执行修改型命令；进入可写环境后的第一个工具调用起就有 Git 守卫和基线。
- 基线和验收回执存放在云端虚拟机的 `~/.uev`（或 `UEV_HOME`），不会同步回你的电脑。历史挖掘和召回（`recall.cjs`、`history.cjs`）只读本地桌面 Agents Window 与终端界面的存储；云端会话记录留在云端 VM 上（`transcript_path` / `CURSOR_TRANSCRIPT_PATH`），UEV 不在本地采集它们。
- 企业版也可以在后台用团队/托管钩子分发等价命令，但脚本路径仍需在 VM 内存在；用仓库项目钩子是最自包含的方式。

## 生命周期

两个表面都运行 [`hooks/grok.cjs`](https://github.com/JiaMingWang-CN/UEV/blob/main/hooks/grok.cjs)。Grok Build 2.0.31 会先读根目录 `plugin.json`，再读 `.grok-plugin/plugin.json`。根清单没有 `hooks` 覆盖项，因此直接安装整个仓库时会回退到 `hooks/hooks.json`。该文件现在启动 [`hooks/dispatch.cjs`](https://github.com/JiaMingWang-CN/UEV/blob/main/hooks/dispatch.cjs)，把 Grok 载荷交给 `grok.cjs`。`node install.cjs --grok` 不复制根目录 `plugin.json`，所以 `grok inspect` 会直接加载 `hooks/grok-tui.json`。

| 作用 | 终端界面 | Agents Window |
| --- | --- | --- |
| 加载默认约定和项目记忆 | `SessionStart` 按 Claude 风格返回 `additionalContext`。当前终端文档把 SessionStart 的 stdout 视为旁路输出，因此五个技能仍是可靠的注入路径。 | `sessionStart` 返回 `additional_context`。托管云端不运行 `sessionStart`；请用 `--cursor-cloud` 让 `alwaysApply` 规则提供默认约定、仓库钩子提供强制检查。 |
| 记录 Git 基线 | `UserPromptSubmit` 记录本轮起点。终端界面在放行时会丢弃该钩子的 stdout，因此不能靠它注入上下文。 | `beforeSubmitPrompt` 记录本轮起点并返回 `{ "continue": true }`。该事件不能向模型注入上下文。 |
| 拦截破坏性 Git | `PreToolUse` 匹配 `Bash` / `run_terminal_command`，用 `{ "decision": "deny", "reason": "..." }` 拒绝。 | `beforeShellExecution` 与 `preToolUse`（`Shell`），用 `{ "permission": "deny" }` 拒绝。 |
| 回合结束验收 | `Stop` 且 `reason` 为 `end_turn`。`{ "decision": "block", "reason": "..." }` 会让代理继续工作。成功提示写到 stderr，因为 Stop 的 `additionalContext` 会让回合继续。若仍有 `backgroundTasks`，保留基线。 | `stop` 且 `status` 为 `completed`。非空 `followup_message` 会继续循环。 |

子代理仍受 Git 守卫约束。回合结束验收只作用于主代理。

## 历史与召回

`history.cjs` / `recall.cjs` 的 `grok` 宿主读取：

- 终端会话：`$GROK_HOME/sessions/<百分号编码的工作目录>/<session-id>/updates.jsonl`（未设置时 `GROK_HOME` 为 `~/.grok`）。用户文本来自 `user_message_chunk`。忽略 `hideFromScrollback` 和 `hostTurn`。跳过子代理 `session_kind`。
- Agents Window 记录：`~/.cursor/projects/<slug>/agent-transcripts/`，以及 `~/.grok/agent-host/projects/`、`~/.grok/agent-host-daemon/projects/` 下的副本。只把 `<user_query>` 中的文本当作人类输入。跳过子代理记录。

钩子需要 Node.js 18+。超过 64 MiB 的会话日志会跳过。

## 边界

- 终端界面的项目钩子需要目录信任。Agents Window 的权限钩子在 JSON 无法解析时会拦截。
- 云端代理不运行 `sessionStart` / `sessionEnd`，且只加载仓库/团队/托管的命令钩子。用 `node install.cjs --cursor-cloud` 安装仓库钩子（见[云端代理](#云端代理)）；默认约定来自 `alwaysApply` 规则，基线来自 `beforeSubmitPrompt` 和首次工具调用的惰性快照。
- 本地钩子用于防止跳过检查，挡不住蓄意绕过。发布仍需独立 CI。
