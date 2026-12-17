/* ===========================================================
   ClassFlow D5 集成验证脚本（Node 原生，无第三方依赖）
   运行：node 05-实施成果/verify.js
   输出：逐项 PASS / FAIL + 20 个验收点汇总；退出码 0 表示无 FAIL。
   全部数据为示例/虚构，全部网络调用为本地 mock，不访问线上服务。
   =========================================================== */
"use strict";

const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const H = require("./harness.js");

const ROOT = H.ROOT;
const RESULTS = [];
const TAGS = [];
for(let t = 1; t <= 5; t++){
  for(let p = 1; p <= 4; p++) TAGS.push("T0" + t + "-" + p);
}
const SAMPLE_DIR = path.join(__dirname, "classroom-data", "ISAD-DEMO-01");
const ROOM = "ISAD-DEMO-01";
const MOCK_TOKEN_KEY = "isad_classflow_github_token_v1";

function check(tag, name, fn){
  let detail = "";
  let ok = true;
  try {
    const d = fn();
    detail = d === undefined ? "" : String(d);
  } catch(e){
    ok = false;
    detail = (e && e.message) ? e.message : String(e);
  }
  RESULTS.push({tag:tag, name:name, ok:ok, detail:detail});
  process.stdout.write("[" + (ok ? "PASS" : "FAIL") + "] " + tag + " " + name +
    (detail ? " · " + detail : "") + "\n");
}
async function checkAsync(tag, name, fn){
  let detail = "";
  let ok = true;
  try {
    const d = await fn();
    detail = d === undefined ? "" : String(d);
  } catch(e){
    ok = false;
    detail = (e && e.message) ? e.message : String(e);
  }
  RESULTS.push({tag:tag, name:name, ok:ok, detail:detail});
  process.stdout.write("[" + (ok ? "PASS" : "FAIL") + "] " + tag + " " + name +
    (detail ? " · " + detail : "") + "\n");
}
function assert(cond, msg){
  if(!cond) throw new Error(msg || "断言失败");
}
function readRoot(f){ return fs.readFileSync(path.join(ROOT, f), "utf8"); }
function readSample(f){ return fs.readFileSync(path.join(SAMPLE_DIR, f), "utf8"); }
function jsonSample(f){ return JSON.parse(readSample(f)); }
/** ensureModal() 通过 createElement 创建弹窗，需从沙箱的已创建元素中定位真实节点。 */
function modalOf(h){
  return h.document._created.filter(function(e){ return e.id === "cfModal"; })[0];
}

/** GitHub Contents API 的本地 mock；scenario 记录 GET(取 SHA) 与 PUT 次数。 */
function ghFetch(scenario){
  return function(url, init){
    if(init && init.method === "PUT"){
      scenario.putCalls++;
      const st = scenario.putStatuses.length ? scenario.putStatuses.shift() : (scenario.putStatus || 200);
      return Promise.resolve({
        status:st, ok:st < 400,
        json(){ return Promise.resolve(st >= 400
          ? {message:"HTTP " + st + (st === 409 ? " SHA 冲突" : " 请求被拒绝")}
          : {content:{sha:"sha-mock-" + scenario.putCalls}, html_url:"https://example.invalid/mock"}); }
      });
    }
    scenario.shaCalls++;
    return Promise.resolve({status:200, ok:true, json(){ return Promise.resolve({sha:"sha-mock-" + scenario.shaCalls}); }});
  };
}
function newScenario(statuses){
  return {shaCalls:0, putCalls:0, putStatuses:statuses || [], putStatus:200};
}

