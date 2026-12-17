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
  /* 演示环境教师口令：即 demo/classflow-cloud.js 中已脱敏的 CFG.teacherCode 占位值本身。
     它是脱敏后的公开占位串，不是真实凭据，也不作安全鉴权；仅为让「切换身份」UI 的
     checkTeacherCode() 校验链路可现场走通。完整值不写入本仓库任何提交物。 */
  var DEMO_TEACHER_CODE = "isad-teacher-****";

  var LAST_ERROR = "";
  function print(title, text){
    var s = "【" + title + "】\n" + String(text == null ? "(无输出)" : text);
    if(out) out.textContent = s;
    else if(badge) badge.textContent = s.split("\n")[0];
  }
  function status(){
    if(!badge) return;
    var id = window.ClassFlowCloud ? window.ClassFlowCloud.getIdentity() : null;
    var miss = missing();
    badge.textContent = "环境：" + (miss.length ? "异常（缺 " + miss.join("、") + "）" : "就绪") +
      "　|　当前身份：" + (id ? (id.role === "teacher" ? "教师" : "学生") + " · " + id.nickname : "未进入课堂") +
      "　|　课堂：" + (window.DEMO_MOCK ? window.DEMO_MOCK.room() : "-");
    badge.style.color = miss.length ? "#B4232A" : "#1F6B5C";
  }
  /* 依赖自检：把「点了没反应」变成明确的诊断文字 */
  function missing(){
    var m = [];
    if(!window.ClassFlow) m.push("classflow.js");
    if(!window.ClassFlowCloud) m.push("classflow-cloud.js");
    if(!window.DEMO_MOCK) m.push("mock-cloud-sdk.js");
    if(!window.DEMO_DATA) m.push("demo-data.js");
    return m;
  }
  function diagnose(){
    var miss = missing();
    if(!miss.length) return "";
    return "【环境自检 · 未就绪】\n缺少脚本：" + miss.join("、") + "\n\n" +
      "常见原因：只保存了单个 .html 文件、在 GitHub 仓库文件列表里直接点开源码、" +
      "或 demo/ 目录不完整，导致同目录下的 JS 依赖没有加载。\n\n" +
      "正确打开方式：\n" +
      "1) 线上（推荐）：https://beautifu1-girl2006.github.io/isad-classflow-2503408020/ →「进入演示 →」\n" +
      "2) 本地完整仓库：Code → Download ZIP 解压整个文件夹，双击根目录 index.html；" +
      "或在仓库根执行 python -m http.server 8000 后访问 http://localhost:8000/\n\n" +
      "诊断要点：本控制台须与 demo-data.js / mock-cloud-sdk.js / app.js / " +
      "classflow-cloud.js / classflow.js 放在同一目录树中，按页面尾部顺序加载。";
  }
  function need(){
    var miss = missing();
    if(miss.length){
      print("环境自检 · 无法运行", diagnose() || ("缺少脚本：" + miss.join("、")));
      status();
      return false;
    }
    return true;
  }
  /* 统一异常兜底：任何按钮出错都必须在输出区给出反馈，不允许静默无反应 */
  function guard(label, fn){
    return function(){
      try {
        var r = fn();
        if(r && typeof r.then === "function"){
          Promise.resolve(r).catch(function(e){
            LAST_ERROR = String(e && e.stack || e);
            print("运行错误 · " + label, LAST_ERROR + "\n\n" + diagnose());
            status();
          });
        }
        status();
      } catch(e){
        LAST_ERROR = String(e && e.stack || e);
        print("运行错误 · " + label, LAST_ERROR + "\n\n" + diagnose());
        status();
      }
    };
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
      "【教师口令怎么用】本按钮是直接调用 setIdentity() 的快捷方式；若要走真实 UI 校验链路，\n" +
      "请点 ⑨：会打开「进入课堂互动」弹窗、自动填入身份/课堂号/昵称与演示口令，再由\n" +
      "checkTeacherCode() 真实比对后进入教师端。演示口令为脱敏占位串 " + DEMO_TEACHER_CODE + "\n" +
      "（与 demo/classflow-cloud.js 的 CFG.teacherCode 一致），不是真实凭据、不作安全鉴权，\n" +
      "完整值不写入本仓库任何提交物。注意：A3 教师身份改造本期不立项，凭据常量仅作脱敏。");
  }

  /* ③ 调用真实统计与 CSV 导出 */
  function showStats(){
    if(!need()) return;
    window.ClassFlow.showStats(1);
    setTimeout(guard("④ 统计", function(){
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
    }), 260);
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

  /* ⑨ 走真实 UI 的口令校验链路：进入课堂互动弹窗 → 填教师身份与演示口令 → enterLive() */
  function uiTeacherLogin(){
    if(!need()) return;
    window.ClassFlowCloud.clearIdentity();
    var tools = byId("cfTools");
    if(tools && tools.hidden) click("#cfToggle");
    click('[data-cf="live"]');
    var role = byId("cfLiveRole");
    if(!role){ print("提示", "未能打开「进入课堂互动」弹窗，请手动点右下角 ClassFlow → 互动。"); return; }
    role.value = "teacher";
    role.dispatchEvent(new Event("change"));
    byId("cfLiveRoom").value = window.DEMO_DATA.room;
    byId("cfLiveName").value = "演示教师（示例）";
    byId("cfTeacherCode").value = DEMO_TEACHER_CODE;
    click('[data-cf-modal="liveEnter"]');
    status();
    print("教师身份切换 · 真实 UI 口令校验结果",
      "已打开「进入课堂互动」弹窗并自动填入：身份=教师、课堂号=" + window.DEMO_DATA.room +
      "、昵称=演示教师（示例）、教师口令=" + DEMO_TEACHER_CODE + "（脱敏占位串）。\n" +
      "checkTeacherCode() 真实比对结果：" +
      JSON.stringify(window.ClassFlowCloud.checkTeacherCode(DEMO_TEACHER_CODE)) + "\n" +
      "enterLive() 已执行 → setIdentity() + startLiveSync() + 教师端面板。当前身份：\n" +
      JSON.stringify(window.ClassFlowCloud.getIdentity(), null, 2) +
      "\n\n口令边界：教师口令仅用于本机切换演示角色，不写入云端、不作安全鉴权；\n" +
      "A3 教师身份改造本期不立项（04-详细设计.md §4.4 有替换方案与残余风险）。\n" +
      "如需手动重试：右下角 ClassFlow → 互动 → 切换身份，选择「教师」后输入上述脱敏占位串。");
  }

  /* ⑩ 把示例题目填进真实的「发布随堂题」表单，由操作者点「发布题目」写入本地 mock */
  function fillQuestion(){
    if(!need()) return;
    var id = window.ClassFlowCloud.getIdentity();
    if(!id || id.role !== "teacher"){
      print("提示", "请先点 ② 或 ⑨ 切换为教师身份，再载入示例题目。"); return;
    }
    click('[data-cf="live"]');
    var stem = byId("cfQStem"), opts = byId("cfQOpts"), ans = byId("cfQAnswer");
    if(!stem || !opts || !ans){ print("提示", "未能打开教师端发布表单，请手动点悬浮条「互动」。"); return; }
    var q = window.DEMO_DATA.questions[1];
    stem.value = q.stem;
    opts.value = JSON.parse(q.options).join("\n");
    ans.value = String(q.answer_index);
    print("示例题目已填入真实发布表单",
      "题干：" + stem.value + "\n选项（每行一个）：\n" + opts.value +
      "\n正确答案：" + "ABCD"[Number(ans.value)] + "（answer_index=" + ans.value + "）\n\n" +
      "下一步：点弹窗中的「发布题目」→ publishQuestion() 真实写入本地 mock；\n" +
      "再点 ③ 切学生 + 悬浮条「互动」，约 2 秒轮询后可见该题并作答。\n" +
      "说明：v1.0 与本期 A1/A4/A5 均**没有题目批量导入功能**，题目只能由教师端表单逐条发布；\n" +
      "仓库 示例文件/示例题目.json 是照抄用的题目示例与 A5 归档 questions.json 的字段口径，\n" +
      "不是可导入的题库文件。逐字口径见 使用说明.md §5。");
  }

  /* ⑪ 生成可导入的示例名单 CSV，供悬浮条「名单 → 导入 → 选择文件」真实使用 */
  function downloadSampleCsv(){
    var text = window.DEMO_DATA.rosterText;
    var blob = new Blob(["\ufeff" + text], {type: "text/csv;charset=utf-8"});
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "示例名单-含脏数据.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
    print("示例名单文件已生成（可真实导入）",
      "文件：示例名单-含脏数据.csv（UTF-8 含 BOM，10 行 + 表头）\n" +
      "列：序号,学号,姓名,专业　·　含 2 个重复学号、2 个非法学号、1 个空专业。\n\n" +
      "导入路径：右下角 ClassFlow → 名单 → 导入 → 「选择文件」选中该 CSV（或粘贴文本）→ 解析并预览 → 确认导入。\n" +
      "预期：成功 6 行 / 跳过 4 行，重复行高亮、非法学号给行号、空专业填「未填写」。\n" +
      "仓库内同样提供 示例文件/示例名单-含脏数据.csv、示例名单-干净.csv、选课名单.json，\n" +
      "支持 CSV / XLS / XLSX / JSON / 粘贴五种入口（列映射由 guessMapping() 推断）。");
  }

  /* ⑫ 提交材料：给出可直接复制的 Issue 正文与必须本人回填的现场项 */
  function submission(){
    print("提交材料 · Issue 正文（可复制）与前置条件",
      "提交位置：课程指定仓库 DSDH-ar/ISAD 新建 Issue（不是本仓库）\n" +
      "标题：[期末上机] 2503408020-<姓名>　（<姓名> 由本人填写）\n\n" +
      "正文（复制以下五项，尖括号项由本人在现场验证后如实回填）：\n" +
      "1. 项目完整仓库地址：https://github.com/beautifu1-girl2006/isad-classflow-2503408020\n" +
      "2. D8 证明文件路径：08-AI交互过程证明.md；附件目录 08-AI交互过程证明/\n" +
      "3. 现场演示与验证情况：<演示时间 / 地点 / 验证人 / 功能清单 / 运行结果 / 提问答复>\n" +
      "4. 线上分享链接与 sharecode：<现场生成后按 07-部署交付.md §7.1.3 同条记录给出>\n" +
      "5. 仓库语义化提交记录：git log --oneline（现场展示）\n\n" +
      "前置条件（考题 1.2 第 6 条）：先在课堂现场运行成果、展示提交记录与 AI 交互记录、\n" +
      "陈述设计思路与人机交互流程，验证通过后方可提交 Issue；未完成现场验证即提交不予接收。\n" +
      "完整模板：提交说明.md、07-部署交付.md §7.1.4 / §7.1.5 / §7.7。\n" +
      "本演示环境不代提交、不预填演示结论、不生成 sharecode，均由本人如实填写。");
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
    var title = el("div", "dc-title", "演示控制台 · 本地 mock 环境　[点击收起/展开]");
    title.style.cursor = "pointer";
    title.title = "窄窗口下可收起，避免遮挡教材正文";
    title.addEventListener("click", function(){ panel.classList.toggle("dc-collapsed"); });
    panel.appendChild(title);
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
      ["⑧ 重置演示环境", reset],
      ["⑨ UI 口令切换教师（演示口令）", uiTeacherLogin],
      ["⑩ 载入示例题目到发布表单", fillQuestion],
      ["⑪ 下载可导入的示例名单 CSV", downloadSampleCsv],
      ["⑫ 查看提交材料 / Issue 正文", submission]
    ];
    var box = el("div", "dc-btns");
    items.forEach(function(it){
      var b = el("button", "dc-btn", it[0]);
      b.type = "button";
      b.addEventListener("click", guard(it[0], it[1]));
      box.appendChild(b);
    });
    panel.appendChild(box);
    panel.appendChild(el("div", "dc-sub", "运行输出（由改动后的真实代码产生，未改写）"));
    var intro = diagnose() || ("点击上方按钮开始演示。建议顺序：① → ⑨ → ⑩ → ④ → ⑤ → ⑥ → ⑫。\n\n" +
      "右下角 ClassFlow 悬浮条五个按钮（名单 / 互动 / 弹幕 / 练习 / 上传）均可点击，与线上站点一致。\n" +
      "全量操作说明：仓库根目录 使用说明.md；提交材料：提交说明.md；示例文件：示例文件/。");
    out = el("pre", "dc-out", intro);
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
      ".demo-console.dc-collapsed .dc-note,.demo-console.dc-collapsed .dc-badge,.demo-console.dc-collapsed .dc-btns,.demo-console.dc-collapsed .dc-sub,.demo-console.dc-collapsed .dc-out{display:none}",
      /* 窄窗口仍保持 fixed，避免控制台被追加到长页面底部而「看不见、点不到」 */
      "@media(max-width:900px){.demo-console{position:fixed;left:8px;top:8px;width:min(300px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:auto;z-index:9400}}"
    ].join("");
    document.head.appendChild(css);
    /* 页面脚本报错时，在输出区给出可见提示，而不是让按钮静默失效 */
    window.addEventListener("error", function(e){
      if(!out) return;
      var msg = "【页面脚本错误】" + (e && e.message ? e.message : "未知错误") +
        (e && e.filename ? "　来源：" + String(e.filename).split("/").pop() : "");
      out.textContent = msg + "\n\n" + out.textContent;
      status();
    });
    status();
  }

  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", build);
  } else {
    build();
  }
})();
