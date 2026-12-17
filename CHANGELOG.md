# CHANGELOG · ClassFlow D5「系统实施」

> 本文件为考题 2.4 方向 1 要求的「入仓说明」，按 D4 §6.5 的**四要素 + 入仓说明六项**组织。
> 所有验证均为本地 mock 与示例/虚构数据，未写线上生产分支、未使用生产课堂号（W-03）。

## 一、四要素

### 1. 改动文件

| # | 文件 | 改动内容 | 关联任务 / 需求 |
|---|---|---|---|
| 1 | `classflow.js`（仓库根） | T01 公共能力（`maskStudentId()` / `logSecurityEvent()` / `assertTeacherOnly()` / `handleAnswerColumnDenied()` / `answerIdempotencyKey()` / 已见 id 集合 / `commitQueue`）；T02 `validateRosterRows()` / `renderImportSummary()` / `runImportPipeline()` 与预览高亮、导入汇总、`performance.now()` 埋点；T03 `computeStats()` / `computeAccuracy()` / `renderStatsEmpty()` / `exportStatsCsv()` / `renderDifficultyHint()`；T04 `archiveClassroomData()` / `buildArchiveManifest()` / `buildSecurityEventsText()` / `validateArchiveText()` / `retryOnShaConflict()` / `flushCommitQueue()` / `onVisibilityPull()` / `onPollDegraded()`；`getOnlineSha()` / `putOnline()` 增加可选路径与 message 参数（既有调用与固定文案不变） | T01～T05；FR-01～FR-14、FR-16 |
| 2 | `classflow-cloud.js`（仓库根） | T01 留痕与权限前置、幂等判定键、已见 id 集合、轮询失败计数与 3 次降级；IF-12 `fetchAnswerKey(questionId)`；`publishQuestion()` 仅在教师会话内缓存答案键（发布回执仍不回显答案列）；`poll()` 的 `.catch(function(){})` 吞错误改为失败计数；`fetchQuestions()` 的 `.select("id, room, stem, options, published, created_at")` **逐字不变** | T01、T03；FR-06/07/15、FR-16、NFR-04/08 |
| 3 | `05-实施成果/classflow.js`、`05-实施成果/classflow-cloud.js` | 上述两份改动后 JS 的副本，逐字一致 | D4 §6.5 成果 1、2 |
| 4 | `05-实施成果/classroom-data/ISAD-DEMO-01/roster-attendance.json` | 类别 1：名单与考勤状态，含操作者角色与逐条变更记录，学号脱敏 | FR-11、FR-13 |
| 5 | `05-实施成果/classroom-data/ISAD-DEMO-01/danmaku.json` | 类别 2：弹幕增量行，含 `cursor` 与去重口径 | FR-12 |
| 6 | `05-实施成果/classroom-data/ISAD-DEMO-01/questions.json` | 类别 3：题目，**不含答案键与解析**，`options` 已解析为数组 | FR-06/07、FR-12 |
| 7 | `05-实施成果/classroom-data/ISAD-DEMO-01/answers.json`、`stats.csv` | 类别 4：答卷明细（附幂等键摘要）与统计结果（UTF-8 含 BOM，仅聚合值） | FR-10、FR-12、FR-15 |
| 8 | `05-实施成果/classroom-data/ISAD-DEMO-01/manifest.json`、`security-events.json` | 归档清单（字段口径、脱敏规则、隐私边界）与安全事件留痕 | FR-13、NFR-04 |
| 9 | `05-实施成果/规则文档.md`、`README.md`、`harness.js`、`verify.js`、`generate-sample.js`、`验证输出/` | 规则文档、成果清单、可复现验证脚本与验证输出留存 | T05 |
| 10 | `CHANGELOG.md`（本文件） | 四要素与入仓说明六项 | FR-13、FR-14 |

### 2. 改动原因

