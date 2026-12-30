# UEV 0.2.5 · 通用 Agent Skills

三个技能的指令使用英文，默认用简体中文回复。沟通和分工约定统一维护在 `skills/understand/references/defaults.md`。

简单任务直接做。复杂任务可以分出独立的调查或实现工作，影响大的改动可由另一位 Agent 复核。主 Agent 负责关键决定、整合和最终验收。

说“这次由主 Agent 完成”，本次的调查、实现、重试和验收都由主 Agent 独立完成。只限定某一步时，限制只对该步生效。分工由模型按指令执行，宿主不支持或不允许时就单独完成。

三个技能请一起安装。首次使用时按技能中的相对链接加载共享约定。宿主如果限制跨目录读取，请把 defaults.md 的内容放入项目指令一次。

## 一次安装

把本包 `skills/` 里的三个文件夹一起复制到宿主识别的技能目录，目录下直接看到 `understand/SKILL.md`、`execute/SKILL.md`、`verify/SKILL.md`。先检查同名冲突，不要覆盖已有技能。

支持共享约定的宿主优先放项目下的 `.agents/skills/`。其他宿主改用它实际识别的目录。安装后重新加载技能。Claude Code 已使用 UEV 插件时不必重复安装。

有 Node.js 18+ 时，可在本包解压目录用下面的命令复制。参数是目标技能目录，省略参数只显示用法。命令遇到同名目录会停止，不改全局指令文件。

```sh
node install.cjs "/path/to/project/.agents/skills"
```

## 日常使用

在支持自动选取技能的环境，直接提出委托。实际触发依赖宿主。如果需要，可以将下面这段合入现有项目指令文件，或交给不支持自动发现的 Agent。自定义路径请同步替换。

> Read .agents/skills/understand/references/defaults.md once per context. Use execute for delivery and verify for acceptance. Run understand only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only.

| 你可以直接说 | 目标 |
| --- | --- |
| `understand`（不带指令） | 先看现状，列出挖历史 / 补盲区 / 热复盘 / 冷考古 / 定期瘦身并给出最推荐项 |
| 接手项目，挖历史并校准偏好，沉淀为我的 `<handle>-mode` 技能（首次会先问你的名字/代号，默认存全局目录以便跨项目调用）。 | understand（手动） |
| 把本轮反复纠正的问题优先固化成检查或测试，无法自动化再写规则。 | understand（手动） |
| 定期瘦身 `<handle>-mode` 和项目规则，删掉矛盾、过时或已被代码兜住的内容。 | understand（手动） |
| 解决导出 CSV 丢失最后一行的问题，保留现有排序。 | execute |
| 用独立读取程序检查导出结果，先不要改代码。 | verify |

## 可选的命令检查

在 Git 项目下，使用 Node.js 18+ 运行项目已有的可信检查。示例假设技能放在项目根下的 .agents/skills，项目使用 Node 测试。把最后的 `node --test` 换成实际命令。

```sh
node .agents/skills/verify/scripts/check.cjs run -- node --test --test-reporter=tap
node .agents/skills/verify/scripts/check.cjs status
```

检查器在 Git 根目录执行命令，按 HEAD 和工作树内容核对结果，并要求命令输出完整的平铺 **TAP 13/14** 报告（不再把退出码 0 当成验收通过）。禁止通过 `cmd.exe`、`bash`、`sh`、`pwsh` 等命令解释器包装检查命令。失败或执行中发生改动都不会通过。状态存入 `~/.uev/`，可用 `UEV_HOME` 指向项目外的目录。可选的 `bind -- 命令 参数` 在成功后同时保存命令与用例基线，后续少跑、跳过或替换用例都会失败；若同时使用 Claude 插件，该命令也会被插件自动执行，只在明确授权的可信仓库登记，不要把密钥写入参数。用 `unbind` 清除。

Windows 下可直接运行常用的 npm、pnpm 和 yarn 测试命令。未登记的临时命令只显示摘要和退出状态。直接调用 Git、内联 Node 代码和 Node 语法检查等操作不能单独验收。检测到运行期文件变化时，会列出最多六个路径便于排查。

通用版没有宿主 Hook，不自动扫描测试改动。要可靠阻止未通过的代码合并，请在受保护的 CI 中独立执行项目的真实检查，不依赖本地记录。无 Git 或 Node 时，按 skill 说明直接核实实际行为，报告范围。
