# uev

三份技能和一组很薄的 Git 验收钩子，面向 AI 编程代理：**understand**、**execute**、**verify**。现已提供 Claude Code、Antigravity（agy）、DeepSeek Harness（dsh）、Grok Build 和 Codex 的原生适配，以及其他 Markdown 宿主可用的便携技能。

**原因：** 用更多说明去补每一次代理失误，会撑大上下文，却仍拦不住跳过测试、或把“退出码 0”当成证据。uev 把说明写短（技能正文用英文，默认用简体中文回复），把强制检查放进代码。思路来自 [`pstack`](https://github.com/cursor/plugins/tree/main/pstack)，并保持零 npm 依赖。

核心检查需要 Node.js 18+ 和 Git。各宿主的历史功能建议使用 Node.js 24+。全部在本地运行，不依赖额外模型服务。

## 安装

原生插件请安装到专用目录。使用 `--force` 更新时，安装器会先检查目标的 UEV 清单和 Hook 文件，只覆盖包内同名文件，保留其他文件和旧版遗留文件。

### Claude Code

```bash
/plugin marketplace add JiaMingWang-CN/UEV
/plugin install uev@uev
```

### Antigravity（agy）

```bash
node install.cjs --agy
```

### DeepSeek Harness（dsh）

把本仓库或 `uev-dsh` 压缩包作为插件安装。详见 [docs/DSH.zh.md](./docs/DSH.zh.md)。

### Grok Build

Grok Build 有两套钩子表面，需要分别安装：

```bash
node install.cjs --grok      # 终端界面 → ~/.grok/plugins/uev
node install.cjs --cursor    # Agents Window → ~/.cursor/plugins/uev
node install.cjs --cursor-cloud /path/to/repo   # 云端代理：仓库钩子 + alwaysApply 规则（需提交推送）
```

事件、会话存储和限制见 [docs/GROK.zh.md](./docs/GROK.zh.md)。

### Codex

```bash
node install.cjs --codex     # ~/.codex/plugins/uev
```

启用插件后，用 `/hooks` 信任 UEV 钩子。详见 [docs/CODEX.zh.md](./docs/CODEX.zh.md)。

### 其他宿主

```bash
node install.cjs "/path/to/project/.agents/skills"
```

便携安装说明见 [docs/PORTABLE.md](./docs/PORTABLE.md)。

## 技能

| 技能 | 触发 | 用途 |
|---|---|---|
| `understand` | 仅手动 | 在用户明确要求时整理偏好、项目记忆和反复出现的纠正。 |
| `execute` | 自动或命令 | 交付改动、续做，或召回指定项目里的既有决定。 |
| `verify` | 自动或命令 | 交付前核对完整 diff，并从真实入口验证行为。 |

## 项目记忆（Beta）

安装后默认开启。首次用 `understand` 总结项目记忆时，如果项目根目录下没有 `memory/`，代理会先运行 `memory.cjs init` 创建目录。仅查看列表或触发钩子不会创建目录。保存记忆内容前需要用户确认。

只有用户手动调用 `understand` 时，代理才整理项目记忆并提出更新建议。普通回合保留记忆状态提示和摘要注入，按需读取正文。如果 `memory/` 无法访问或只含无法识别的条目，代理会提示冲突并保留原有内容，手动整理时只在会话中总结。

验收会区分缺少报告、检查失败、运行受阻和报告无效。失败记录不能作为通过凭证。同一回合、同一版本的已登记检查失败后，钩子不会自动重复执行。修复原因后可主动重新运行。

## 钩子与验收

各原生适配器共用 `hooks/core.cjs`、`hooks/policy.cjs` 和 `skills/verify/scripts/check.cjs`。

- Claude Code / Antigravity：`hooks/gate.cjs`
- DeepSeek Harness：`dsh/index.js`
- Grok Build：`hooks/grok.cjs`（终端界面用 PascalCase 事件，Agents Window 用 camelCase 事件）
- Codex：`hooks/codex.cjs`（`SessionStart`、`UserPromptSubmit`、`PreToolUse`、`Stop`）

验收要求当前执行产出完整的平铺 TAP 13/14 报告，不接受只看退出码 0。破坏性 Git（`push --force`、`reset --hard`、`clean -f`）会被拦截。

## 自检

```bash
node tests/check.cjs
node --test --test-reporter=tap tests/memory.cjs
node tests/hosts.cjs     # 跨宿主测试，仅在源码仓库中运行
python scripts/package.py
```

## 许可

[MIT + No Capture License (MITNC-1.1)](./LICENSE)