- **A1（FR-01～FR-04，数据质量前置）**：基线 `parseRosterText()` `:131-162` 无重复学号与格式校验、`confirmImport()` `:684-730` 静默跳过脏行、`showImportSuccess()` `:729-745` 只报成功条数，脏数据会污染统计与公平性判定（RK-04）。本期在解析与预览之间插入三项校验，跳过行不进 `state.roster.学生`，也不进入入仓名单，并输出「成功 N 行 / 跳过 M 行」按原因分组的汇总，使入仓名单可核对。
- **A4（FR-05～FR-10、FR-15、FR-17，统计可复算）**：基线 `showStats()` `:988-1002` 只统计 A–D 人数与占比，且 `classflow.js` 全文无读答案键代码，正确率算不出来。本期以 IF-12 教师专用最小权限答案键 + `assertTeacherOnly()` 权限前置补齐计算依据，保持学生端列清单与云端 RLS / 列级策略不变（W-02），并把有效答卷口径、正确率公式、幂等判定键与学情提示阈值写入规则文档，保证「评分规则透明可查」。
- **A5（FR-11～FR-14、FR-16，过程数据可追溯）**：基线 `putOnline()` `:388-400` 只提交 `选课名单.json`，课堂过程数据没有可版本化、可回滚的证据。本期按 `classroom-data/<课堂号>/` 生成四类文本与支撑文件，复用 `getOnlineSha()` / `putOnline()` 的 SHA 更新能力，采用含课堂号与数据类别的语义化 commit，并补齐 409 冲突重试、`commitQueue`「未入仓」留存、轮询失败降级与窗口可见补拉。
- **合规边界**：全程不新增服务端、不新增依赖、不改云端策略（W-02）、不写线上生产分支（W-03）、不改脚本注入方式与悬浮条五按钮（W-01）。

### 3. 验证命令

```bash
node --check classflow.js
node --check classflow-cloud.js
node 05-实施成果/verify.js
node 05-实施成果/generate-sample.js   # 重新生成示例/虚构归档文本
```

合规检索口径（全仓文本，排除 `.git/`）：检索教师口令完整值（`isad-teacher-\d{4}` 形态）、云端公开密钥完整值（`wbpk` 前缀后接 ≥10 位字符）与 GitHub 经典 / fine-grained 令牌完整值（对应前缀后接 ≥10 位字符），要求 **0 命中**；检索式以拼接方式构造，避免把完整值或前缀字面量写进源码与文档；`classroom-data/` 全部文件另检索 8–12 位连续数字（完整学号）、`answer_index` / `explanation`（答案键字段）与凭据完整值，要求 **0 命中**。性能与时延分别以 `performance.now()` 埋点（NFR-01）与 `generated_at` / commit 时间差（NFR-02）测量；断网与 409 冲突均由 `05-实施成果/verify.js` 用本地 mock 模拟。

### 4. 结果

| 判据 | 结果 |
|---|---|
| `node --check` 双文件 | 退出码均为 0，输出留存于 `05-实施成果/验证输出/语法检查输出.md` |
| `node 05-实施成果/verify.js` | 逐项 PASS/FAIL 与 20 个验收点汇总，输出留存于 `05-实施成果/验证输出/verify运行输出.md`；脚本退出码 0、无 FAIL |
| v1.0 五类功能回归 | 名单导入 / 考勤标记 / 上传 / 弹幕 / 练习共 ≥5 项全绿（通过率 100%，NFR-07 / TC-24），记录见 `05-实施成果/验证输出/回归检查记录.md` |
| 四类文件齐备 | 4 类文本 + `manifest.json` / `security-events.json` 共 7 个文件齐备，字段与 D4 §4.1.5 一致 |
| 归档时延 | 由 `archiveClassroomData()` 在提交成功后以 `Date.now() - Date.parse(generated_at)` 记录到 `getArchiveDelaySamples()`；≤ 60 秒为达标，迟到到达记入 `getLateArrivals()` 与 `CHANGELOG.md` 时延说明。**本期未做 ≥10 次真实课堂取样**，NFR-02 的 90% 分位结论待课堂现场演示补齐 |
| 「未入仓」队列状态 | 本地 mock 场景中，409 耗尽与 403 非冲突失败均保留 1 条 `commitQueue` 并提示「未入仓」；真实课堂未发生提交失败，不声称线上已发生 |
| 凭据检索 | 全仓文本 0 命中（详见 `05-实施成果/验证输出/verify运行输出.md` 的 T01-4 项） |
| 界面截图 | **界面截图待课堂现场演示补齐**：本机无浏览器环境，未生成界面截图，也未声称已实测未执行事项 |

