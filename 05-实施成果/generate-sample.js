/* ===========================================================
   生成 05-实施成果/classroom-data/<示例课堂号>/ 下的示例/虚构归档文件。
   数据全部为虚构，由仓库根真实 JS 的 buildArchiveText() /
   buildArchiveManifest() / buildSecurityEventsText() 组装，
   便于 verify.js 对「实现口径」与「入仓文本」做一致性核验。
   运行：node 05-实施成果/generate-sample.js
   =========================================================== */
"use strict";

const fs = require("fs");
const path = require("path");
const H = require("./harness.js");

const ROOM = "ISAD-DEMO-01";           /* 示例/虚构课堂号，非生产课堂号 */
const OUT = path.join(__dirname, "classroom-data", ROOM);
const AT = "2026-12-17T09:30:00.000Z"; /* 示例/虚构时间戳 */

const SAMPLE_NOTE = "示例/虚构数据，仅用于 D5 成果展示与自动化校验；不含真实学号、凭据与答案键";

/** 以示例学生身份触发 3 次取答案键拒答，生成 3 条真实留痕事件。 */
const harness = H.createHarness({});
harness.Cloud.setIdentity("student", ROOM, "示例学生");
for(let i = 0; i < 3; i++) harness.Cloud.assertTeacherOnly("fetch_answer_key");
harness.CF.logSecurityEvent("archive_commit", "success", "archived");

const rosterRows = [
  {学号:"2503408001", 姓名:"示例甲", 专业:"信息资源管理", 状态:"正常", 备注:"",
   changed_at:AT, operator_role:"teacher", change_from:"", change_to:"正常"},
  {学号:"2503408002", 姓名:"示例乙", 专业:"", 状态:"迟到", 备注:"示例备注",
   changed_at:AT, operator_role:"teacher", change_from:"正常", change_to:"迟到"},
  {学号:"2503408003", 姓名:"示例丙", 专业:"图书馆学", 状态:"请假", 备注:"",
   changed_at:AT, operator_role:"teacher", change_from:"正常", change_to:"请假"},
  {学号:"2503408004", 姓名:"示例丁", 专业:"信息管理与信息系统", 状态:"正常", 备注:"",
   changed_at:AT, operator_role:"teacher", change_from:"", change_to:"正常"}
];
const danmakuRows = [
  {id:101, content:"示例弹幕：老师这题我再听一遍", nickname:"同学甲", visible:true, created_at:AT},
  {id:102, content:"示例弹幕：已提交答案", nickname:"同学乙", visible:true, created_at:AT},
  {id:103, content:"示例弹幕：谢谢讲解", nickname:"同学甲", visible:true, created_at:AT},
  {id:104, content:"示例弹幕：被隐藏的一条", nickname:"同学丙", visible:false, created_at:AT}
];
/* 故意带答案键与解析，用于核验 questions.json 已剔除这两列。 */
const questionRows = [
  {id:9001, stem:"示例题：需求分析阶段的核心产出是什么？",
   options:JSON.stringify(["需求规格说明书", "项目计划", "测试报告", "用户手册"]),
   published:true, created_at:AT, updated_at:AT, answer_index:1, explanation:"示例解析，不入仓"},
  {id:9002, stem:"示例题：总体设计的主要产物是什么？",
   options:JSON.stringify(["体系架构", "需求清单", "测试用例", "用户手册"]),
   published:true, created_at:AT, updated_at:AT, answer_index:0, explanation:"示例解析，不入仓"}
];
const answerRows = [
  {id:5001, question_id:9001, display_name:"同学甲", choice:0, created_at:AT},
  {id:5002, question_id:9001, display_name:"同学乙", choice:1, created_at:AT},
  {id:5003, question_id:9001, display_name:"同学丙", choice:1, created_at:AT},
  {id:5004, question_id:9001, display_name:"同学丁", choice:2, created_at:AT},
  {id:5005, question_id:9001, display_name:"同学戊", choice:3, created_at:AT},
  {id:5006, question_id:9001, display_name:"同学己", choice:4, created_at:AT} /* 无效答卷，应被过滤 */
];

const CF = harness.CF;
const artifacts = [];
function make(category, rows, options){
  const a = CF.buildArchiveText(ROOM, category, rows, AT, undefined, options || {});
  const check = CF.validateArchiveText(a, ROOM);
  if(!check.ok) throw new Error(category + " 字段/脱敏校验失败：" + check.reasons.join("；"));
  artifacts.push(a);
  return a;
}

const roster = make("roster-attendance", rosterRows);
const danmaku = make("danmaku", danmakuRows);
const questions = make("questions", questionRows);
const answers = make("answers", answerRows);
const stats = make("stats", answerRows, {question_id:9001, answer_key:{question_id:9001, answer_index:1}});

/* JSON 文件逐份标注示例性质；CSV 以 # 注释行标注，数据行仍为规范 6 字段。 */
function jsonText(artifact){
  const doc = JSON.parse(artifact.text);
  doc.sample = true;
  doc.note = SAMPLE_NOTE;
  return JSON.stringify(doc, null, 2) + "\n";
}
const statsText = stats.text.replace(/^\uFEFF/, "\uFEFF# " + SAMPLE_NOTE + "\r\n");
const securityText = (function(){
  const doc = JSON.parse(CF.buildSecurityEventsText(ROOM, harness.CF.getSecurityEvents(), AT));
  doc.sample = true;
  doc.note = SAMPLE_NOTE;
  return JSON.stringify(doc, null, 2) + "\n";
})();
const manifestText = (function(){
  const doc = CF.buildArchiveManifest(ROOM, artifacts.concat([
    {path:"classroom-data/" + ROOM + "/manifest.json", category:"manifest", cursor:0, record_count:0, source:"computed"},
    {path:"classroom-data/" + ROOM + "/security-events.json", category:"security-events", cursor:0,
     record_count:4, source:"computed"}
  ]), "");
  doc.generated_at = AT;
  doc.sample = true;
  doc.note = SAMPLE_NOTE + "；commit_sha 为空串表示示例未实际提交";
  return JSON.stringify(doc, null, 2) + "\n";
})();

fs.mkdirSync(OUT, {recursive:true});
fs.writeFileSync(path.join(OUT, "roster-attendance.json"), jsonText(roster), "utf8");
fs.writeFileSync(path.join(OUT, "danmaku.json"), jsonText(danmaku), "utf8");
fs.writeFileSync(path.join(OUT, "questions.json"), jsonText(questions), "utf8");
fs.writeFileSync(path.join(OUT, "answers.json"), jsonText(answers), "utf8");
fs.writeFileSync(path.join(OUT, "stats.csv"), statsText, "utf8");
fs.writeFileSync(path.join(OUT, "security-events.json"), securityText, "utf8");
fs.writeFileSync(path.join(OUT, "manifest.json"), manifestText, "utf8");
fs.writeFileSync(path.join(OUT, "示例说明.md"),
  "# 示例/虚构课堂归档数据\n\n" +
  "课堂号 `" + ROOM + "` 为示例/虚构，非生产课堂号；全部记录为虚构，用于 D5 成果展示与 `verify.js` 自动化校验。\n\n" +
  "字段口径见 `04-详细设计.md` §4.1.5；隐私边界：完整学号、凭据与答案键均不入仓。\n", "utf8");

process.stdout.write("已生成 7 个示例/虚构归档文件：" + OUT + "\n");
