# 在 Codex 中使用 uev

`uev` 以 Codex 插件方式安装，并与其他宿主共用 `hooks/core.cjs`、`hooks/policy.cjs` 和 `skills/verify/scripts/check.cjs`。Codex 生命周期钩子使用原生 PascalCase 事件：`SessionStart`、`UserPromptSubmit`、`PreToolUse`、`Stop`。

根清单 `plugin.json` 通过 `extensions.com.openai.hooks` 指向 `./hooks/codex.json`，兼容清单 `.codex-plugin/plugin.json` 使用相同路径。安装或升级后，在 `/hooks` 中检查四个 UEV 钩子及其信任状态。技能可用不代表钩子已生效。

手动调用 `$acceptance` 建立或维护项目的控制工具和功能地图。手动调用 `$simplify` 清理冗余代码并保持行为不变。两者的 `agents/openai.yaml` 已禁用隐式调用。

技能从插件 `skills/` 加载；便携安装则放到 `~/.agents/skills/` 或项目 `.agents/skills/`。个人模式默认写到 `~/.agents/skills/<handle>-mode/SKILL.md`。共享技能已设置 `disable-model-invocation: true`，`understand` 保持手动调用。

## 安装

从本仓库或 `uev-codex-<version>.zip` 运行：

```bash
node install.cjs --codex
node install.cjs --codex --force
```

默认目标：`$CODEX_HOME/plugins/uev`（未设置 `CODEX_HOME` 时为 `~/.codex/plugins/uev`）。可以把本仓库加为 marketplace（`codex plugin marketplace add JiaMingWang-CN/UEV`），或让个人 marketplace 指向安装目录。启用插件后打开 `/hooks`，审查并信任 UEV 钩子。Codex 会跳过尚未信任的非托管钩子。

## 生命周期

| 事件 | 作用 |
| --- | --- |
| `SessionStart` | 通过 `hookSpecificOutput.additionalContext` 注入共享约定、用法和项目记忆摘要。子代理启动不走这里，由 Codex 的 `SubagentStart` 处理。 |
| `UserPromptSubmit` | 记录 Git 基线；若当前目录是仓库，再注入检查器路径。 |
| `PreToolUse`（`Bash`） | 用 `permissionDecision: "deny"` 拦截直接的破坏性 Git（`push --force`、`reset --hard`、`clean -f`）。简单预演仍放行。检查出错时以退出码 2 失败。 |
| `Stop` | 运行共享验收。`{ "decision": "block", "reason": "..." }` 会让回合继续。成功提示使用 `systemMessage`。该事件要求 stdout 为 JSON。 |

普通回合按需使用已有项目记忆。只有用户手动调用 Understand 时，代理才整理项目记忆并提出更新建议。钩子不会直接写记忆。

## 历史与召回

`history.cjs` / `recall.cjs` 的 `codex` 宿主读取 `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl`（若 Node 支持原生 zstd，也读取 `.jsonl.zst`）。第一条 `session_meta` 的 `cwd` 必须匹配授权项目。子代理 rollout 会跳过。

- 旧版会话：用户文本来自 `role: "user"` 的 `response_item` 消息。
- 分页会话（`history_mode: "paginated"`）：用户文本来自 `event_msg` / `item_completed` / `UserMessage`。

召回也会返回助手文本。超过 64 MiB 的文件会跳过。钩子 stdin 里的 transcript 路径不是稳定接口，因此 UEV 直接读取会话存储。

## 边界

- 插件钩子在信任之前不会运行。
- Codex 的 `Stop` 续跑会把钩子的 `reason` 当作下一轮提示。
- 本地钩子用于防止跳过检查，挡不住蓄意绕过。发布仍需独立 CI。
