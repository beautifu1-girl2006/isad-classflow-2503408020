/* ===========================================================
   演示控制台 · 课堂现场逐步演示辅助面板
   -----------------------------------------------------------
   本面板只做两件事：① 把示例/虚构数据喂给改动后的真实代码；
   ② 调用 window.ClassFlow / window.ClassFlowCloud 的公开方法，
      把运行结果原样显示在输出区。不伪造界面效果、不模拟截图。

   页面中运行的 classflow.js / classflow-cloud.js 为 D5 交付的
   改动后源码副本，云端 SDK 由 mock-cloud-sdk.js 在本地内存实现，
   全程无网络请求、不触碰线上云端生产数据。
   =========================================================== */
(function(){
  "use strict";

  function el(tag, cls, txt){
    var n = document.createElement(tag);
    if(cls) n.className = cls;
    if(txt !== undefined) n.textContent = txt;
    return n;
  }
  function byId(id){ return document.getElementById(id); }
  function click(sel){ var n = document.querySelector(sel); if(n) n.click(); }

  var out, badge;

  function print(title, text){
    out.textContent = "【" + title + "】\n" + String(text == null ? "(无输出)" : text);
  }
  function status(){
    var id = window.ClassFlowCloud ? window.ClassFlowCloud.getIdentity() : null;
    badge.textContent = "当前身份：" + (id ? (id.role === "teacher" ? "教师" : "学生") + " · " + id.nickname : "未进入课堂") +
      "　|　课堂：" + (window.DEMO_MOCK ? window.DEMO_MOCK.room() : "-");
  }
  function need(){
    if(!window.ClassFlow || !window.ClassFlowCloud){
      print("提示", "改进后的脚本未加载，请检查 demo/ 目录文件是否完整。");
      return false;
    }
    return true;
  }

  /* ① 打开导入弹窗并填入含脏数据的示例名单，触发真实的解析与预览 */
  function loadRoster(){
    if(!need()) return;
    var tools = byId("cfTools");
    if(tools && tools.hidden) click("#cfToggle");
    if(!byId("cfInput")) click('[data-cf="roster"]');
    var input = byId("cfInput");
    if(!input){ print("提示", "未能打开导入弹窗；请手动点击右下角 ClassFlow → 名单。"); return; }
    input.value = window.DEMO_DATA.rosterText;
    click("#cfParse");
    var v = window.ClassFlow.runImportPipeline(input.value);
    var s = window.ClassFlow.renderImportSummary(v.validation);
    print("A1 名单导入健壮性 · 真实运行结果",
      "解析耗时：" + v.elapsed_ms.toFixed(1) + " ms（示例名单 10 行）\n" +
      "解析行数：" + v.parsed.rows.length + "\n\n" +
      "汇总（renderImportSummary 输出）：\n" + stripTags(s) +
      "\n\n请在弹窗中查看：重复学号高亮 + 行号、非法学号行号提示、" +
      "专业空值填「未填写」并标注、成功 N 行 / 跳过 M 行按原因分组。\n" +
      "弹窗内「确认导入」后可用 window.ClassFlow.getRoster() 查看名单。");
    status();
  }
  function stripTags(s){
    var d = document.createElement("div");
    d.innerHTML = String(s || "");
    return (d.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
  }

  /* ② 切换身份（调用真实 setIdentity，不改变云端策略） */
  function setRole(role){
    if(!need()) return;
    window.ClassFlowCloud.setIdentity(role, window.DEMO_DATA.room,
      role === "teacher" ? "演示教师（示例）" : "演示学生（示例）");
    status();
    print("身份切换 · 真实运行结果",
      "ClassFlowCloud.setIdentity() 已执行；身份仅存 localStorage，用于 UI 角色区分。\n" +
      JSON.stringify(window.ClassFlowCloud.getIdentity(), null, 2) +
      "\n\n现在点击右下角悬浮条「互动」即可进入对应的教师端 / 学生端。\n" +
      "注意：A3 教师身份改造本期不立项，此处沿用基线口令比对口径，凭据常量已脱敏。");
  }

  /* ③ 调用真实统计与 CSV 导出 */
  function showStats(){
    if(!need()) return;
    window.ClassFlow.showStats(1);
    setTimeout(function(){
      var st = window.ClassFlow.getLastStats();
      if(!st){ print("A4 统计", "正在加载答卷，请稍候再点一次「查看统计」。"); return; }
      var csv = window.ClassFlow.exportStatsCsv(st, new Date().toISOString());
      print("A4 答题统计增强 · 真实运行结果",
        "题目 ID：" + st.question_id + "　有效答卷：" + st.total + "　空状态：" + st.empty + "\n" +
        "A–D 人数：" + st.counts.join(" / ") + "\n" +
        "A–D 占比：" + st.ratios.map(function(x){ return x.toFixed(1) + "%"; }).join(" / ") + "\n" +
        "正确率：" + st.accuracy.label + "（答对 " + st.accuracy.correct + " / " + st.accuracy.total + " 人）\n" +
        "学情提示：" + stripTags(window.ClassFlow.renderDifficultyHint(st)) + "\n\n" +
        "exportStatsCsv() 真实输出（UTF-8 含 BOM，首字符 U+FEFF）：\n" + csv.replace(/^\uFEFF/, "\\uFEFF") +
        "\n\n弹窗中的「导出 CSV」按钮为同一函数的下载入口。");
    }, 260);
  }

  /* ④ 归档文本预览：调用真实 buildArchiveText / archiveClassroomData(dryRun) */
  function archivePreview(){
    if(!need()) return;
    var room = window.DEMO_DATA.room;
    var snap = window.DEMO_MOCK.snapshot();
    var text = window.ClassFlow.buildArchiveText(room, "answers", snap.cf_answers,
      new Date().toISOString(), 0, {});
    var check = window.ClassFlow.validateArchiveText(text, room);
    print("A5 课堂过程数据入仓 · 真实组装结果（dryRun，不写任何仓库）",
      "归档路径：" + text.path + "\n" +
      "记录数：" + text.record_count + "　游标：" + text.cursor + "　来源：" + text.source + "\n" +
      "字段口径校验 validateArchiveText：" + JSON.stringify(check) + "\n\n" +
      "buildArchiveText() 输出前 40 行：\n" + text.text.split("\n").slice(0, 40).join("\n") +
      "\n\n说明：学号经 maskStudentId() 脱敏、答案键与凭据不入仓；" +
      "dryRun 仅组装文本，不调用 putOnline()，不产生 commit。\n" +
      "仓库内的真实示例归档见 05-实施成果/classroom-data/ISAD-DEMO-01/。");
  }

  /* ⑤ 安全与公平：答案列越权读取（真实权限前置 + 42501 模拟） */
  function securityProbe(){
    if(!need()) return;
    var guard = window.ClassFlowCloud.assertTeacherOnly("demo_probe");
    var p = window.ClassFlowCloud.fetchAnswerKey(1);
    Promise.resolve(p).then(function(r){
      print("安全与公平性 · 真实权限前置结果",
        "assertTeacherOnly()：" + JSON.stringify(guard.ok) + "（reason：" + (guard.reason || "无") + "）\n" +
        "fetchAnswerKey(1) 返回：" + JSON.stringify(r) + "\n" +
        "安全事件留痕（最近 3 条）：\n" +
        JSON.stringify(window.ClassFlowCloud.getSecurityEvents().slice(-3), null, 2));
    }).catch(function(e){
      print("安全与公平性 · 越权被拒绝（预期结果）",
        "assertTeacherOnly()：false\n" +
        "fetchAnswerKey(1) 拒绝原因：" + e.message + "\n" +
        "安全事件留痕（最近 3 条）：\n" +
        JSON.stringify(window.ClassFlowCloud.getSecurityEvents().slice(-3), null, 2) +
        "\n\n这正是 D4 §4.4 的判定依据：越权成功返回次数 = 0、留痕率 = 100%。\n" +
        "切换为教师身份后再执行本项，可看到仅返回 {question_id, answer_index}。");
    });
    status();
  }

  /* ⑥ 验证输出摘要：引用仓库内真实留存文件，不编造运行结果 */
  function evidence(){
    print("可复核的运行证据（来源为仓库内真实留存文件）",
      "node --check classflow.js               → 退出码 0\n" +
      "node --check classflow-cloud.js        → 退出码 0\n" +
      "node 05-实施成果/verify.js             → 22 项检查 PASS 22 / FAIL 0；验收点 20/20 通过\n" +
      "v1.0 五类功能回归                     → 5 项全绿，通过率 100%\n\n" +
      "来源：05-实施成果/验证输出/语法检查输出.md、verify运行输出.md、回归检查记录.md\n" +
      "本报告结论：06-测试报告.md（27 条用例 / 20 条执行记录 / 5 个缺陷 / 7 项回归）\n" +
      "改动清单：CHANGELOG.md（四要素 + 入仓说明六项）\n\n" +
      "本机演示页为本地 mock 环境，不产生新的云端写入；" +
      "界面截图与真实凭据注入仍按 07-部署交付.md §7.1.5 由本人在课堂现场补齐。");
  }

  function reset(){
    try {
      ["isad_classflow_roster_v1", "isad_classflow_prompted_v1",
       "isad_classflow_live_identity_v1", "isad_classflow_anon_v1",
       "isad_classflow_archive_cursor_v1", "isad_classflow_commit_queue_v1"]
        .forEach(function(k){ localStorage.removeItem(k); });
    } catch(e){}
    if(window.DEMO_MOCK) window.DEMO_MOCK.reset();
    location.reload();
  }

  function build(){
    var panel = el("div", "demo-console");
    panel.appendChild(el("div", "dc-title", "演示控制台 · 本地 mock 环境"));
    panel.appendChild(el("div", "dc-note",
      "教材页面与悬浮条为真实资源；云端 SDK 为本地内存实现，数据全部示例 / 虚构。不向任何线上环境写入数据。"));
    badge = el("div", "dc-badge", "");
    panel.appendChild(badge);

    var items = [
      ["① 载入示例名单（含脏数据）", loadRoster],
      ["② 切换为教师身份", function(){ setRole("teacher"); }],
      ["③ 切换为学生身份", function(){ setRole("student"); }],
      ["④ 查看答题统计 + CSV（题目 1）", showStats],
      ["⑤ 归档文本预览（dryRun）", archivePreview],
      ["⑥ 越权读取答案键检验", securityProbe],
      ["⑦ 查看可复核的运行证据", evidence],
      ["⑧ 重置演示环境", reset]
    ];
    var box = el("div", "dc-btns");
    items.forEach(function(it){
      var b = el("button", "dc-btn", it[0]);
      b.type = "button";
      b.addEventListener("click", it[1]);
      box.appendChild(b);
    });
    panel.appendChild(box);
    panel.appendChild(el("div", "dc-sub", "运行输出（由改动后的真实代码产生，未改写）"));
    out = el("pre", "dc-out", "点击上方按钮开始演示。建议顺序：① → ② → ④ → ⑤ → ⑥。\n\n右下角 ClassFlow 悬浮条五个按钮（名单 / 互动 / 弹幕 / 练习 / 上传）均可点击，与线上站点一致。");
    panel.appendChild(out);
    document.body.appendChild(panel);

    var css = document.createElement("style");
    css.textContent = [
      ".demo-console{position:fixed;left:16px;top:76px;width:312px;max-height:calc(100vh - 96px);overflow:auto;",
      "background:rgba(255,255,255,.96);border:1px solid rgba(15,110,140,.28);border-radius:14px;",
      "box-shadow:0 16px 42px rgba(7,30,40,.2);padding:14px 16px;z-index:9400;font:13px/1.55 system-ui,-apple-system,'Microsoft YaHei',sans-serif;color:#17323b}",
      ".dc-title{font-weight:700;font-size:15px;color:#0F6E8C;margin-bottom:6px}",
      ".dc-note{font-size:11.5px;color:#5a7078;background:#f2f8f7;border-radius:8px;padding:7px 9px;margin-bottom:8px}",
      ".dc-badge{font-size:12px;color:#1F6B5C;font-weight:600;margin-bottom:9px}",
      ".dc-btns{display:flex;flex-direction:column;gap:5px;margin-bottom:10px}",
      ".dc-btn{border:1px solid #cfe4de;background:#fff;color:#14454f;border-radius:8px;padding:7px 10px;text-align:left;cursor:pointer;font-size:12.5px;font-family:inherit;transition:.15s}",
      ".dc-btn:hover{background:#e7f4f0;border-color:#3FA796;color:#0F6E8C}",
      ".dc-sub{font-size:11.5px;color:#5a7078;font-weight:600;margin-bottom:4px}",
      ".dc-out{white-space:pre-wrap;word-break:break-word;background:#0E2F3A;color:#d9f0ec;border-radius:8px;padding:10px;font:11.5px/1.5 ui-monospace,Consolas,monospace;max-height:290px;overflow:auto;margin:0}",
      "@media(max-width:900px){.demo-console{position:static;width:auto;max-height:none;margin:12px;box-shadow:none}}"
    ].join("");
    document.head.appendChild(css);
    status();
  }

  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", build);
  } else {
    build();
  }
})();