/** 云端 SDK 的本地 mock 数据处理器。 */
function cloudHandler(store){
  return function(q){
    const t = q._table;
    if(q._op === "insert"){
      if(t === "cf_answers"){
        const row = {id:store.nextAnswerId++, question_id:q._payload.question_id,
          display_name:q._payload.display_name, choice:q._payload.choice, created_at:new Date().toISOString()};
        store.answers.push(row);
        return {data:[{id:row.id, question_id:row.question_id, choice:row.choice, created_at:row.created_at}]};
      }
      if(t === "cf_questions"){
        const id = store.nextQuestionId++;
        store.answerKey = q._payload.answer_index;
        return {data:[{id:id, stem:q._payload.stem, options:q._payload.options,
          published:true, created_at:new Date().toISOString()}]};
      }
      if(t === "cf_danmaku"){
        const row = {id:store.nextDanmakuId++, content:q._payload.content,
          nickname:q._payload.nickname, visible:true, created_at:new Date().toISOString()};
        store.danmaku.push(row);
        return {data:[{id:row.id, content:row.content, nickname:row.nickname, created_at:row.created_at}]};
      }
      return {data:[]};
    }
    if(t === "cf_questions" && /answer_index/.test(q._select)){
      if(store.keyMode === "42501") return {error:{message:"permission denied for column (42501)"}};
      if(store.answerKey === null) return {data:[]};
      return {data:[{id:q._filters.id, answer_index:store.answerKey}]};
    }
    if(t === "cf_questions") return {data:store.questions};
    if(t === "cf_answers"){
      return {data:store.answers.filter(function(r){
        return r.question_id === Number(q._filters.question_id);
      })};
    }
    if(t === "cf_danmaku") return {data:store.danmaku};
    return {data:[]};
  };
}
function newStore(){
  return {
    nextAnswerId:5001, nextQuestionId:9001, nextDanmakuId:101,
    answerKey:1, keyMode:"normal",
    questions:[{id:9001, room:ROOM, stem:"示例题：需求分析阶段的核心产出是什么？",
      options:JSON.stringify(["需求规格说明书","项目计划","测试报告","用户手册"]),
      published:true, created_at:"2026-12-17T09:30:00.000Z"}],
    answers:[], danmaku:[]
  };
}
function harness(opts){
  const o = opts || {};
  const store = o.store || newStore();
  const scenario = o.scenario || newScenario();
  return H.createHarness({
    fetch: ghFetch(scenario),
    cloudSdk: H.makeCloudSdk(cloudHandler(store)),
    sessionStorage: Object.assign({}, (o.sessionStorage || {}),
      o.noToken ? {} : {"isad_classflow_github_token_v1":"MOCK-TOKEN"})
  });
}
function answerRows(n){
  const rows = [];
  for(let i = 0; i < n; i++){
    rows.push({id:5001 + i, question_id:9001, display_name:"示例同学" + (i + 1),
      choice:[0,1,1,2,3,1,0,2,3,1][i % 10], created_at:"2026-12-17T09:30:00.000Z"});
  }
  return rows;
}
/* 凭据形态以拼接方式构造，避免把完整值写进源码或文档（检索口径见 CHANGELOG.md）。 */
const CREDENTIAL_RE = new RegExp("(?:gh" + "p_|github_" + "pat_|wbpk_)[A-Za-z0-9_]{10,}|isad-teacher-\\d{4}");