## 二、入仓说明六项（FR-13 隐私边界与字段口径）

| 项 | 说明 |
|---|---|
| **路径** | `classroom-data/<课堂号>/`，示例/虚构课堂号 `ISAD-DEMO-01`；本次成果副本位于 `05-实施成果/classroom-data/ISAD-DEMO-01/`。文件名固定为 `roster-attendance.json`、`danmaku.json`、`questions.json`、`answers.json`、`stats.csv`，支撑文件为 `manifest.json` 与 `security-events.json`。同一目录内 `room` 恒定，禁止跨课堂混写。 |
| **格式** | JSON 为 UTF-8、`JSON.stringify(..., null, 2)` 缩进文本；`stats.csv` 为 UTF-8 **含 BOM**（`\uFEFF`）的 CSV，表头 `question_id,option,count,ratio,accuracy,exported_at`，示例文件以 `#` 注释行标注示例性质，数据行仍为规范 6 字段。 |
| **字段** | 公共字段：`schema_version`、`room`、`category`、`generated_at`（ISO-8601 UTC）、`cursor`（非负整数，增量游标取 `Math.max`）、`record_count`、`source`（`cloud_poll` / `local_state` / `computed`）、以及 `commit_sha`（`manifest.json`）。分类字段：名单与考勤（`masked_student_id`、`major`、`default_source`、`status`、`note`、`changed_at`、`operator_role`、`change_from`、`change_to`）；弹幕（`id`、`content`、`nickname`、`visible`、`created_at`）；题目（`id`、`stem`、`options`、`published`、`created_at`、`updated_at`）；答卷（`id`、`question_id`、`display_name`、`choice`、`created_at`、`idempotency_key`）；统计（`question_id`、`option`、`count`、`ratio`、`accuracy`、`exported_at`）；安全事件（`occurred_at`、`room`、`actor_role`、`action`、`result`、`reason_code`）。`operator_role` 仅作留痕、不作授权依据。 |
| **提交频率** | 按数据类别分批归档，课堂过程数据从产生到成功提交仓库的延迟 **≤ 60 秒**（NFR-02），轮询周期为 2000 ms，连续 3 次失败（≤ 6 秒）降级；无新数据时 `files` 返回空数组，不报错、**不生成空提交**。commit message 格式 `data(classroom-data/<课堂号>): 归档 <类别> · generated_at=<ISO-8601>`，含课堂号与数据类别（FR-14）；`选课名单.json` 的既有固定文案不变。 |
| **冲突处理** | Contents API 以 `sha` 做乐观并发控制：`getOnlineSha()` 200 取 sha / 404 表示新建；`409` 交由 `retryOnShaConflict(task, 2)` **重取 SHA 再提交、最多 2 次**（IF-14）；401 / 403 / 422 与网络失败不重试。重试耗尽或非冲突失败 → 保留 `commitQueue` 并提示「**未入仓**」（FR-14），队列持久化失败时降级为下载 JSON 备用路径；窗口重新可见时补拉 1 次并补提队列，不叠加定时器。 |
| **隐私边界** | 入仓前经 `maskStudentId()` 脱敏（保留前 4 后 4、中间掩码，同一课堂内映射一致且不可逆），并由 `validateArchiveText()` 做字段口径前置校验；校验不通过即拒绝本次归档并说明原因，不写入不合规文本。**完整学号、凭据与答案键均不入仓**：`questions.json` 剔除答案键与解析，`stats.csv` 只含聚合正确率，`security-events.json` 不含凭据与完整学号，令牌为会话级、最小权限且不进入任何提交物（NFR-03、RK-01 / RK-02）。 |

## 三、口径一致性声明与遗留事项

