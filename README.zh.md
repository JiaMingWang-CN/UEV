# uev

五份技能和一组很薄的 Git 验收钩子，面向 AI 编程代理：**understand**、**execute**、**verify**、**acceptance**、**simplify**。现已提供 Claude Code、Antigravity（agy）、DeepSeek Harness（dsh）、Grok Build 和 Codex 的原生适配，以及其他 Markdown 宿主可用的便携技能。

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
| [`acceptance`](./skills/acceptance/SKILL.md) | 仅手动 | 为项目建立或维护控制工具和功能地图，让代理能操作真实应用。 |
| [`simplify`](./skills/simplify/SKILL.md) | 仅手动 | 清理死代码和冗余实现，逐批验证行为不变。 |

Codex 输入 `$simplify`，Claude Code 和 AGY 输入 `/uev:simplify`，DSH 输入 `/simplify`。默认检查整个项目，也可指定目录，例如 `$simplify src/`。加上“只审查，不修改”可仅查看清理建议。

## 审核与交付

实现就绪后，`verify` 全面检查一次代码变更及其影响。小修后重点复核原问题和可能的回归，仍须重跑必要检查。只有新增行为、重新设计或大幅改动才重新全面审核。

确认有阻塞问题时报告 **FAIL**，证据不足或等待复核时报告 **UNVERIFIED**。审核完成、验收标准满足且必要检查通过后，报告 **PASS**。仅剩非阻塞建议时，用 **PASS WITH NOTES** 结束本次审核。历史问题只有被本次改动复制或新增触发路径时才阻止交付。这些结论由代理判断，检查器单独报告测试证据。

## 实际操作验收

每个项目手动运行一次 `acceptance`（Codex 输入 `$acceptance`，Claude Code 和 AGY 输入 `/uev:acceptance`，DSH 输入 `/acceptance`）。代理会先读代码，请你确认第一份功能地图，再生成：

| 文件 | 作用 |
|---|---|
| `.uev/control.mjs` | [运行器](./skills/acceptance/scripts/control.mjs)：隔离启动、健康检查、操作、取证、清理。可随版本替换，不要修改。 |
| `.uev/journeys.mjs` | 这个应用怎么启动，每条自动路径怎么操作。 |
| `.uev/features/*.md` | 用户能做什么、从哪里进入、什么结果算成功。 |

把这些文件提交到仓库。原生宿主加载 UEV 启动上下文时，若项目根目录存在 `.uev/control.mjs`，会提醒代理先执行 `node .uev/control.mjs list`，再用 `node .uev/control.mjs run [ID ...]` 验证受影响的路径。提醒本身不会运行项目代码或登记检查。便携版和 Grok 托管云端会话没有这条启动提醒。

`verify` 可以直接复用已有验收路径。修改预期结果、执行不可逆操作或登记自动检查需要先获得批准。地图落后于应用时，再运行一次 `acceptance`。

已有项目请从新版技能重新执行 `init` 刷新运行器，已有的 `journeys.mjs` 会保留。`ctx.exec` 默认要求退出码为 0，预期命令失败时显式传入 `{ expectedCode: 1 }` 等匹配值。就绪探测放在 `ctx.waitFor` 中，每次都要等待 `ctx.exec` 完成。单条命令超时并终止后，只判当前步骤失败。整条路径或重置步骤超时才停止后续路径并标为未执行。

操作超时或没有留下证据都不算通过，需要手动操作的条目会单独列为未覆盖。证据保存在 `~/.uev/acceptance/`（或 `UEV_HOME/acceptance/`）。常见的凭据请求头会隐藏，其他内容原样保存，请使用测试账号。可以登记少量快速路径，在回合结束时自动检查（上限约 80 秒）。依赖宿主浏览器的条目仍需代理查看结果。

设计参考 Lauren Tan 的[验证技能](https://github.com/cursor/plugins/tree/main/pstack/skills/create-verification-skill)：控制工具加功能地图。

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
node --test --test-reporter=tap tests/acceptance.cjs
node tests/hosts.cjs     # 跨宿主测试，仅在源码仓库中运行
python scripts/package.py
```

## 许可

[MIT + No Capture License (MITNC-1.1)](./LICENSE)