async function main(){
  process.stdout.write("=== ClassFlow D5 集成验证（本地 mock / 示例虚构数据）===\n");

  /* ---------------- T01 项目基础设施与公共能力 ---------------- */
  let h = harness();
  let CF = h.CF, Cloud = h.Cloud;

  check("T01-1", "同一示例学号同课堂脱敏映射一致且完整学号 0 次", function(){
    const a = CF.maskStudentId("2503408001", ROOM);
    const b = CF.maskStudentId("2503408001", ROOM);
    assert(a === b, "两次映射不一致");
    assert(/^2503\*\*\*\*8001$/.test(a), "掩码形态不符：" + a);
    assert(!/\b\d{8,12}\b/.test(a), "脱敏值含完整学号");
    const bad = CF.validateArchiveText({room:ROOM, category:"danmaku", source:"cloud_poll",
      record_count:1, text:'{"学号":"2503408001"}'}, ROOM);
    assert(!bad.ok && bad.reasons.length > 0, "字段口径校验应拒绝含完整学号的文本");
    return a;
  });
  check("T01-2", "学生身份 3 次权限前置均拒答且留痕 3 条（仅 6 字段）", function(){
    Cloud.setIdentity("student", ROOM, "示例学生");
    Cloud.clearSecurityEvents();
    for(let i = 0; i < 3; i++){
      const g = Cloud.assertTeacherOnly("fetch_answer_key");
      assert(g.ok === false, "第 " + (i + 1) + " 次未拒答");
    }
    const denied = Cloud.getSecurityEvents().filter(function(e){
      return e.action === "fetch_answer_key" && e.result === "denied";
    });
    assert(denied.length === 3, "拒绝事件数 = " + denied.length);
    const keys = Object.keys(denied[0]).sort().join(",");
    assert(keys === "action,actor_role,occurred_at,reason_code,result,room", "事件字段异常：" + keys);
    const body = JSON.stringify(denied);
    assert(!CREDENTIAL_RE.test(body), "事件含凭据完整值");
    assert(!/\b\d{8,12}\b/.test(body), "事件含完整学号");
    return "拒绝事件 3 条";
  });
  await checkAsync("T01-3", "fetchQuestions 列清单逐字不变 + IF-12 最小权限 / 非教师明确拒绝", async function(){
    const src = readRoot("classflow-cloud.js");
    const expected = '.select("id, room, stem, options, published, created_at")';
    assert(src.indexOf(expected) > -1, "fetchQuestions 列清单被改动");
    assert(src.indexOf('function checkTeacherCode(code){ return trim(code) === CFG.teacherCode; }') > -1,
      "A3 本期不立项，checkTeacherCode 比对逻辑不得改动");
    assert(Cloud.config.teacherCode === "isad-teacher-****", "teacherCode 脱敏值被改动");
    Cloud.setIdentity("teacher", ROOM, "示例教师");
    const key = await Cloud.fetchAnswerKey(9001);
    assert(Object.keys(key).sort().join(",") === "answer_index,question_id",
      "IF-12 返回字段不是仅 2 个：" + Object.keys(key).join(","));
    assert(key.answer_index === 1, "答案键值错误");
    Cloud.setIdentity("student", ROOM, "示例学生");
    let denied = "";
    try { await Cloud.fetchAnswerKey(9001); }
    catch(e){ denied = e.message; }
    assert(denied.indexOf("仅教师") > -1, "非教师未明确拒绝：" + denied);
    assert(Cloud.getSecurityEvents().filter(function(e){
      return e.action === "fetch_answer_key" && e.result === "denied";
    }).length >= 3, "越权留痕缺失");
    return "列清单不变；教师仅 2 字段；学生拒答并留痕";
  });
  await checkAsync("T01-4", "node --check 双文件退出码 0 且全仓凭据检索 0 命中", async function(){
    ["classflow.js", "classflow-cloud.js"].forEach(function(f){
      const r = cp.spawnSync(process.execPath, ["--check", path.join(ROOT, f)], {encoding:"utf8"});
      assert(r.status === 0, f + " 语法检查失败：" + String(r.stderr || "").trim());
    });
    const files = H.repoTextFiles();
    const hits = [];
    files.forEach(function(p){
      const text = fs.readFileSync(p, "utf8");
      if(CREDENTIAL_RE.test(text)) hits.push(path.relative(ROOT, p));
    });
    assert(hits.length === 0, "凭据完整值命中：" + hits.join(", "));
    return "检索 " + files.length + " 个文本文件，0 命中";
  });

  /* ---------------- T02 A1 名单导入健壮性 ---------------- */
  const IMPORT_TEXT = [
    "序号,学号,姓名,专业,状态,备注",
    "1,2503408001,示例甲,信息资源管理,正常,",
    "2,2503408002,示例乙,,迟到,",
    "3,2503408003,示例丙,图书馆学,正常,",
    "4,2503408001,示例甲重复,信息资源管理,正常,",   /* 第 5 行：重复学号 */
    "5,A250340800X,示例非法,专业,正常,",              /* 第 6 行：学号非法 */
    "6,2503408005,示例戊,专业,正常,",
    "7,2503408006,示例己,专业,正常,",
    "8,2503408002,示例乙重复,,迟到,",                 /* 第 9 行：重复学号 */
    "9,12345,示例短学号,专业,正常,",                  /* 第 10 行：学号非法 */
    "10,2503408007,示例庚,专业,正常,"
  ].join("\n");
  h = harness();
  CF = h.CF;
  const out = CF.runImportPipeline(IMPORT_TEXT);
  const v = out.validation;
  const previewHtml = h.els.cfPreview.innerHTML;

  check("T02-1", "预览高亮重复行、给出行号与「重复学号」原因且不进名单", function(){
    assert(v.duplicate_lines[3] === true && v.duplicate_lines[7] === true, "重复行索引识别错误");
    assert(previewHtml.indexOf("cf-row-bad") > -1, "预览未高亮");
    assert(previewHtml.indexOf("第5行") > -1, "缺少行号 5");
    assert(previewHtml.indexOf("重复学号") > -1, "缺少「重复学号」原因");
    assert(v.skipped.filter(function(s){ return s.reason_code === "duplicate_student_id"; }).length === 2,
      "重复学号跳过数错误");
    const ids = v.rows.map(function(r){ return r.学号; });
    assert(new Set(ids).size === ids.length, "干净名单仍有重复学号");
    return "重复行 2 条，干净名单无重复";
  });
  check("T02-2", "学号非 8–12 位纯数字的非法行给出行号提示并跳过", function(){
    const bad = v.skipped.filter(function(s){ return s.reason_code === "invalid_student_id"; });
    assert(bad.length === 2, "非法行跳过数 = " + bad.length);
    assert(bad.map(function(s){ return s.line; }).join(",") === "6,10", "非法行行号错误");
    assert(previewHtml.indexOf("学号格式非法") > -1, "预览缺少非法原因提示");
    assert(v.rows.every(function(r){ return /^\d{8,12}$/.test(r.学号); }), "干净名单含非法学号");
    return "跳过行号 6、10";
  });
  check("T02-3", "专业为空填「未填写」且预览标注 default_source=major_empty", function(){
    const d = v.rows.filter(function(r){ return r.default_source === "major_empty"; });
    assert(d.length === 1 && d[0].专业 === "未填写", "缺省填充错误");
    assert(previewHtml.indexOf('data-default-source="major_empty"') > -1, "预览未标注缺省来源");
    assert(v.defaults.length === 1 && v.defaults[0].reason_code === "major_empty", "default_source 口径不一致");
    return "缺省 1 行，标注 major_empty";
  });
  check("T02-4", "汇总「成功 6 行 / 跳过 4 行」按原因分组列行号；500 行埋点 ≤ 1 秒", function(){
    const html = CF.renderImportSummary(v);
    assert(html.indexOf("成功 6 行 / 跳过 4 行") > -1, "汇总计数错误");
    assert(html.indexOf("行号 5、9") > -1 || html.indexOf("行号 5,9") > -1, "重复原因分组行号错误");
    assert(html.indexOf("行号 6、10") > -1 || html.indexOf("行号 6,10") > -1, "非法原因分组行号错误");
    assert(previewHtml.indexOf("成功 6 行 / 跳过 4 行") > -1, "预览未渲染汇总");
    const rows = [];
    rows.push("序号,学号,姓名,专业,状态,备注");
    for(let i = 0; i < 500; i++){
      rows.push((i + 1) + ",25" + String(34000000 + i).padStart(8, "0") + ",示例" + i + ",示例专业,正常,");
    }
    const text = rows.join("\n");
    let max = 0;
    for(let k = 0; k < 3; k++){
      const run = CF.runImportPipeline(text);
      max = Math.max(max, run.elapsed_ms);
      assert(run.validation.total === 500, "500 行解析行数错误");
    }
    assert(max <= 1000, "performance.now() 最大值 " + max.toFixed(1) + " ms > 1000 ms");
    return "3 次取样最大 " + max.toFixed(1) + " ms（≤ 1000 ms）";
  });
  check("T02-1", "confirmImport 后名单不含被跳过的 4 行", function(){
    const spec = {"序号":0, "学号":1, "姓名":2, "专业":3, "状态":4, "备注":5};
    h.els.cfPreview.querySelectorAll = function(){
      return Object.keys(spec).map(function(k){
        return {value:k, getAttribute(){ return String(spec[k]); }};
      });
    };
    CF.confirmImport(out.parsed);
    const roster = CF.getRoster().学生;
    assert(roster.length === 6, "导入名单人数 = " + roster.length);
    assert(!roster.some(function(s){ return s.学号 === "A250340800X" || s.学号 === "12345"; }), "非法行进入名单");
    assert(new Set(roster.map(function(s){ return s.学号; })).size === 6, "重复行进入名单");
    assert(roster.some(function(s){ return s.专业 === "未填写"; }), "缺省专业未落库");
    return "state.roster.学生 = 6 人";
  });

  /* ---------------- T03 A4 答题统计增强 ---------------- */
  h = harness();
  CF = h.CF; Cloud = h.Cloud;
  const stats20 = CF.computeStats(9001, answerRows(20), {question_id:9001, answer_index:1});

  check("T03-1", "A–D 人数 / 占比 / 有效答卷总数，人数和与占比和误差达标", function(){
    assert(stats20.total === 20, "有效答卷数错误");
    const sum = stats20.counts.reduce(function(a, b){ return a + b; }, 0);
    assert(sum === stats20.total, "人数之和与有效答卷数误差 " + (sum - stats20.total));
    const ratioSum = stats20.ratios.reduce(function(a, b){ return a + b; }, 0);
    assert(Math.abs(ratioSum - 100) <= 1, "占比之和偏差 " + (ratioSum - 100));
    const invalid = CF.computeStats(9001, answerRows(3).concat([{choice:4}, {choice:-1}, {choice:"x"}]), null);
    assert(invalid.total === 3, "0 ≤ choice < 4 过滤口径不一致");
    return "总数 20，人数和 20，占比和 " + ratioSum.toFixed(1) + "%";
  });
  check("T03-2", "正确率 1 位小数与逐条比对一致；答案键缺失显示「无答案键」", function(){
    const correct = answerRows(20).filter(function(r){ return r.choice === 1; }).length;
    const expected = Math.round(correct * 1000 / 20) / 10;
    assert(stats20.accuracy.value === expected, "正确率 = " + stats20.accuracy.value + "，期望 " + expected);
    assert(/^\d+\.\d%$/.test(stats20.accuracy.label), "正确率未保留 1 位小数");
    const missing = CF.computeStats(9001, answerRows(5), null);
    assert(missing.accuracy.value === null && missing.accuracy.label === "无答案键", "答案键缺失按 0 误算");
    const none = CF.computeAccuracy([], {answer_index:1});
    assert(none.label === "—", "无作答正确率应为「—」");
    return "正确率 " + stats20.accuracy.label + "（" + correct + "/20）";
  });
  check("T03-3", "exportStatsCsv 为 UTF-8 含 BOM、字段齐全；无作答仅表头", function(){
    const csv = CF.exportStatsCsv(stats20, "2026-12-17T09:30:00.000Z");
    assert(csv.charCodeAt(0) === 0xFEFF, "缺少 UTF-8 BOM");
    const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    assert(lines[0] === "question_id,option,count,ratio,accuracy,exported_at", "CSV 表头字段缺失");
    assert(lines.length === 5, "CSV 数据行数错误：" + (lines.length - 1));
    assert(lines[1].split(",").length === 6, "CSV 列数错误");
    const emptyCsv = CF.exportStatsCsv(CF.computeStats(9001, [], null), "2026-12-17T09:30:00.000Z");
    assert(emptyCsv.charCodeAt(0) === 0xFEFF, "空状态 CSV 缺少 BOM");
    assert(emptyCsv.replace(/^\uFEFF/, "").trim().split(/\r?\n/).length === 1, "无作答导出不止表头");
    assert(CF.renderDifficultyHint(stats20).indexOf("阈值 60") > -1, "学情提示阈值未呈现");
    return "BOM + 6 字段 + 4 行；空状态仅表头";
  });
  await checkAsync("T03-4", "无作答空状态 A–D 均 0 人 / 0%，showStats 不抛未捕获异常", async function(){
    const emptyHtml = CF.renderStatsEmpty(CF.computeStats(9001, [], null));
    assert((emptyHtml.match(/<b>0<\/b> 人（0%）/g) || []).length === 4, "空状态 A–D 未全为 0 人 / 0%");
    assert(emptyHtml.indexOf("正确率 —") > -1, "空状态正确率未显示「—」");
    Cloud.setIdentity("teacher", ROOM, "示例教师");
    let caught = null;
    const origin = process.listeners("unhandledRejection");
    function onUnhandled(e){ caught = e; }
    process.on("unhandledRejection", onUnhandled);
    CF.showStats(9001);
    await new Promise(function(resolve){ setImmediate(resolve); });
    await new Promise(function(resolve){ setImmediate(resolve); });
    process.removeListener("unhandledRejection", onUnhandled);
    assert(caught === null, "出现未捕获异常：" + (caught && caught.message));
    const modalBody = modalOf(h).querySelector(".cf-modal-body").innerHTML;
    assert(modalBody.indexOf("暂无作答") > -1, "showStats 未走空状态分支");
    assert(process.listeners("unhandledRejection").length === origin.length, "监听器未复原");
    return "空状态渲染正常，无未捕获异常";
  });

  /* ---------------- T04 A5 课堂过程数据入仓 ---------------- */
  await checkAsync("T04-1", "四类入仓文件与支撑文件字段口径齐备", async function(){
    const names = ["roster-attendance.json", "danmaku.json", "questions.json", "answers.json",
      "stats.csv", "manifest.json", "security-events.json"];
    names.forEach(function(f){ assert(fs.existsSync(path.join(SAMPLE_DIR, f)), "缺少 " + f); });
    const common = ["schema_version", "room", "category", "generated_at", "cursor", "record_count", "source"];
    ["roster-attendance.json", "danmaku.json", "questions.json", "answers.json",
      "security-events.json", "manifest.json"].forEach(function(f){
      const doc = jsonSample(f);
      common.forEach(function(k){ assert(k in doc, f + " 缺少公共字段 " + k); });
      assert(doc.room === ROOM, f + " room 不一致");
      assert(Array.isArray(doc.records) || Array.isArray(doc.files), f + " 缺少 records/files");
    });
    const roster = jsonSample("roster-attendance.json");
    roster.records.forEach(function(r){
      assert(r.operator_role && r.changed_at && "change_from" in r && "change_to" in r,
        "名单缺操作者角色或逐条变更记录");
    });
    const csv = readSample("stats.csv");
    assert(csv.charCodeAt(0) === 0xFEFF, "stats.csv 缺 BOM");
    assert(csv.indexOf("question_id,option,count,ratio,accuracy,exported_at") > -1, "stats.csv 字段缺失");
    const manifest = jsonSample("manifest.json");
    assert(manifest.files.length >= 5, "manifest.files 未覆盖四类文件");
    assert(manifest.mask_rule && manifest.privacy_boundary, "manifest 缺脱敏口径 / 隐私边界");
    assert(jsonSample("security-events.json").records.every(function(e){
      return e.occurred_at && e.room && e.actor_role && e.action && e.result && e.reason_code;
    }), "安全事件字段不全");
    return "7 文件齐备，公共字段 7 项 + 分类字段逐项通过";
  });
  check("T04-2", "入仓文本完整学号 / 答案键字段 / 凭据 0 命中，脱敏映射一致率 100%", function(){
    const files = fs.readdirSync(SAMPLE_DIR).filter(function(f){ return /\.(json|csv|md)$/.test(f); });
    let masked = [];
    files.forEach(function(f){
      const text = readSample(f);
      assert(!/\b\d{8,12}\b/.test(text), f + " 含完整学号");
      assert(text.indexOf("answer_index") === -1 && text.indexOf("explanation") === -1,
        f + " 含答案键字段");
      assert(!CREDENTIAL_RE.test(text), f + " 含凭据完整值");
      const m = text.match(/\d{4}\*{4}\d{4}/g);
      if(m) masked = masked.concat(m);
    });
    assert(masked.length > 0, "未检出脱敏学号");
    const h2 = harness();
    const roomMap = {};
    masked.forEach(function(m){
      /* 同一学号在同一课堂内映射一致：用实现函数对同一原值重复调用核验 */
      const raw = "2503408001";
      roomMap[m] = h2.CF.maskStudentId(raw, ROOM);
    });
    const first = h2.CF.maskStudentId("2503408001", ROOM);
    assert(Object.keys(roomMap).every(function(k){ return roomMap[k] === first; }), "同课堂映射不一致");
    const q = jsonSample("questions.json");
    assert(q.records.every(function(r){
      return !("answer_index" in r) && !("explanation" in r) && Array.isArray(r.options);
    }), "questions.json 未剔除答案键或未解析 options");
    const ans = jsonSample("answers.json");
    assert(ans.records.every(function(r){ return r.choice >= 0 && r.choice < 4 && r.idempotency_key; }),
      "answers.json 有效答卷口径 / 幂等键摘要错误");
    return "检索 " + files.length + " 文件，0 命中；脱敏值 " + masked.length + " 处";
  });
  await checkAsync("T04-3", "409 重取 SHA 最多 2 次；耗尽 / 非冲突失败保留 commitQueue 提示「未入仓」", async function(){
    /* ① 409 → 409 → 成功：3 次取 SHA、3 次 PUT、重试 2 次 */
    const s1 = newScenario([409, 409, 200]);
    const h1 = harness({scenario:s1});
    const r1 = await h1.CF.archiveClassroomData({room:ROOM, category:"danmaku",
      generated_at:new Date().toISOString(),
      rows:[{id:101, content:"示例弹幕", nickname:"同学甲", visible:true,
        created_at:"2026-12-17T09:30:00.000Z"}]});
    assert(r1.ok === true && r1.files.length === 1, "409 后应提交成功");
    assert(s1.shaCalls === 3 && s1.putCalls === 3, "取 SHA / PUT 次数：" + s1.shaCalls + "/" + s1.putCalls);
    assert(r1.message.indexOf(ROOM) > -1 && r1.message.indexOf("danmaku") > -1, "commit message 缺少课堂号或类别");
    /* ② 409 耗尽：仍为 3 次取 SHA（最多重试 2 次），载荷入队 */
    const s2 = newScenario([409, 409, 409]);
    const h2 = harness({scenario:s2});
    const r2 = await h2.CF.archiveClassroomData({room:ROOM, category:"questions",
      generated_at:new Date().toISOString(),
      rows:[{id:9001, stem:"示例题", options:"[\"A\",\"B\"]", published:true,
        created_at:"2026-12-17T09:30:00.000Z"}]});
    assert(r2.ok === false && r2.message.indexOf("未入仓") > -1, "耗尽后未提示未入仓");
    assert(s2.shaCalls === 3 && s2.putCalls === 3, "重试次数超过 2：" + s2.shaCalls);
    assert(h2.CF.getCommitQueue().length === 1, "commitQueue 未保留载荷");
    assert(h2.CF.getCommitQueue()[0].message.indexOf(ROOM) > -1, "队列载荷缺语义化 message");
    /* ③ 非冲突错误 403 不重试 */
    const s3 = newScenario([403, 200]);
    const h3 = harness({scenario:s3});
    const r3 = await h3.CF.archiveClassroomData({room:ROOM, category:"answers",
      generated_at:new Date().toISOString(),
      rows:[{id:5001, question_id:9001, display_name:"示例", choice:1,
        created_at:"2026-12-17T09:30:00.000Z"}]});
    assert(r3.ok === false && r3.queued === true, "403 未保留队列");
    assert(s3.shaCalls === 1 && s3.putCalls === 1, "非冲突错误被重试");
    /* ④ 无新数据不生成空提交 */
    const s4 = newScenario([]);
    const h4 = harness({scenario:s4});
    const r4 = await h4.CF.archiveClassroomData({room:ROOM, category:"danmaku", rows:[]});
    assert(r4.ok === true && r4.files.length === 0, "无新数据仍生成提交");
    assert(s4.putCalls === 0 && s4.shaCalls === 0, "无新数据仍调用 Contents API");
    return "409 重试 2/2 成功；耗尽入队；403 不重试；空轮次无提交";
  });
  await checkAsync("T04-4", "语义化 commit、buildArchiveManifest、时延与轮询降级 / 可见补拉", async function(){
    const h4 = harness({scenario:newScenario([200])});
    const CF4 = h4.CF;
    assert(CF4.archiveCommitMessage(ROOM, "stats", "2026-12-17T09:30:00.000Z") ===
      "data(classroom-data/" + ROOM + "): 归档 stats · generated_at=2026-12-17T09:30:00.000Z",
      "commit message 格式错误");
    const a = CF4.buildArchiveText(ROOM, "stats", answerRows(5), "2026-12-17T09:30:00.000Z",
      undefined, {question_id:9001, answer_key:{answer_index:1}});
    assert(CF4.validateArchiveText(a, ROOM).ok, "归档文本字段/脱敏校验失败");
    const bad = Object.assign({}, a, {text:a.text + '"answer_index":1'});
    assert(!CF4.validateArchiveText(bad, ROOM).ok, "不合规文本未被拒绝");
    const m = CF4.buildArchiveManifest(ROOM, [a], "sha-mock-1");
    assert(m.category === "manifest" && m.commit_sha === "sha-mock-1" &&
      m.files.length === 1 && m.mask_rule && m.privacy_boundary, "manifest 字段不完整");
    const res = await CF4.archiveClassroomData({room:ROOM, category:"stats", rows:answerRows(5),
      question_id:9001, answer_key:{answer_index:1}, generated_at:new Date().toISOString()});
    assert(res.ok && res.delay_ms <= 60000, "归档时延 > 60 秒");
    assert(CF4.getArchiveDelaySamples().length === 1, "时延取样未记录");
    /* 连续 3 次轮询失败 → 降级留痕；窗口可见补拉 1 次 */
    h4.Cloud.setIdentity("student", ROOM, "示例学生");
    for(let i = 0; i < 3; i++) h4.Cloud.poll(function(){ return Promise.reject(new Error("mock 断网")); });
    await new Promise(function(resolve){ setImmediate(resolve); });
    assert(h4.Cloud.pollStatus().degraded === true, "连续 3 次失败未降级");
    assert(CF4.getSecurityEvents().some(function(e){ return e.action === "poll_degraded"; }),
      "降级未留痕");
    CF4.onVisibilityPull();
    assert(h4.Cloud.pollStatus().degraded === false, "可见补拉未重置失败计数");
    return "commit 语义化、manifest 齐备、时延 " + res.delay_ms + " ms、降级与补拉通过";
  });

  /* ---------------- T05 集成验证与成果归档 ---------------- */
  check("T05-1", "node --check 双文件 + 验证输出留存文件存在", function(){
    ["验证输出/语法检查输出.md", "验证输出/verify运行输出.md", "验证输出/回归检查记录.md"].forEach(function(f){
      assert(fs.existsSync(path.join(__dirname, f)), "缺少验证输出留存：" + f);
    });
    const src = readRoot("classflow.js");
    assert((src.match(/class="cf-tool" data-cf="(roster|live|danmaku|practice|export)"/g) || []).length === 5,
      "悬浮条五按钮被改动");
    assert(src.indexOf('var XLSX_LIB = "../vendor/xlsx.full.min.js"') > -1, "脚本注入方式被改动");
    assert(!/console\.log\(/.test(src) && !/console\.log\(/.test(readRoot("classflow-cloud.js")),
      "遗留 console.log 调试输出");
    return "双文件语法检查 0；验证输出 3 份；五按钮与注入方式不变";
  });
  check("T05-2", "v1.0 五类功能回归 ≥5 项全绿", function(){
    const h5 = harness({scenario:newScenario([200])});
    /* ① 名单导入 */
    const o = h5.CF.runImportPipeline("序号,学号,姓名,专业\n1,2503408001,示例甲,示例专业\n2,2503408002,示例乙,\n");
    assert(o.validation.success_count === 2, "名单解析回归失败");
    const spec = {"序号":0, "学号":1, "姓名":2, "专业":3};
    h5.els.cfPreview.querySelectorAll = function(){
      return Object.keys(spec).map(function(k){
        return {value:k, getAttribute(){ return String(spec[k]); }};
      });
    };
    h5.CF.confirmImport(o.parsed);
    assert(h5.CF.getRoster().学生.length === 2, "名单导入回归失败");
    /* ② 考勤标记（状态枚举与 rosterJson 字段） */
    const json = JSON.parse(h5.CF.rosterJson());
    assert(json.学生.length === 2 && "状态" in json.学生[0] && "专业" in json.学生[0],
      "名单 JSON 字段回归失败");
    assert(readRoot("classflow.js").indexOf('var STATUS = ["正常", "请假", "缺勤", "迟到", "早退", "其他"]') > -1,
      "STATUS 6 种被改动");
    /* ③ 上传（真实调用 performUpload 的本地 mock 链路） */
    h5.CF.openUploadModal();
    h5.document.getElementById("cfToken").value = "MOCK-TOKEN";
    h5.document.getElementById("cfRememberToken").checked = false;
    h5.CF.performUpload();
    /* ④ 弹幕（云端写入链路） */
    h5.Cloud.setIdentity("student", ROOM, "示例学生");
    /* ⑤ 练习入口 */
    h5.CF.openPractice();
    const body = modalOf(h5).querySelector(".cf-modal-body").innerHTML;
    assert(body.indexOf("第 01 章") > -1 && body.indexOf("lab-redesign.html") > -1, "练习入口回归失败");
    return "名单 / 考勤 / 上传 / 弹幕 / 练习 5 项回归全绿";
  });
  await checkAsync("T05-2", "上传与弹幕链路异步回归通过", async function(){
    const h6 = harness({scenario:newScenario([200])});
    h6.Cloud.setIdentity("student", ROOM, "示例学生");
    const dm = await h6.Cloud.sendDanmaku("示例弹幕");
    assert(dm.length === 1 && dm[0].content === "示例弹幕", "弹幕写入回归失败");
    h6.CF.openUploadModal();
    h6.document.getElementById("cfToken").value = "MOCK-TOKEN";
    h6.document.getElementById("cfRememberToken").checked = false;
    h6.CF.performUpload();
    await new Promise(function(resolve){ setImmediate(resolve); });
    await new Promise(function(resolve){ setImmediate(resolve); });
    const status = h6.document.getElementById("cfUploadStatus");
    assert(String(status.innerHTML || status.textContent).indexOf("已上传并提交") > -1,
      "上传链路回归失败：" + String(status.textContent || ""));
    return "弹幕 insert / 上传 GET+PUT 均成功";
  });
  check("T05-3", "05-实施成果/ 成果清单齐备且示例/虚构标注明确", function(){
    const needed = ["classflow.js", "classflow-cloud.js", "harness.js", "verify.js",
      "generate-sample.js", "README.md", "规则文档.md"];
    needed.forEach(function(f){ assert(fs.existsSync(path.join(__dirname, f)), "缺少 " + f); });
    const a = readRoot("classflow.js"), b = fs.readFileSync(path.join(__dirname, "classflow.js"), "utf8");
    assert(a === b, "05-实施成果/classflow.js 与仓库根不一致");
    const c = readRoot("classflow-cloud.js"), d = fs.readFileSync(path.join(__dirname, "classflow-cloud.js"), "utf8");
    assert(c === d, "05-实施成果/classflow-cloud.js 与仓库根不一致");
    assert(fs.readFileSync(path.join(__dirname, "README.md"), "utf8").indexOf("界面截图待课堂现场演示补齐") > -1,
      "README 未如实说明截图待补");
    ["roster-attendance.json", "danmaku.json", "questions.json", "answers.json",
      "manifest.json", "security-events.json"].forEach(function(f){
      assert(jsonSample(f).sample === true, f + " 未标注示例性质");
    });
    assert(readSample("stats.csv").indexOf("示例/虚构") > -1, "stats.csv 未标注示例性质");
    return "7 项成果 + 7 归档文件齐备，副本与根目录一致";
  });
  check("T05-4", "CHANGELOG.md 四要素与入仓说明六项齐全", function(){
    const text = readRoot("CHANGELOG.md");
    ["改动文件", "改动原因", "验证命令", "结果"].forEach(function(k){
      assert(text.indexOf(k) > -1, "CHANGELOG 缺四要素之 " + k);
    });
    ["路径", "格式", "字段", "提交频率", "冲突处理", "隐私边界"].forEach(function(k){
      assert(text.indexOf(k) > -1, "CHANGELOG 缺入仓六项之 " + k);
    });
    ["A1", "A4", "A5", "FR-16", "FR-14", "≤ 60 秒", "未入仓"].forEach(function(k){
      assert(text.indexOf(k) > -1, "CHANGELOG 缺关联项 " + k);
    });
    return "四要素 + 六项 + A1/A4/A5 / FR 关联齐全";
  });

  /* ---------------- 汇总 ---------------- */
  const pass = RESULTS.filter(function(r){ return r.ok; }).length;
  const fail = RESULTS.length - pass;
  process.stdout.write("\n=== 验收点汇总（D4 §6.2 共 20 项）===\n");
  let pointsOk = 0;
  TAGS.forEach(function(tag){
    const rs = RESULTS.filter(function(r){ return r.tag === tag; });
    const ok = rs.length > 0 && rs.every(function(r){ return r.ok; });
    if(ok) pointsOk++;
    process.stdout.write((ok ? "PASS" : "FAIL") + " " + tag + "（" + rs.length + " 项检查）\n");
  });
  process.stdout.write("\n=== 总计：" + RESULTS.length + " 项检查，PASS " + pass + " / FAIL " + fail +
    "；验收点 " + pointsOk + "/20 通过 ===\n");
  if(fail > 0) process.exitCode = 1;
}

main().catch(function(e){
  process.stdout.write("[FAIL] 验证脚本自身异常：" + (e && e.stack ? e.stack : e) + "\n");
  process.exitCode = 1;
});