- **A3 教师身份改造本期不立项**（D3 §6.2 与 D1 Won't：本期不立项 A3、W-02 不改云端策略）：`checkTeacherCode()` 的比对逻辑保持基线不变，`teacherCode` 保持主理人已脱敏的 `isad-teacher-****`；凭据常量仅作脱敏处理，**残余风险见 D4 §4.4**（RR-1 / RR-2：`localStorage` 中的角色声明不构成服务端鉴权，真实约束仍由云端 RLS / 列级 `REVOKE` 承担）。相应地，D4 §6.2 T01 字面要求的「不可逆校验值替换 + 摘要比对」本期不实施，避免 4.7「文档描述与成果实现不一致每处 −3」。
- `fetchAnswerKey()` 在教师侧遇到 42501 列级拒绝时仅回落「教师本会话内发布题目时缓存的答案键」，不放宽学生端列清单、不改云端策略；跨会话/跨设备的答案键读取仍需后续服务端化迭代。
- 界面截图、真实凭据注入、`generated_at` 与 commit 时间差的 ≥10 次真实取样、375px 点击区域量测（NFR-10）、`GH_API` 远端指向差异核对结论，均待课堂现场演示 / D7 遗留问题承接；本文不声称这些事项已实测。

## 四、演示与提交补充（Week 16 · 可展示性与可提交性）

| 四要素 | 内容 |
|---|---|
| **改动文件** | `demo/demo-console.js`（控制台 8 → 12 个按钮）、`index.html`、`README.md`、`demo/演示说明.md`；新增 `使用说明.md`、`提交说明.md`、`示例文件/`（4 个示例数据文件 + `示例文件说明.md`）；GitHub Pages 按 `main` / `/` 开启。 |
| **改动原因** | 现场演示需要可直接回答「教师口令是什么、名单与题目文件在哪里、怎么导入、除了现场看还能怎么交」；控制台补齐 UI 口令校验、示例题目填表、示例名单下载与 Issue 正文调出四条链路，文档补齐全量操作说明与可复制的提交材料，满足考题 1.2 第 5、6 条与加分项「数字教材嵌入」的展示需要。不改 `classflow.js` / `classflow-cloud.js`，不改云端策略与 `fetchQuestions()` 列清单，不改 RLS / 列级 REVOKE。 |
| **验证命令** | `node --check demo/demo-console.js`、`node --check classflow.js`、`node --check classflow-cloud.js`、`node 05-实施成果/verify.js`、`node .analysis/demo-smoke.js`（等价自检，工作区脚本不入仓）。 |
| **结果** | 双文件语法检查退出码 0；`verify.js` 22 项检查 PASS 22 / FAIL 0、验收点 20/20 通过、全仓凭据检索 0 命中；演示环境等价自检 PASS 13 / FAIL 0；本地静态服务下根入口与演示页 HTTP 200。Pages 链接构建完成后的实际可访问性由本人在课堂现场确认。 |

补充口径：演示环境教师口令为脱敏占位串 `isad-teacher-****`（与 `CFG.teacherCode` 一致），控制台 ⑨ 走真实 `checkTeacherCode()` 校验链路；**系统没有题目批量导入功能**，`示例文件/示例题目.json` 仅为教师端发布表单照抄材料。`示例文件/` 为演示输入材料，非 D1–D8 交付物、非入仓文本，不含真实名单 / 完整学号 / 凭据 / 答案键字段。本仓库不代提交 Issue、不预填现场演示结论与 sharecode 取值。

## 五、补齐教材章节正文（Week 16 · 演示可阅读性）

| 四要素 | 内容 |
|---|---|
| **改动文件** | 新增 `demo/html教材/ch01.html`～`ch09.html`、`lab-redesign.html`、`project-packs.html`、`demo/pages/appendix.html`；对九章正文与 `project-packs.html` 注入 `demo-data.js` / `mock-cloud-sdk.js` / `demo-console.js` 三个本地脚本并把配图改为课程原站在线 GET；同步修正 `使用说明.md`、`demo/演示说明.md`、`README.md` 中「章节链接 404 属预期」的过期口径。 |
| **改动原因** | 现场点击教材门户九章卡片原先 404（演示副本只有门户首页），无法"读到哪、练到哪"，也不利于展示方向 4「数字教材嵌入」。补齐真实章节正文后，每章都能打开并沿用同一套改进后悬浮条与控制台，正文为课程原站真实静态资源，不杜撰、不改写。不改 `classflow.js` / `classflow-cloud.js`、不改云端策略与 `fetchQuestions()` 列清单、不改 RLS。 |
| **验证命令** | 本地静态服务逐章 HTTP 探测；`grep` 校验脚本顺序与图片在线化；`node 05-实施成果/verify.js`。 |
| **结果** | 本地 `ch01`～`ch09`、`lab-redesign`、`project-packs`、`appendix` 全部 HTTP 200；每章 6 个脚本顺序为 demo-data → mock-cloud-sdk → app → classflow-cloud → classflow → demo-console；配图为 `<img src="https://dsdh-ar.github.io/ISAD/images/...">`；`verify.js` 22 项 PASS / 20 验收点通过、凭据 0 命中。配图在线 GET 仅只读静态图片，不触碰云端数据库，已在文档中与"互动不发云端请求"口径区分。 |

