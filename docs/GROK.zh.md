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

默认目标：`~/.cursor/plugins/uev`。也可以把本仓库加为 marketplace（终端界面读 `.grok-plugin/marketplace.json`，Agents Window 读 `.cursor-plugin/marketplace.json`）。

## 生命周期

两个表面都运行 [`hooks/grok.cjs`](../hooks/grok.cjs)。Grok Build 2.0.31 会先读根目录 `plugin.json`，再读 `.grok-plugin/plugin.json`。根清单没有 `hooks` 覆盖项，因此直接安装整个仓库时会回退到 `hooks/hooks.json`。该文件现在启动 [`hooks/dispatch.cjs`](../hooks/dispatch.cjs)，把 Grok 载荷交给 `grok.cjs`。`node install.cjs --grok` 不复制根目录 `plugin.json`，所以 `grok inspect` 会直接加载 `hooks/grok-tui.json`。

| 作用 | 终端界面 | Agents Window |
| --- | --- | --- |
| 加载默认约定和项目记忆 | `SessionStart` 按 Claude 风格返回 `additionalContext`。当前终端文档把 SessionStart 的 stdout 视为旁路输出，因此三个技能仍是可靠的注入路径。 | `sessionStart` 返回 `additional_context`。云端代理不运行 `sessionStart`。 |
| 记录 Git 基线 | `UserPromptSubmit` 记录本轮起点。终端界面在放行时会丢弃该钩子的 stdout，因此不能靠它注入上下文。 | `beforeSubmitPrompt` 记录本轮起点并返回 `{ "continue": true }`。该事件不能向模型注入上下文。 |
| 拦截破坏性 Git | `PreToolUse` 匹配 `Bash` / `run_terminal_command`，用 `{ "decision": "deny", "reason": "..." }` 拒绝。 | `beforeShellExecution` 与 `preToolUse`（`Shell`），用 `{ "permission": "deny" }` 拒绝。 |
| 回合结束验收 | `Stop` 且 `reason` 为 `end_turn`。`{ "decision": "block", "reason": "..." }` 会让代理继续工作。成功提示写到 stderr，因为 Stop 的 `additionalContext` 会让回合继续。若仍有 `backgroundTasks`，保留基线。 | `stop` 且 `status` 为 `completed`。非空 `followup_message` 会继续循环。 |

子代理仍受 Git 守卫约束。回合结束验收和项目记忆提醒只作用于主代理。

## 历史与召回

`history.cjs` / `recall.cjs` 的 `grok` 宿主读取：

- 终端会话：`$GROK_HOME/sessions/<百分号编码的工作目录>/<session-id>/updates.jsonl`（未设置时 `GROK_HOME` 为 `~/.grok`）。用户文本来自 `user_message_chunk`。忽略 `hideFromScrollback` 和 `hostTurn`。跳过子代理 `session_kind`。
- Agents Window 记录：`~/.cursor/projects/<slug>/agent-transcripts/`，以及 `~/.grok/agent-host/projects/`、`~/.grok/agent-host-daemon/projects/` 下的副本。只把 `<user_query>` 中的文本当作人类输入。跳过子代理记录。

钩子需要 Node.js 18+。超过 64 MiB 的会话日志会跳过。

## 边界

- 终端界面的项目钩子需要目录信任。Agents Window 的权限钩子在 JSON 无法解析时会拦截。
- 云端代理不运行 `sessionStart` / `sessionEnd`。基线改由 `beforeSubmitPrompt` 记录，默认约定改由技能提供。
- 本地钩子用于防止跳过检查，挡不住蓄意绕过。发布仍需独立 CI。
