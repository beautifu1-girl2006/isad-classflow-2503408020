# 05-实施成果 · D5「系统实施」成果清单

本目录对应 `04-详细设计.md` §6.5 的 7 项成果清单与 §6.4 验证命令，全部产物落在课程仓库内。
**所有示例数据均为虚构，课堂号 `ISAD-DEMO-01` 为示例/虚构课堂号；所有网络调用均为本地 mock，未访问线上云端生产数据、未写生产分支（W-03）。**

## 一、成果清单（7 项）

| # | 成果 | 本目录落点 | 状态 |
|---|---|---|---|
| 1 | 改动后的 `classflow.js` | `05-实施成果/classflow.js`（与仓库根逐字一致），含 T01 公共函数、T02 名单校验、T03 统计增强、T04 归档与重试，保留相对路径注入与悬浮条五按钮 | ✅ 齐备 |
| 2 | 改动后的 `classflow-cloud.js` | `05-实施成果/classflow-cloud.js`（与仓库根逐字一致），含 IF-12 `fetchAnswerKey()` 与 T01 公共能力；`fetchQuestions()` 的 select 列清单逐字不变 | ✅ 齐备 |
| 3 | `classroom-data/<课堂号>/` 四类文件 | `05-实施成果/classroom-data/ISAD-DEMO-01/` 下 `roster-attendance.json`、`danmaku.json`、`questions.json`、`answers.json`、`stats.csv`；由 `generate-sample.js` 调用真实 `buildArchiveText()` 生成，JSON 文件带 `sample: true` 与 `note`，CSV 以 `#` 注释行标注示例性质 | ✅ 齐备（5 个文件，对应 4 类数据） |
| 4 | 支撑文件 | 同目录 `manifest.json`、`security-events.json`、`示例说明.md`；字段口径与 D4 §4.1.5 一致 | ✅ 齐备 |
| 5 | 规则文档 | `05-实施成果/规则文档.md`：FR-15 幂等判定键的判定依据与数据来源、有效答卷口径、正确率公式、学情提示阈值、隐私与字段口径 | ✅ 齐备 |
| 6 | 验证输出 | `05-实施成果/验证输出/语法检查输出.md`（`node --check` 双文件）、`verify运行输出.md`（`verify.js` 真实运行输出）、`回归检查记录.md`（v1.0 五类功能回归） | ✅ 齐备 |
| 7 | 变更说明 | 仓库根 `CHANGELOG.md`（四要素 + 入仓说明六项 + A1/A4/A5 与 FR 关联） | ✅ 齐备 |

附加可复现工具（对应加分项「自动化测试脚本 +3」）：`harness.js`（Node 原生 vm 沙箱 + 本地 mock 夹具）、`verify.js`（逐项 PASS/FAIL 与 20 验收点汇总）、`generate-sample.js`（重新生成示例/虚构归档文本）。三者均为 Node 原生、无第三方依赖、无构建工具。

## 二、验证命令与实际结果

```bash
node --check classflow.js            # 退出码 0
node --check classflow-cloud.js      # 退出码 0
node 05-实施成果/verify.js           # 退出码 0，逐项 PASS / FAIL，无 FAIL
node 05-实施成果/generate-sample.js  # 重新生成示例/虚构归档文本
```

- `verify.js` 覆盖：A1 三项校验 + 汇总 + 500 行 `performance.now()` 埋点；A4 统计 / 正确率 / CSV / 空状态 / 学情提示；A5 四类文件字段与脱敏口径、409 重试与 `commitQueue`、语义化 commit、轮询降级与可见补拉；全仓凭据检索；v1.0 五类功能回归。
- 结果按 D4 §6.2 的 **20 个验收点**（T01-1…T05-4）打标签汇总，明细见 `验证输出/verify运行输出.md`。
- 全仓检索教师口令完整值、`wbpk` 前缀公开密钥完整值与 GitHub 经典 / fine-grained 令牌完整值 **0 命中**（检索式口径见 `CHANGELOG.md` 验证命令栏）；`classroom-data/` 全部文件中 8–12 位连续数字（完整学号）、`answer_index` / `explanation` 与凭据完整值 **0 命中**。

## 三、20 个验收点对照

| 任务 | 4 个验收点落点 | 自验方式 |
|---|---|---|
| T01 公共能力 | T01-1 脱敏一致 / T01-2 权限前置与留痕 / T01-3 IF-12 最小权限与列清单不变 / T01-4 语法检查与凭据检索 | `verify.js` 同 4 个标签的检查项 |
| T02 名单导入 | T02-1 重复高亮与不进名单 / T02-2 非法学号跳过 / T02-3 专业缺省 `major_empty` / T02-4 汇总与 500 行 ≤1 秒 | 真实调用 `runImportPipeline()`、`renderPreview()`、`confirmImport()` 并读取渲染 HTML |
| T03 答题统计 | T03-1 人数/占比/总数 / T03-2 正确率与「无答案键」 / T03-3 BOM CSV 与仅表头 / T03-4 空状态无异常 | 真实调用 `computeStats()` / `computeAccuracy()` / `exportStatsCsv()` / `showStats()` |
| T04 过程数据入仓 | T04-1 四类文件与公共字段 / T04-2 脱敏与答案键 0 命中 / T04-3 409 重试与队列 / T04-4 语义化 commit、manifest、时延与降级补拉 | 本地 mock 的 Contents API 与真实 `archiveClassroomData()` 链路 |
| T05 集成与归档 | T05-1 双文件语法与验证留存 / T05-2 五类回归 100% / T05-3 成果清单齐备 / T05-4 CHANGELOG 四要素与六项 | 文件比对 + 功能回归 + 文本检索 |

## 四、如实声明（不声称未实测事项）

- **界面截图待课堂现场演示补齐**：本机无浏览器环境，A1 / A4 / A5 的界面截图无法生成，本目录**不含**任何声称已实测的截图；可复核证据为 `node --check` 输出、`verify.js` 真实运行输出与五类回归检查记录。
- **A3 教师身份改造本期不立项**（D3 §6.2 与 D1 Won't，W-02 不改云端策略）：`checkTeacherCode()` 的比对逻辑保持基线不变，`teacherCode` 保持主理人已脱敏的 `isad-teacher-****`；凭据常量仅作脱敏处理，残余风险见 D4 §4.4。D4 §6.2 T01 字面要求的「不可逆校验值 + 摘要比对」不实施，以保证文档描述与成果实现口径一致。
- 真实凭据注入、`generated_at` 与 commit 时间差的 ≥10 次真实取样（NFR-02 90% 分位）、375px 点击区域量测（NFR-10）、`GH_API` 远端指向差异核对，均待课堂现场演示 / D7 遗留问题承接；本目录不声称这些事项已完成。
- 未新增 npm 依赖、未引入构建工具、未改脚本注入方式与悬浮条五按钮；`fetchQuestions()` 的 select 列清单与云端 RLS / 列级策略均未改动。