补充口径：章节正文页来自课程公开数字教材站点，配图走其公开静态资源（在线演示需联网，离线时正文可读但配图不显示）；原站内容版权归课程组，本仓库仅作课程作业演示副本，不声明原创。

## 六、收尾体检与一致性修正（Week 16 · 交付前）

| 四要素 | 内容 |
|---|---|
| **改动文件** | 新增 `00-现状痛点分析与方法说明.md`（272 行证据底稿，D1 多处引用，原先只在工作区）；修复 `demo/html教材/` 章节页 87 处与 `demo/pages/appendix.html` 2 处失效相对引用（`../media/` 配图改为课程原站只读 GET、延伸页改绝对地址）；同步 `index.html`、`README.md`、`使用说明.md`、`demo/演示说明.md`、`提交说明.md` 的 Pages 状态口径与索引；`提交说明.md` 新增 §8「收尾状态核对」。 |
| **改动原因** | 收尾全仓体检发现三类真实缺陷：① D1 引用的证据底稿未入仓，判卷人无法复核「现象—影响—证据」；② 章节页除 `../images/` 外还有 `../media/` 等 102 处相对资源失效，现场会看到裂图；③ Pages 已 `built` 但多处仍写「初始 building / 构建完成后由本人确认」，与实测不符。按考题 4.7「文档描述与成果实现不一致 每处 −3」修正，保证口徑一致。不改 `classflow.js` / `classflow-cloud.js`、不改云端策略与 `fetchQuestions()` 列清单、不改 RLS，不伪造现场记录。 |
| **验证命令** | 全仓路径 / HTML 引用体检脚本（工作区临时脚本，不入仓）；`node --check classflow.js`、`node --check classflow-cloud.js`、`node --check demo/demo-console.js`；`node 05-实施成果/verify.js`；`node .analysis/demo-smoke.js`；本地 8765 端口与 Pages 线上 HTTP 探测；凭据完整值全仓检索。 |
| **结果** | HTML 相对引用**失效 0 项**（修复前 102 项）；原站配图与延伸页抽样 HTTP 200；三份 JS 语法检查退出码 0；`verify.js` 22 项 PASS / 20 验收点通过、凭据 0 命中；演示等价自检 PASS 13 / FAIL 0；本地 10 项资源全 200。Pages 构建状态 `built`。 |

补充口径：章节正文配图、延伸页与附录下载资源均来自课程公开数字教材站点，为**只读静态 GET**，不涉及云端数据库读写，已在 `README.md` / `使用说明.md` 中与「互动逻辑不发云端 API 请求」明确区分；离线时正文可读、配图不显示。底稿入仓仅为支撑 D1 证据链，不改动 D1–D8 交付物编号与文件名。

## 七、改进边界速览（Week 16 · 收尾明确度）

| 四要素 | 内容 |
|---|---|
| **改动文件** | `index.html` 新增「本期三项改进速览 · 做了什么、在哪验」表（A1 / A4 / A5 / 共性能力 → 具体功能 → 验收点 T01～T05 与考题依据）与「本期明确不做」注；`提交说明.md` §8.1 增对应索引行。 |
| **改动原因** | 收尾复核确认功能数量已达考题 4.5 上限口径（任选两项，完成三项及以上仍按最高两项计分，其余计入加分项），再加功能不提升 4.5 得分且增加 4.7「文档描述与成果实现不一致」与范围蔓延风险；改为补齐**展示明确度**，让判卷人打开首页第一屏即可对上「改进项 → 功能点 → 验收点 → 范围边界」。不改 `classflow.js` / `classflow-cloud.js`、不改云端策略与 `fetchQuestions()` 列清单、不改 RLS，不新增功能、不改 D1–D8 正文。 |
| **验证命令** | 全仓 HTML 引用体检；`node --check classflow.js`、`node --check classflow-cloud.js`；`node 05-实施成果/verify.js`；本地 / Pages 线上首页 HTTP 探测。 |
| **结果** | HTML 相对引用失效 0 项；三项改进与共性能力、验收点编号、Won't 桶口径与 `02-需求分析.md` §7.3 / `05-实施成果/验证输出/` 一致；`verify.js` 22 项 PASS / 20 验收点通过；首页 HTTP 200。 |

补充口径：本期选题 A1 + A4 + A5 共三项，超出考题 4.5「任选两项」要求；按 4.5 说明，超出项计入 4.6 加分项（完成第 3 项改进 +3、过程化课堂数据完整入仓 +3、自动化测试脚本 +3 等），不重复计入 4.5 得分。「本期不做」清单为 A3 教师身份改造、PPT 加载项形态、云端 RLS / 列级策略变更与生产分支修改，与 D1 MoSCoW Won't 桶一致。

## 八、演示控制台健壮性修复（Week 16 · 消除「点了没反应」）

| 四要素 | 内容 |
|---|---|
| **改动文件** | `demo/demo-console.js`（环境自检、异常兜底、窄屏定位与折叠、全局脚本错误可见化）；11 个注入控制台的教材页把脚本引用改为 `demo-console.js?v=bc2eb98` 破浏览器缓存；同步修正 `使用说明.md` §13.2、`demo/演示说明.md` §六 / §七、`index.html` 的排查口径。 |
| **改动原因** | 现场反馈「演示控制台点一下就能操作的功能没了、点演示没有反应」。实测线上 12 个按钮逐个点击全部有输出、零异常，文件未被删除；真实缺陷是：① 原 CSS 在窗口宽度 <900 px 时把控制台改成 `position:static`，而它追加在 `body` 末尾，在 4–12 万字的章节正文页里被推到页面最底部，看似「控制台消失、点不到」；② 按钮处理函数无异常兜底，任一依赖缺失或运行时抛错时输出区不变，表现为「点了没反应」；③ 无头浏览器实测发现浏览器会**缓存旧版 `demo-console.js`**（禁缓存后徽标才由旧文案变为「环境：就绪」），现场旧缓存同样会造成「点了没反应」，故给脚本引用加版本号查询串；④ `使用说明.md` §13.2 仍残留「教材页导航链接 404 属预期行为」的过期口径，与已补齐九章正文矛盾（考题 4.7 文档与实现不一致每处 −3）。本次按「不新增业务功能、只补健壮性与明确度」修复。不改 `classflow.js` / `classflow-cloud.js`、不改云端策略与 `fetchQuestions()` 列清单、不改 RLS，不伪造运行结果。 |
| **验证命令** | `node --check demo/demo-console.js`；`node 05-实施成果/verify.js`；`node .analysis/demo-smoke.js`；通过 CDP 驱动无头浏览器，在 1366×900 与 375×812 两种视口逐个点击 12 个按钮并记录输出变化与运行时异常；注入故障（置空 `window.ClassFlow` / `window.DEMO_MOCK`）验证诊断文案；全仓 HTML 引用体检。 |
| **结果** | 1366 px 与 375 px 下控制台均 `panelVisible=true`（375 px 时矩形 x=8,y=8,w=300），12 个按钮 `changed=true` 共 11 项可点项（⑧ 会 reload 故跳过）、`errors=[]`；故障注入后输出区出现「环境自检 · 未就绪」、列出缺失脚本与正确入口，徽标显示「环境：异常」；`verify.js` 22 项 PASS / 20 验收点通过、凭据 0 命中；等价自检 13/13 PASS；HTML 相对引用失效 0 项。 |

补充口径：控制台新增的「环境：就绪 / 异常」徽标、`diagnose()` 诊断与 `guard()` 异常兜底只做**可见性与可诊断性**，不改变任何演示数据、不改写运行结果、不新增 A1/A4/A5 之外的功能点；标题点击收起 / 展开仅为窄屏避免遮挡教材正文。章节正文配图仍为课程原站只读静态 GET，与互动逻辑不发云端 API 请求的口径不变。
