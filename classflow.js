/* ===========================================================
   ClassFlow · 《信息系统分析与设计》课堂悬浮条
   功能：名单导入 / 考勤状态标记 / 选课名单.json 生成 · 弹幕 · 练习入口
   依赖：无（原生 JS）；样式见 style.css 末尾 ClassFlow 段
   =========================================================== */
(function(){
  "use strict";

  var STORE_KEY  = "isad_classflow_roster_v1";
  var SESSION_KEY = "isad_classflow_prompted_v1";
  var ROSTER_URL = "../%E9%80%89%E8%AF%BE%E5%90%8D%E5%8D%95.json";
  var REPO_FILE = "选课名单.json";
  var XLSX_LIB = "../vendor/xlsx.full.min.js";
  var DB_NAME = "isad-classflow";
  var GH_API = "https://api.github.com/repos/DSDH-Python/ISAD";
  var GH_BRANCH = "main";
  var GH_TOKEN_KEY = "isad_classflow_github_token_v1";
  var STATUS = ["正常", "请假", "缺勤", "迟到", "早退", "其他"];
  var STATUS_CODE = {"正常":"normal", "请假":"leave", "缺勤":"absent", "迟到":"late", "早退":"early", "其他":"other"};
  var SEEDS = [
    "欢迎来到《信息系统分析与设计》课堂",
    "ClassFlow 弹幕已开启，请文明发言",
    "有疑问可以课后在课程仓库提 Issue",
    "第 1—9 章实验共用同一项目主线",
    "记得保存学习进度与练习证据"
  ];
  /* ---- D5 新增口径常量（示例/虚构 schema 与阈值） ---- */
  var ARCHIVE_SCHEMA = "cf-archive-1.0";
  var ARCHIVE_ROOT = "classroom-data/";
  var ARCHIVE_CATEGORIES = ["roster-attendance", "danmaku", "questions", "answers", "stats"];
  var ARCHIVE_FILES = {
    "roster-attendance": "roster-attendance.json",
    "danmaku": "danmaku.json",
    "questions": "questions.json",
    "answers": "answers.json",
    "stats": "stats.csv",
    "security-events": "security-events.json",
    "manifest": "manifest.json"
  };
  var STUDENT_ID_RE = /^\d{8,12}$/;
  var MAJOR_DEFAULT = "未填写";
  var MAJOR_DEFAULT_SOURCE = "major_empty";
  var DIFFICULTY_THRESHOLD = 60;      /* FR-17 可配置阈值，示例/虚构 60% */
  var ARCHIVE_DELAY_LIMIT_MS = 60000; /* NFR-02 ≤ 60 秒 */
  var COMMIT_QUEUE_KEY = "isad_classflow_commitqueue_v1";
  var EVENT_LIMIT = 500;
  var commitQueue = [];               /* FR-14 本地待归档队列，失败不丢数据 */

  var state = {
    roster: {课程:"信息系统分析与设计", 更新时间:"", 学生:[]},
    modal: null,
    lastFocus: null,
    toastTimer: null,
    danmakuOn: false,
    danmakuTimer: null,
    rosterView: {filter:"全部", keyword:""},
    xlsxPromise: null,
    githubToken: "",
    live: {dmStop:null, qStop:null, lastDm:0, lastQ:0, currentQ:0, dmList:[]},
    /* T01 公共状态：脱敏映射、安全事件、幂等键、已见 id、游标与时延取样 */
    maskMap: {},
    securityEvents: [],
    answeredKeys: {},
    seenIds: {danmaku:{}, questions:{}, answers:{}},
    archive: {cursor:{danmaku:0, questions:0, answers:0}, lastSha:{}, delaySamples:[], lateArrivals:[]},
    importTiming: null,
    previewValidation: null,
    lastStats: null,
    difficultyThreshold: DIFFICULTY_THRESHOLD,
    pollDegraded: false,
    visibilityPulled: false
  };

  function cloud(){ return window.ClassFlowCloud || null; }

  /* ---------------- T01 公共能力 ---------------- */
  function nowIso(){ return new Date().toISOString(); }
  function performanceNow(){
    return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  }
  /** 保留前 4 后 4、中间掩码；同一课堂内同一学号映射一致且不可逆（NFR-05）。 */
  function maskStudentId(studentId, room){
    var s = trim(studentId);
    if(!s) return "";
    var id = liveIdentity();
    var key = trim(room) || (id && id.room) || (cloud() && cloud().config.defaultRoom) || "ISAD";
    if(!state.maskMap[key]) state.maskMap[key] = {};
    if(state.maskMap[key][s]) return state.maskMap[key][s];
    var masked = s.slice(0, 4) + "****" + s.slice(-4);
    state.maskMap[key][s] = masked;
    return masked;
  }
  /** 记录 1 条安全事件；仅时间 / 课堂号 / 身份角色 / 结果 / 原因码，不含凭据与完整学号。 */
  function logSecurityEvent(action, result, reasonCode, actorRole){
    var id = liveIdentity();
    var ev = {
      occurred_at: nowIso(),
      room: (id && id.room) || "ISAD",
      actor_role: actorRole || (id && id.role) || "student",
      action: action || "unknown",
      result: result || "denied",
      reason_code: reasonCode || ""
    };
    state.securityEvents.push(ev);
    if(state.securityEvents.length > EVENT_LIMIT) state.securityEvents.shift();
    return ev;
  }
  function getSecurityEvents(){
    var local = state.securityEvents.slice();
    var remote = (cloud() && cloud().getSecurityEvents) ? cloud().getSecurityEvents() : [];
    var seen = {};
    return local.concat(remote).filter(function(ev){
      var key = ev.occurred_at + "|" + ev.action + "|" + ev.result + "|" + ev.reason_code + "|" + ev.actor_role;
      if(seen[key]) return false;
      seen[key] = true;
      return true;
    });
  }
  /** 权限前置适配器：真实实现在云端方法层，UI 层只消费其判定结果。 */
  function assertTeacherOnly(action){
    if(cloud() && cloud().assertTeacherOnly) return cloud().assertTeacherOnly(action || "show_stats");
    return {ok:false, identity:null, reason:"互动模块未加载", event:null};
  }
  /** 越权 / 42501 的可读提示（非空白），留痕由云端 logSecurityEvent() 完成，避免重复计数。 */
  function handleAnswerColumnDenied(err){
    var msg = (cloud() && cloud().handleAnswerColumnDenied)
      ? cloud().handleAnswerColumnDenied(err)
      : ((err && err.message) || "答案列不可读取");
    toast(msg, "warn");
    return msg;
  }
  /** FR-15 判定键适配器：课堂号 + 题目 ID + 匿名身份标识（脱敏摘要）。 */
  function answerIdempotencyKey(questionId, room){
    if(cloud() && cloud().answerIdempotencyKey) return cloud().answerIdempotencyKey(questionId, room);
    return "cf-" + (trim(room) || "ISAD") + "-q" + (parseInt(questionId, 10) || 0) + "-anonymous";
  }
  function isSeen(kind, id){
    return !!(state.seenIds[kind] && state.seenIds[kind][String(id)]);
  }
  function markSeen(kind, id){
    if(!state.seenIds[kind]) state.seenIds[kind] = {};
    state.seenIds[kind][String(id)] = true;
    if(cloud() && cloud().markSeen) cloud().markSeen(kind, id);
    return true;
  }

  /* ---------------- 通用工具 ---------------- */
  function esc(v){
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function byId(id){ return document.getElementById(id); }
  function baseHref(){
    try { return decodeURIComponent(location.pathname).indexOf("html教材") > -1 ? "" : "../html教材/"; }
    catch(e){ return ""; }
  }
  function isHomepage(){
    return /index\.html$/.test(location.pathname) && decodeURIComponentSafe(location.pathname).indexOf("html教材") > -1;
  }
  function decodeURIComponentSafe(s){
    try { return decodeURIComponent(s); } catch(e){ return s; }
  }
  function toast(msg, type){
    var t = byId("cfToast");
    if(!t){
      t = document.createElement("div");
      t.id = "cfToast";
      t.className = "cf-toast";
      t.setAttribute("role", "status");
      t.setAttribute("aria-live", "polite");
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = "cf-toast show" + (type ? " " + type : "");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function(){ t.className = "cf-toast"; }, 3200);
  }

  /* ---------------- 名单解析 ---------------- */
  function detectDelimiter(line){
    var s = String(line || "");
    var tabs = (s.match(/\t/g) || []).length;
    var commas = (s.match(/,/g) || []).length;
    var cn = (s.match(/，/g) || []).length;
    var semi = (s.match(/;/g) || []).length;
    var best = null, max = 0;
    if(tabs > max){ best = "\t"; max = tabs; }
    if(commas > max){ best = ","; max = commas; }
    if(cn > max){ best = "，"; max = cn; }
    if(semi > max){ best = ";"; max = semi; }
    return best;
  }
  function parseCsvLine(line){
    var out = [], cur = "", quoted = false;
    for(var i = 0; i < line.length; i++){
      var c = line.charAt(i);
      if(c === '"'){
        if(quoted && line.charAt(i + 1) === '"'){ cur += '"'; i++; }
        else quoted = !quoted;
      }else if(c === "," && !quoted){
        out.push(cur.trim()); cur = "";
      }else cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function splitLine(line, delim){
    if(delim === null) return line.trim().split(/\s{2,}/).map(trim);
    if(delim === ",") return parseCsvLine(line);
    return line.split(delim).map(trim);
  }
  function pick(o, keys){
    for(var i = 0; i < keys.length; i++){
      var v = o[keys[i]];
      if(v !== undefined && v !== null && v !== "") return v;
    }
    return "";
  }
  function normalizeData(data){
    var arr = Array.isArray(data) ? data : ((data && (data.学生 || data.students || data.data)) || []);
    if(!Array.isArray(arr)) return [];
    return arr.map(function(o){
      return {
        序号: pick(o, ["序号", "no", "NO", "index", "order"]),
        学号: pick(o, ["学号", "studentId", "student_id", "sid", "id", "ID"]),
        姓名: pick(o, ["姓名", "name", "Name"]),
        专业: pick(o, ["专业", "major", "Major", "院系"]),
        状态: pick(o, ["状态", "status", "statusText"]),
        备注: pick(o, ["备注", "note", "remark"])
      };
    });
  }
  function parseRosterText(text){
    var t = String(text || "").trim();
    if(!t) return {header:[], rows:[], hasHeader:false};
    if(t.charAt(0) === "[" || t.charAt(0) === "{"){
      var data;
      try { data = JSON.parse(t); }
      catch(e){ throw new Error("JSON 解析失败：" + e.message); }
      var arr = normalizeData(data);
      if(!arr.length) throw new Error("JSON 中没有读到学生记录");
      var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
      return {
        header: keys,
        rows: arr.map(function(s){ return keys.map(function(k){ return s[k] || ""; }); }),
        hasHeader: true,
        json: true
      };
    }
    var lines = t.split(/\r?\n/).filter(function(l){ return l.trim(); });
    var delim = detectDelimiter(lines[0]);
    var matrix = lines.map(function(l){ return splitLine(l, delim); });
    var width = 0;
    matrix.forEach(function(r){ if(r.length > width) width = r.length; });
    if(width > 12) width = 12;
    matrix.forEach(function(r){ while(r.length < width) r.push(""); });
    var hasHeader = matrix[0].some(function(c){
      return /学号|姓名|专业|序号|student|name|major|^id$|^no\.?$/i.test(trim(c));
    });
    var header = hasHeader ? matrix[0].slice(0, width) : [];
    if(!hasHeader){ for(var i = 0; i < width; i++) header.push("第" + (i + 1) + "列"); }
    var rows = hasHeader ? matrix.slice(1) : matrix;
    return {header:header, rows:rows, hasHeader:hasHeader, delimiter:delim};
  }
  function guessMapping(parsed){
    var g = {};
    var patterns = {
      学号: /学号|student\s*id|^id$|^sno$|^no\./i,
      姓名: /姓名|名字|^name$/i,
      专业: /专业|major|院系/i,
      状态: /状态|考勤|status/i,
      备注: /备注|说明|note|remark/i,
      序号: /序号|^no\.?$|编号|index|序/i
    };
    ["学号", "姓名", "专业", "状态", "备注", "序号"].forEach(function(k){
      for(var i = 0; i < parsed.header.length; i++){
        if(g[k] === undefined && patterns[k].test(trim(parsed.header[i]))) g[k] = i;
      }
    });
    if(!parsed.hasHeader){
      if(parsed.header.length >= 4){ g.序号 = 0; g.学号 = 1; g.姓名 = 2; g.专业 = 3; }
      else if(parsed.header.length === 3){ g.学号 = 0; g.姓名 = 1; g.专业 = 2; }
      else if(parsed.header.length === 2){ g.学号 = 0; g.姓名 = 1; }
    }
    return g;
  }

  /* ---------------- 存取与 JSON ---------------- */
  function loadLocal(){
    try {
      var raw = localStorage.getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : null;
      return data && Array.isArray(data.学生) ? data : null;
    } catch(e){ return null; }
  }
  function saveLocal(){
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.roster));
      return true;
    } catch(e){
      toast("本机存储不可用，状态可能无法保留", "warn");
      return false;
    }
  }
  function hasRoster(){ return state.roster.学生.length > 0; }
  function rosterJson(){
    return JSON.stringify({
      课程: state.roster.课程 || "信息系统分析与设计",
      更新时间: state.roster.更新时间 || "",
      学生: state.roster.学生.map(function(s){
        return {
          序号: Number(s.序号) || 0,
          学号: String(s.学号 || ""),
          姓名: String(s.姓名 || ""),
          专业: String(s.专业 || ""),
          状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
          备注: String(s.备注 || "")
        };
      })
    }, null, 2);
  }
  function downloadJson(text){ return downloadText("选课名单.json", text, "application/json;charset=utf-8"); }
  /** 通用下载兜底：队列持久化失败时把待归档载荷下载为 JSON，不丢数据（IF-14 错误情形 ④）。 */
  function downloadText(filename, text, mime){
    try {
      var blob = new Blob([text], {type:mime || "text/plain;charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch(e){ return false; }
  }
  /* ---- 导出到仓库：绑定目录后可一键写入 ---- */
  function openDb(){
    return new Promise(function(resolve, reject){
      if(!window.indexedDB){ reject(new Error("浏览器不支持目录记忆")); return; }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function(){ req.result.createObjectStore("settings"); };
      req.onsuccess = function(){ resolve(req.result); };
      req.onerror = function(){ reject(req.error || new Error("数据库打开失败")); };
    });
  }
  function getRepoHandle(){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var req = db.transaction("settings", "readonly").objectStore("settings").get("repoDir");
        req.onsuccess = function(){ resolve(req.result || null); };
        req.onerror = function(){ reject(req.error); };
      });
    }).catch(function(){ return null; });
  }
  function setRepoHandle(handle){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var tx = db.transaction("settings", "readwrite");
        tx.objectStore("settings").put(handle, "repoDir");
        tx.oncomplete = function(){ resolve(true); };
        tx.onerror = function(){ reject(tx.error); };
      });
    }).catch(function(){ return false; });
  }
  function canWrite(handle){
    if(!handle || !handle.queryPermission) return Promise.resolve(false);
    return handle.queryPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function askWrite(handle){
    if(!handle || !handle.requestPermission) return Promise.resolve(false);
    return handle.requestPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function writeToDir(handle, text){
    return handle.getFileHandle(REPO_FILE, {create:true})
      .then(function(fh){ return fh.createWritable(); })
      .then(function(w){ return w.write(text).then(function(){ return w.close(); }); });
  }
  function updateRepoState(){
    var el = byId("cfRepoState");
    if(!el) return;
    if(!window.showDirectoryPicker){ el.textContent = "本地目录：当前浏览器不支持直接写入，可使用下载方式。"; return; }
    getRepoHandle().then(function(h){
      if(!h){ el.textContent = "本地目录：尚未绑定，点「写入本地目录」时选择 ISAD 仓库根目录。"; return; }
      canWrite(h).then(function(ok){
        el.textContent = ok ? "本地目录：已绑定，可一键写入 " + REPO_FILE + "。" : "本地目录：已绑定，写入时会请求重新授权。";
      });
    });
  }
  function saveToRepo(forcePick){
    var text = rosterJson();
    if(!hasRoster()){ openImport(); return; }
    if(!window.showDirectoryPicker){
      downloadJson(text);
      toast("当前浏览器不支持直接写入目录，已下载 " + REPO_FILE);
      return;
    }
    getRepoHandle().then(function(handle){
      if(forcePick || !handle) return null;
      return canWrite(handle).then(function(ok){
        if(ok) return handle;
        return askWrite(handle).then(function(ok2){ return ok2 ? handle : null; });
      });
    }).then(function(handle){
      if(handle) return handle;
      return window.showDirectoryPicker({id:"isad-repo", mode:"readwrite"}).then(function(picked){
        return setRepoHandle(picked).then(function(){ return picked; });
      });
    }).then(function(handle){
      if(!handle) return;
      return writeToDir(handle, text).then(function(){
        toast("已写入仓库目录：" + REPO_FILE);
        updateRepoState();
      });
    }).catch(function(e){
      if(e && e.name === "AbortError"){ toast("已取消导出", "warn"); return; }
      downloadJson(text);
      toast("直接写入失败，已改为下载 JSON", "warn");
    });
  }
  function loadXlsxLib(){
    if(window.XLSX) return Promise.resolve(window.XLSX);
    if(state.xlsxPromise) return state.xlsxPromise;
    state.xlsxPromise = new Promise(function(resolve, reject){
      var s = document.createElement("script");
      s.src = XLSX_LIB;
      s.onload = function(){ window.XLSX ? resolve(window.XLSX) : reject(new Error("解析库未就绪")); };
      s.onerror = function(){ state.xlsxPromise = null; reject(new Error("解析库加载失败")); };
      document.head.appendChild(s);
    });
    return state.xlsxPromise;
  }
  function loadFromRepo(silent){
    return fetch(ROSTER_URL + "?t=" + Date.now(), {cache:"no-store"})
      .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function(data){
        var arr = normalizeData(data);
        if(!arr.length) throw new Error("仓库名单为空");
        state.roster.学生 = arr.map(function(s, i){
          return {
            序号: s.序号 || (i + 1),
            学号: trim(s.学号),
            姓名: trim(s.姓名),
            专业: trim(s.专业),
            状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
            备注: trim(s.备注)
          };
        });
        state.roster.更新时间 = (data && data.更新时间) || new Date().toLocaleString("zh-CN");
        saveLocal();
        refreshRosterRows();
        if(!silent) toast("已从仓库载入 " + arr.length + " 人");
        return arr.length;
      })
      .catch(function(e){
        if(!silent) toast("读取仓库名单失败：" + e.message, "warn");
        throw e;
      });
  }

  /* ---------------- 上传到线上仓库（GitHub Contents API） ---------------- */
  function toBase64(str){
    if(window.TextEncoder){
      var bytes = new TextEncoder().encode(str), bin = "";
      for(var i = 0; i < bytes.length; i += 0x8000){
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(str)));
  }
  function ghHeaders(token){
    return {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    };
  }
  function ghPath(filePath){ return encodeURIComponent(filePath || REPO_FILE); }
  /* 说明：仅新增可选 filePath / options 参数，既有 performUpload() 的调用与固定 message 完全不变。 */
  function getOnlineSha(token, filePath){
    return fetch(GH_API + "/contents/" + ghPath(filePath) + "?ref=" + GH_BRANCH, {headers:ghHeaders(token)})
      .then(function(r){
        if(r.status === 200) return r.json().then(function(j){ return j.sha || null; });
        if(r.status === 404) return null;
        if(r.status === 401) throw new Error("令牌无效或已过期");
        if(r.status === 403) throw new Error("没有访问权限或请求过于频繁");
        throw new Error("HTTP " + r.status);
      });
  }
  function putOnline(token, text, sha, options){
    var opt = options || {};
    var payload = {message: opt.message || "ClassFlow: 更新选课名单", content:toBase64(text), branch:GH_BRANCH};
    if(sha) payload.sha = sha;
    return fetch(GH_API + "/contents/" + ghPath(opt.path), {
      method:"PUT", headers:ghHeaders(token), body:JSON.stringify(payload)
    }).then(function(r){
      return r.json().then(function(j){
        var failed = (typeof r.status === "number") ? (r.status >= 400) : !r.ok;
        if(failed){
          var err = new Error(j.message || ("HTTP " + (r.status || "")));
          err.status = r.status;
          throw err;
        }
        return j;
      });
    });
  }
  function getToken(){
    if(state.githubToken) return state.githubToken;
    try { return sessionStorage.getItem(GH_TOKEN_KEY) || ""; } catch(e){ return ""; }
  }
  function openUploadModal(){
    var token = getToken();
    var body =
      '<p class="cf-sub">将当前名单直接提交到线上仓库 <code>DSDH-Python/ISAD</code> → <code>' + REPO_FILE + '</code>（<code>' + GH_BRANCH + '</code> 分支）。</p>' +
      '<label class="cf-field"><span>GitHub Personal Access Token</span>' +
        '<input type="password" id="cfToken" autocomplete="off" spellcheck="false" placeholder="GitHub PAT（由使用者填入）" value="' + esc(token) + '">' +
      '</label>' +
      '<label class="cf-check"><input type="checkbox" id="cfRememberToken"' + (token ? " checked" : "") + '> 本次会话记住令牌（只存于浏览器会话，不写入本地文件）</label>' +
      '<p class="cf-sub">令牌需对该仓库有 Contents 写权限：经典 token 勾选 <code>repo</code>；fine-grained token 授予该仓库 <code>Contents: write</code>。' +
        '<a href="https://github.com/settings/tokens/new?scopes=repo&description=ISAD%20ClassFlow" target="_blank" rel="noopener noreferrer">创建令牌 →</a></p>' +
      '<p class="cf-sub" id="cfUploadStatus">令牌只用于调用 GitHub API，不会随名单内容上传。</p>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="doUpload">上传并提交</button>';
    openModal("上传到线上仓库", body, foot);
  }
  function performUpload(){
    var input = byId("cfToken");
    var token = input ? input.value.trim() : "";
    if(!token){ toast("请输入 GitHub 令牌", "warn"); return; }
    state.githubToken = token;
    try {
      if(byId("cfRememberToken").checked) sessionStorage.setItem(GH_TOKEN_KEY, token);
      else sessionStorage.removeItem(GH_TOKEN_KEY);
    } catch(e){}
    var status = byId("cfUploadStatus");
    status.textContent = "正在检查线上文件…";
    var text = rosterJson();
    getOnlineSha(token).then(function(sha){
      status.textContent = "正在提交到 GitHub…";
      return putOnline(token, text, sha);
    }).then(function(res){
      var url = res.html_url || ("https://github.com/DSDH-Python/ISAD/blob/" + GH_BRANCH + "/" + ghPath());
      status.innerHTML = '✓ 已上传并提交 · <a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">查看线上文件 →</a>';
      status.className = "cf-sub cf-ok-inline";
      toast("已上传到线上仓库");
    }).catch(function(e){
      var msg = (e && e.message) || "未知错误";
      if(msg.indexOf("fetch") > -1 || msg.indexOf("Failed") > -1) msg = "网络请求失败，请检查网络后重试";
      status.textContent = "上传失败：" + msg;
      status.className = "cf-sub";
      toast("上传失败：" + msg, "warn");
    });
  }

  /* ---------------- 悬浮条 ---------------- */
  function initDock(){
    if(byId("cfDock")) return;
    var dock = document.createElement("aside");
    dock.id = "cfDock";
    dock.className = "cf-dock";
    dock.setAttribute("aria-label", "ClassFlow 课堂工具");
    dock.innerHTML =
      '<div class="cf-tools" id="cfTools" hidden>' +
        '<button type="button" class="cf-tool" data-cf="roster"><span class="cf-ico">名</span><span>名单</span></button>' +
        '<button type="button" class="cf-tool" data-cf="live"><span class="cf-ico">互</span><span>互动</span></button>' +
        '<button type="button" class="cf-tool" data-cf="danmaku" aria-pressed="false"><span class="cf-ico">弹</span><span>弹幕</span></button>' +
        '<button type="button" class="cf-tool" data-cf="practice"><span class="cf-ico">练</span><span>练习</span></button>' +
        '<button type="button" class="cf-tool" data-cf="export" title="上传到线上仓库（GitHub）"><span class="cf-ico">云</span><span>上传</span></button>' +
      '</div>' +
      '<button type="button" class="cf-toggle" id="cfToggle" aria-expanded="false" aria-controls="cfTools" aria-label="展开 ClassFlow 课堂工具">' +
        '<span class="cf-mark">CF</span><span class="cf-name">ClassFlow</span><span class="cf-arrow" aria-hidden="true">›</span>' +
      '</button>';
    document.body.appendChild(dock);

    byId("cfToggle").addEventListener("click", function(){
      var tools = byId("cfTools");
      var open = tools.hidden;
      tools.hidden = !open;
      dock.classList.toggle("open", open);
      this.setAttribute("aria-expanded", String(open));
      this.setAttribute("aria-label", (open ? "收起" : "展开") + " ClassFlow 课堂工具");
      if(open && !hasRoster() && isHomepage()){
        var prompted = false;
        try { prompted = sessionStorage.getItem(SESSION_KEY) === "1"; } catch(e){}
        if(!prompted){
          try { sessionStorage.setItem(SESSION_KEY, "1"); } catch(e){}
          openImport();
        }
      }
    });

    dock.addEventListener("click", function(e){
      var btn = e.target.closest ? e.target.closest(".cf-tool") : null;
      if(!btn) return;
      var action = btn.getAttribute("data-cf");
      if(action === "roster"){ hasRoster() ? openRoster() : openImport(); }
      else if(action === "live") openLiveEntry();
      else if(action === "danmaku") toggleDanmaku(btn);
      else if(action === "practice") openPractice();
      else if(action === "export") openUploadModal();
    });
  }

  /* ---------------- 弹窗 ---------------- */
  function ensureModal(){
    if(state.modal) return state.modal;
    var m = document.createElement("div");
    m.className = "cf-modal";
    m.id = "cfModal";
    m.hidden = true;
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-labelledby", "cfModalTitle");
    m.innerHTML =
      '<div class="cf-modal-card">' +
        '<header class="cf-modal-head"><h3 class="cf-modal-title" id="cfModalTitle"></h3>' +
        '<button type="button" class="cf-modal-close" data-cf-modal="close" aria-label="关闭弹窗">×</button></header>' +
        '<div class="cf-modal-body"></div><footer class="cf-modal-foot"></footer>' +
      '</div>';
    document.body.appendChild(m);
    state.modal = m;
    m.addEventListener("click", function(e){
      if(e.target === m) closeModal();
    });
    m.querySelector(".cf-modal-close").addEventListener("click", closeModal);
    document.addEventListener("keydown", function(e){
      if(!state.modal || state.modal.hidden) return;
      if(e.key === "Escape"){ closeModal(); return; }
      if(e.key !== "Tab") return;
      var f = state.modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]');
      if(!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    });
    return m;
  }
  function wireFoot(){
    var foot = state.modal.querySelector(".cf-modal-foot");
    function handle(e){
      var b = e.target.closest ? e.target.closest("[data-cf-modal]") : null;
      if(!b) return;
      var a = b.getAttribute("data-cf-modal");
      if(a === "close") closeModal();
      else if(a === "liveEnter") enterLive();
      else if(a === "liveSwitch"){ cloud().clearIdentity(); stopLiveSync(); closeModal(); openLiveEntry(); }
      else if(a === "livePublish"){
        var stem = byId("cfQStem"), opts = byId("cfQOpts"), ans = byId("cfQAnswer");
        if(!stem || !stem.value.trim()){ toast("请输入题干", "warn"); return; }
        var list = opts.value.split(/\r?\n/).map(function(x){ return x.trim(); }).filter(Boolean);
        if(list.length < 2){ toast("至少填写两个选项", "warn"); return; }
        cloud().publishQuestion({stem:stem.value, options:list, answer_index:ans.value}).then(function(){
          toast("题目已发布给学生端"); stem.value = ""; opts.value = ""; refreshTeacherList();
        }).catch(function(err){ toast(err.message, "warn"); });
      }
      else if(a === "liveSend") sendLive();
      else if(a === "liveBack") openTeacherPanel(liveIdentity());
      else if(a === "exportCsv"){
        if(state.lastStats){
          downloadText("stats.csv", exportStatsCsv(state.lastStats), "text/csv;charset=utf-8");
          toast("已导出 stats.csv（UTF-8 含 BOM）");
        }else toast("暂无统计结果可导出", "warn");
      }
      else if(a === "save") openUploadModal();
      else if(a === "doUpload") performUpload();
      else if(a === "localSave") saveToRepo();
      else if(a === "download"){ downloadJson(rosterJson()); toast("已下载 选课名单.json"); }
      else if(a === "roster") openRoster();
      else if(a === "import") openImport();
      else if(a === "reload") loadFromRepo(false).catch(function(){});
      else if(a === "rebind") saveToRepo(true);  /* 本地目录备用路径 */
      else if(a === "send"){
        var input = byId("cfDanmakuText");
        if(input && input.value.trim()){ shoot(input.value.trim()); input.value = ""; input.focus(); }
        else toast("请输入弹幕内容", "warn");
      }
      else if(a === "stop"){
        var dockBtn = document.querySelector('#cfDock [data-cf="danmaku"]');
        closeModal();
        toggleDanmaku(dockBtn);
      }
      else if(a === "clear"){
        if(confirm("确定清空本机名单吗？仓库中的 JSON 文件不会被删除。")){
          state.roster.学生 = [];
          state.roster.更新时间 = "";
          saveLocal();
          closeModal();
          toast("名单已清空");
        }
      }
    }
    foot.onclick = handle;
    var mb = state.modal.querySelector(".cf-modal-body");
    if(mb) mb.addEventListener("click", handle);
  }
  function openModal(title, bodyHtml, footHtml){
    var m = ensureModal();
    state.lastFocus = document.activeElement;
    m.querySelector(".cf-modal-title").textContent = title;
    var oldBody = m.querySelector(".cf-modal-body");
    var freshBody = oldBody.cloneNode(false);
    oldBody.parentNode.replaceChild(freshBody, oldBody);
    freshBody.innerHTML = bodyHtml;
    m.querySelector(".cf-modal-foot").innerHTML = footHtml || "";
    m.hidden = false;
    document.body.classList.add("cf-lock");
    wireFoot();
    var f = m.querySelector(".cf-modal-body button, .cf-modal-body input, .cf-modal-body textarea, .cf-modal-body select");
    if(f) f.focus();
    return m;
  }
  function closeModal(){
    if(!state.modal || state.modal.hidden) return;
    state.modal.hidden = true;
    document.body.classList.remove("cf-lock");
    if(state.lastFocus && typeof state.lastFocus.focus === "function") state.lastFocus.focus();
    state.lastFocus = null;
  }

  /* ---------------- T02：名单三项校验与导入汇总 ---------------- */
  /** 源文件行号：有表头时数据从第 2 行开始。 */
  function lineNumberOf(parsed, index){ return index + (parsed && parsed.hasHeader ? 2 : 1); }

  /**
   * 三项校验（FR-01～FR-04）：重复学号、学号 8–12 位纯数字、专业缺省「未填写」。
   * 返回干净行、按原因分组的跳过行、缺省标注与预览高亮所需的重复行号集合。
   */
  function validateRosterRows(parsed, mapping, existingRows){
    var map = mapping || guessMapping(parsed);
    var rows = (parsed && Array.isArray(parsed.rows)) ? parsed.rows : [];
    var seen = {};
    (existingRows || []).forEach(function(s){ if(s && s.学号) seen[String(s.学号)] = true; });
    var indexBySid = {};
    rows.forEach(function(row, i){
      var sid = map.学号 !== undefined ? trim(row[map.学号]) : "";
      if(sid && STUDENT_ID_RE.test(sid)){
        if(!indexBySid[sid]) indexBySid[sid] = [];
        indexBySid[sid].push(i);
      }
    });
    var duplicateLines = {};
    Object.keys(indexBySid).forEach(function(sid){
      if(indexBySid[sid].length > 1){
        indexBySid[sid].forEach(function(i){ duplicateLines[i] = true; });
      }
    });
    var clean = [], skipped = [], defaults = [];
    rows.forEach(function(row, i){
      var line = lineNumberOf(parsed, i);
      var sid = map.学号 !== undefined ? trim(row[map.学号]) : "";
      var name = map.姓名 !== undefined ? trim(row[map.姓名]) : "";
      if(!sid && !name){
        skipped.push({line:line, reason:"缺少学号与姓名", reason_code:"empty_row", student_id:""});
        return;
      }
      if(sid && !STUDENT_ID_RE.test(sid)){
        skipped.push({line:line, reason:"学号格式非法（须 8–12 位纯数字）", reason_code:"invalid_student_id", student_id:sid});
        return;
      }
      if(sid && seen[sid]){
        skipped.push({line:line, reason:"重复学号", reason_code:"duplicate_student_id", student_id:sid});
        return;
      }
      var major = map.专业 !== undefined ? trim(row[map.专业]) : "";
      var defaultSource = "";
      if(!major){
        major = MAJOR_DEFAULT;
        defaultSource = MAJOR_DEFAULT_SOURCE;
        defaults.push({line:line, reason_code:MAJOR_DEFAULT_SOURCE});
      }
      var rawStatus = map.状态 !== undefined ? trim(row[map.状态]) : "";
      var remark = map.备注 !== undefined ? trim(row[map.备注]) : "";
      var no = map.序号 !== undefined ? trim(row[map.序号]) : "";
      clean.push({
        line: line,
        序号: no,
        学号: sid,
        姓名: name || "（未填）",
        专业: major,
        状态: STATUS.indexOf(rawStatus) > -1 ? rawStatus : "正常",
        备注: remark,
        default_source: defaultSource,
        duplicate: !!duplicateLines[i]
      });
      if(sid) seen[sid] = true;
    });
    return {
      rows: clean,
      skipped: skipped,
      defaults: defaults,
      duplicate_lines: duplicateLines,
      success_count: clean.length,
      skipped_count: skipped.length,
      total: rows.length
    };
  }

  /** 导入汇总「成功 N 行 / 跳过 M 行」，按原因分组列出跳过行号（FR-04）。 */
  function renderImportSummary(validation){
    var v = validation || {success_count:0, skipped_count:0, skipped:[]};
    var groups = {};
    (v.skipped || []).forEach(function(s){
      if(!groups[s.reason]) groups[s.reason] = [];
      groups[s.reason].push(s.line);
    });
    var lines = Object.keys(groups).map(function(reason){
      return '<div class="cf-summary-group"><b>' + esc(reason) + "</b> · 行号 " +
        esc(groups[reason].join("、")) + "（" + groups[reason].length + " 行）</div>";
    }).join("");
    return '<div class="cf-import-summary"><div class="cf-summary-head">成功 ' +
      v.success_count + " 行 / 跳过 " + v.skipped_count + " 行</div>" +
      (lines || '<div class="cf-sub">无跳过行</div>') + "</div>";
  }

  /** 解析 + 三项校验 + 预览渲染的完整管线，用 performance.now() 埋点（NFR-01 / TC-18）。 */
  function runImportPipeline(text){
    var t0 = performanceNow();
    var parsed = parseRosterText(text);
    renderPreview(parsed);
    var elapsed = performanceNow() - t0;
    state.importTiming = {
      elapsed_ms: elapsed,
      row_count: parsed.rows.length,
      phases: "parseRosterText + validateRosterRows + renderPreview",
      measured_at: nowIso()
    };
    return {parsed:parsed, validation:state.previewValidation, elapsed_ms:elapsed};
  }

  /* ---------------- 导入名单 ---------------- */
  function openImport(){
    var body =
      '<p class="cf-sub">支持 Excel 复制粘贴（制表符分隔）、<b>.xls / .xlsx</b> 工作簿、CSV / TSV / TXT / JSON 文件；首行可以是表头。导入后生成 <code>选课名单.json</code>。</p>' +
      '<label class="cf-field"><span>粘贴名单</span><textarea id="cfInput" rows="8" spellcheck="false" placeholder="序号,学号,姓名,专业&#10;1,2503408001,张三,信息资源管理&#10;2,2503408002,李四,图书馆学"></textarea></label>' +
      '<label class="cf-field"><span>或选择文件（.xls / .xlsx / .csv / .tsv / .txt / .json）</span><input type="file" id="cfFile" accept=".xls,.xlsx,.csv,.tsv,.txt,.json,text/csv,application/json,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>' +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<div id="cfPreview" class="cf-preview" hidden></div>';
    var foot =
      '<label class="cf-check"><input type="radio" name="cfMode" value="replace" checked> 替换现有名单</label>' +
      '<label class="cf-check"><input type="radio" name="cfMode" value="append"' + (hasRoster() ? "" : " disabled") + '> 追加到现有名单</label>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" id="cfParse">解析并预览</button>';
    var m = openModal("导入选课名单", body, foot);
    updateRepoState();

    byId("cfFile").addEventListener("change", function(e){
      var file = e.target.files && e.target.files[0];
      if(!file) return;
      var name = file.name.toLowerCase();
      var reader = new FileReader();
      if(/\.(xls|xlsx)$/.test(name)){
        reader.onload = function(){
          loadXlsxLib().then(function(XLSX){
            var wb = XLSX.read(new Uint8Array(reader.result), {type:"array"});
            var sheet = wb.SheetNames[0];
            if(!sheet) throw new Error("工作簿中没有工作表");
            var csv = XLSX.utils.sheet_to_csv(wb.Sheets[sheet], {blankrows:false});
            byId("cfInput").value = csv;
            toast("已读取工作表“" + sheet + "”，请点击“解析并预览”");
          }).catch(function(err){
            toast("Excel 读取失败：" + err.message + "；可另存为 CSV 后导入", "warn");
          });
        };
        reader.onerror = function(){ toast("文件读取失败", "warn"); };
        reader.readAsArrayBuffer(file);
        return;
      }
      reader.onload = function(){ byId("cfInput").value = String(reader.result || ""); toast("文件已读入，请点击“解析并预览”"); };
      reader.onerror = function(){ toast("文件读取失败", "warn"); };
      reader.readAsText(file, "UTF-8");
    });
    byId("cfParse").addEventListener("click", function(){
      var text = byId("cfInput").value;
      if(!text.trim()){ toast("请先粘贴名单或选择文件", "warn"); return; }
      var out;
      try { out = runImportPipeline(text); }
      catch(err){ toast(err.message, "warn"); return; }
      if(!out.parsed.rows.length){ toast("没有读到数据行", "warn"); return; }
    });
  }
  function renderPreview(parsed){
    var box = byId("cfPreview");
    if(!box) return;
    var t0 = performanceNow();
    var guess = guessMapping(parsed);
    var validation = validateRosterRows(parsed, guess, []);
    state.previewValidation = validation;
    var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
    var selects = parsed.header.map(function(h, i){
      return '<select data-col="' + i + '" aria-label="第' + (i + 1) + '列映射">' +
        '<option value="">不使用</option>' +
        keys.map(function(k){ return '<option value="' + k + '"' + (guess[k] === i ? " selected" : "") + '>' + k + "</option>"; }).join("") +
        "</select>";
    }).join("");
    var head = "<tr>" + selects + "</tr><tr>" + parsed.header.map(function(h){ return "<th>" + esc(h) + "</th>"; }).join("") + "</tr>";
    /* 高亮口径：非法 / 重复行加 cf-row-bad 并标注行号与原因；专业缺省标注 default_source。 */
    var body = parsed.rows.slice(0, 8).map(function(row, i){
      var line = lineNumberOf(parsed, i);
      var skipped = validation.skipped.filter(function(s){ return s.line === line; })[0];
      var duplicated = !!validation.duplicate_lines[i];
      var defaulted = validation.defaults.filter(function(d){ return d.line === line; })[0];
      var bad = !!(skipped || duplicated);
      var cells = row.map(function(c, ci){
        var flag = "";
        if(ci === 0) flag += '<span class="cf-line-no">第' + line + "行</span>";
        if(skipped && ci === 0) flag += '<span class="cf-row-flag">跳过 · ' + esc(skipped.reason) + "</span>";
        else if(duplicated && ci === 0) flag += '<span class="cf-row-flag">重复学号（同一学号多行）</span>';
        if(defaulted && ci === guess.专业) flag += '<span class="cf-default-tag" data-default-source="major_empty">缺省来源：major_empty</span>';
        return "<td>" + flag + esc(c) + "</td>";
      }).join("");
      return '<tr class="' + (bad ? "cf-row-bad" : "") + '" data-line="' + line + '"' +
        (bad ? ' style="background:#fff1f0;outline:1px solid #e26d6d"' : "") + ">" + cells + "</tr>";
    }).join("");
    box.innerHTML =
      '<div class="cf-preview-head">识别到 ' + parsed.rows.length + " 行 · 请在第一行下拉框确认列对应关系（下方预览前 8 行）</div>" +
      renderImportSummary(validation) +
      '<div class="cf-table-scroll"><table class="cf-table cf-preview-table"><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>" +
      '<button type="button" class="cf-btn" id="cfConfirm">确认导入</button>';
    box.hidden = false;
    byId("cfConfirm").addEventListener("click", function(){ confirmImport(parsed); });
    box.scrollIntoView({behavior:"smooth", block:"nearest"});
    if(!state.importTiming){
      state.importTiming = {elapsed_ms: performanceNow() - t0, row_count:parsed.rows.length,
        phases:"validateRosterRows + renderPreview", measured_at:nowIso()};
    }
  }
  function confirmImport(parsed){
    var mapping = {};
    var sels = byId("cfPreview").querySelectorAll("select[data-col]");
    Array.prototype.forEach.call(sels, function(s){
      if(s.value) mapping[s.value] = parseInt(s.getAttribute("data-col"), 10);
    });
    if(mapping.学号 === undefined && mapping.姓名 === undefined){
      toast("请至少指定“学号”或“姓名”列", "warn"); return;
    }
    var mode = "replace";
    var checked = document.querySelector('input[name="cfMode"]:checked');
    if(checked) mode = checked.value;
    if(mode === "append" && !hasRoster()) mode = "replace";

    /* 只消费 A1 校验后的干净行：非法行、重复行不进 state.roster.学生，也不进入入仓名单。 */
    var validation = validateRosterRows(parsed, mapping, mode === "append" ? state.roster.学生 : []);
    if(!validation.rows.length){ toast("没有可导入的有效行，请检查列映射", "warn"); return; }
    var list = mode === "append" ? state.roster.学生.slice() : [];
    validation.rows.forEach(function(rec){
      list.push({
        序号: rec.序号 || (list.length + 1),
        学号: rec.学号 || ("—" + (list.length + 1)),
        姓名: rec.姓名,
        专业: rec.专业,
        状态: rec.状态,
        备注: rec.备注
      });
    });
    list.forEach(function(s, i){ s.序号 = i + 1; });
    state.roster.学生 = list;
    state.roster.更新时间 = new Date().toLocaleString("zh-CN");
    saveLocal();
    var json = rosterJson();
    downloadJson(json);
    showImportSuccess(validation, json);
  }
  function showImportSuccess(validation, json){
    var m = state.modal;
    if(!m){ toast("已导入 " + validation.success_count + " 条记录", "ok"); return; }
    m.querySelector(".cf-modal-title").textContent = "导入完成";
    m.querySelector(".cf-modal-body").innerHTML =
      '<div class="cf-ok"><b>✓ 已导入 ' + validation.success_count + " 条记录</b>" +
      renderImportSummary(validation) +
      "<p>已生成 <code>选课名单.json</code>，包含序号、学号、姓名、专业（另含状态、备注），并自动下载了一份。</p>" +
      '<p class="cf-sub">点击下方「上传到线上仓库」，用有写权限的 GitHub 令牌即可把 <code>选课名单.json</code> 直接提交到线上仓库；也可写入本地目录或下载后手动提交。</p></div>' +
      '<pre class="cf-json-preview">' + esc(json.slice(0, 1200)) + (json.length > 1200 ? "\n…" : "") + "</pre>";
    m.querySelector(".cf-modal-foot").innerHTML =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">重新下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="roster">查看全班名单</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    wireFoot();
  }

  /* ---------------- 全班名单与考勤状态 ---------------- */
  function statsHtml(){
    var c = {全部:state.roster.学生.length};
    STATUS.forEach(function(s){ c[s] = 0; });
    state.roster.学生.forEach(function(s){
      var k = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      c[k]++;
    });
    var keys = ["全部"].concat(STATUS);
    return '<div class="cf-stats">' + keys.map(function(k){
      return '<span class="cf-stat">' + k + " <b>" + c[k] + "</b></span>";
    }).join("") + "</div>";
  }
  function rowsHtml(){
    var kw = state.rosterView.keyword.toLowerCase();
    var filter = state.rosterView.filter;
    var rows = [];
    state.roster.学生.forEach(function(s, i){
      if(filter !== "全部" && (STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常") !== filter) return;
      var hay = [s.序号, s.学号, s.姓名, s.专业, s.备注].join(" ").toLowerCase();
      if(kw && hay.indexOf(kw) < 0) return;
      rows.push({i:i, s:s});
    });
    if(!rows.length) return '<tr><td colspan="6" class="cf-empty">没有符合条件的学生</td></tr>';
    return rows.map(function(r){
      var s = r.s, st = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      return "<tr>" +
        "<td>" + esc(s.序号) + "</td>" +
        "<td>" + esc(s.学号) + "</td>" +
        "<td><b>" + esc(s.姓名) + "</b></td>" +
        "<td>" + esc(s.专业) + "</td>" +
        '<td><select class="cf-status cf-s-' + STATUS_CODE[st] + '" data-status="' + r.i + '" aria-label="' + esc(s.姓名) + '的考勤状态">' +
          STATUS.map(function(k){ return '<option value="' + k + '"' + (k === st ? " selected" : "") + ">" + k + "</option>"; }).join("") +
        "</select></td>" +
        '<td><input class="cf-remark" data-remark="' + r.i + '" value="' + esc(s.备注) + '" placeholder="备注" aria-label="' + esc(s.姓名) + '的备注"></td>' +
      "</tr>";
    }).join("");
  }
  function refreshRosterRows(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var body = m.querySelector(".cf-modal-body");
    var tbody = byId("cfRosterRows");
    if(!body || !tbody) return;
    tbody.innerHTML = rowsHtml();
    var stats = byId("cfStats");
    if(stats) stats.innerHTML = statsHtml();
    Array.prototype.forEach.call(body.querySelectorAll(".cf-chip"), function(chip){
      chip.classList.toggle("on", chip.getAttribute("data-filter") === state.rosterView.filter);
    });
  }
  function openRoster(){
    state.rosterView = {filter:"全部", keyword:""};
    var body =
      '<div id="cfStats">' + statsHtml() + "</div>" +
      '<div class="cf-toolbar"><input id="cfSearch" class="cf-search" type="search" placeholder="搜索学号 / 姓名 / 专业" aria-label="搜索名单">' +
      '<div class="cf-chips">' + ["全部"].concat(STATUS).map(function(k){
        return '<button type="button" class="cf-chip' + (k === "全部" ? " on" : "") + '" data-filter="' + k + '">' + k + "</button>";
      }).join("") + "</div></div>" +
      '<div class="cf-table-scroll"><table class="cf-table"><thead><tr>' +
        "<th>序号</th><th>学号</th><th>姓名</th><th>专业</th><th>状态</th><th>备注</th>" +
      "</tr></thead><tbody id=\"cfRosterRows\">" + rowsHtml() + "</tbody></table></div>" +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<p class="cf-sub">状态与备注保存在本机浏览器；上传到线上仓库后全班可见。更新时间：' + esc(state.roster.更新时间 || "—") + "</p>";
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="rebind">换本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="reload">从仓库载入</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="import">重新导入</button>' +
      '<button type="button" class="cf-btn danger" data-cf-modal="clear">清空名单</button>';
    var m = openModal("全班名单 · 考勤标记", body, foot);
    updateRepoState();
    var mb = m.querySelector(".cf-modal-body");
    mb.addEventListener("input", function(e){
      if(e.target.id === "cfSearch"){
        state.rosterView.keyword = e.target.value.trim();
        refreshRosterRows();
      }
      if(e.target.matches && e.target.matches("[data-remark]")){
        var i = parseInt(e.target.getAttribute("data-remark"), 10);
        if(state.roster.学生[i]){
          state.roster.学生[i].备注 = e.target.value;
          state.roster.更新时间 = new Date().toLocaleString("zh-CN");
          saveLocal();
        }
      }
    });
    mb.addEventListener("change", function(e){
      if(!e.target.matches || !e.target.matches("[data-status]")) return;
      var i = parseInt(e.target.getAttribute("data-status"), 10);
      var s = state.roster.学生[i];
      if(!s) return;
      s.状态 = e.target.value;
      s.备注 = s.备注 || "";
      state.roster.更新时间 = new Date().toLocaleString("zh-CN");
      saveLocal();
      e.target.className = "cf-status cf-s-" + (STATUS_CODE[s.状态] || "other");
      refreshRosterRows();
      toast(s.姓名 + " 已标记为“" + s.状态 + "”");
    });
    mb.addEventListener("click", function(e){
      var chip = e.target.closest ? e.target.closest("[data-filter]") : null;
      if(!chip) return;
      state.rosterView.filter = chip.getAttribute("data-filter");
      refreshRosterRows();
    });
  }

  /* ---------------- 云端师生互动 ---------------- */
  function hasCloud(){ return !!cloud(); }
  function liveIdentity(){ return hasCloud() ? cloud().getIdentity() : null; }

  function openLiveEntry(){
    if(!hasCloud()){ toast("互动模块未加载", "warn"); return; }
    var id = liveIdentity();
    if(id){ openLivePanel(); return; }
    var body =
      '<p class="cf-sub">输入课堂号与昵称即可进入；同一课堂号内学生弹幕与答题实时汇聚到教师端（约 2 秒同步）。</p>' +
      '<label class="cf-field"><span>身份</span><select id="cfLiveRole">' +
        '<option value="student">学生（发弹幕 / 答题）</option>' +
        '<option value="teacher">教师（发布题目 / 管理弹幕）</option>' +
      '</select></label>' +
      '<label class="cf-field"><span>课堂号</span><input id="cfLiveRoom" type="text" maxlength="24" value="' + esc(cloud().config.defaultRoom) + '" placeholder="ISAD"></label>' +
      '<label class="cf-field"><span>昵称 / 姓名</span><input id="cfLiveName" type="text" maxlength="40" placeholder="例如：张三"></label>' +
      '<div id="cfTeacherGate" hidden><label class="cf-field"><span>教师口令</span><input id="cfTeacherCode" type="password" autocomplete="off" placeholder="教师演示口令"></label>' +
      '<p class="cf-sub">教师口令仅用于本机切换演示角色，不写入云端、不作安全鉴权。</p></div>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveEnter">进入课堂</button>';
    openModal("进入课堂互动", body, foot);
    var role = byId("cfLiveRole");
    role.addEventListener("change", function(){ byId("cfTeacherGate").hidden = role.value !== "teacher"; });
  }
  function enterLive(){
    var role = byId("cfLiveRole").value;
    var room = byId("cfLiveRoom").value.trim();
    var name = byId("cfLiveName").value.trim();
    if(!name){ toast("请输入昵称", "warn"); return; }
    if(role === "teacher" && !cloud().checkTeacherCode(byId("cfTeacherCode").value)){
      toast("教师口令不正确", "warn"); return;
    }
    cloud().setIdentity(role, room, name);
    startLiveSync();
    openLivePanel();
    toast("已进入课堂：" + (room || cloud().config.defaultRoom));
  }
  function stopLiveSync(){
    if(state.live.dmStop){ state.live.dmStop(); state.live.dmStop = null; }
    if(state.live.qStop){ state.live.qStop(); state.live.qStop = null; }
  }
  function startLiveSync(){
    stopLiveSync();  /* 不叠加定时器 */
    var id = liveIdentity();
    if(!id || !hasCloud()) return;
    if(cloud().resetPollState) cloud().resetPollState();
    state.pollDegraded = false;
    state.live.lastDm = 0;
    state.live.lastQ = 0;
    state.live.dmStop = cloud().poll(function(){
      return cloud().fetchDanmaku(state.live.lastDm).then(function(rows){
        if(!rows.length) return;
        rows.forEach(function(r){
          state.live.lastDm = Math.max(state.live.lastDm, r.id);
          /* 已见 id 集合：阻断 :904-905 游标重置后的历史弹幕重放（FR-16 / NFR-08）。 */
          if(isSeen("danmaku", r.id)) return;
          markSeen("danmaku", r.id);
          if(r.visible !== false && (id.role === "teacher" || r.nickname !== id.nickname)) shoot(r.content);
        });
        if(id.role === "teacher") refreshTeacherList();
      });
    });
    state.live.qStop = cloud().poll(function(){
      return cloud().fetchQuestions(state.live.lastQ).then(function(rows){
        if(!rows.length) return;
        rows.forEach(function(r){ state.live.lastQ = Math.max(state.live.lastQ, r.id); });
        if(id.role === "student") showIncomingQuestion(rows[rows.length - 1]);
        else refreshTeacherList();
      });
    });
  }
  /** 连续 3 次轮询失败（3 × 2 s ≤ 6 s）由云端 poll() 回调，给出降级提示并留痕。 */
  function onPollDegraded(){
    state.pollDegraded = true;
    logSecurityEvent("poll_degraded", "degraded", "three_consecutive_failures");
    toast("云端同步连续 3 次失败，已降级停止轮询；窗口重新可见时补拉", "warn");
  }
  /** 窗口可见补拉 1 次：重置计数、重建单组定时器并补提待归档队列（FR-16）。 */
  function onVisibilityPull(){
    if(state.visibilityPulled) return;
    state.visibilityPulled = true;
    if(cloud() && cloud().resetPollState) cloud().resetPollState();
    state.pollDegraded = false;
    startLiveSync();
    flushCommitQueue();
  }
  function refreshTeacherList(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var box = byId("cfLiveDmList");
    if(box){
      cloud().fetchDanmaku(0, 100).then(function(rows){
        box.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.nickname) + "</span>" +
            '<span class="cf-dm-text">' + esc(r.content) + "</span>" +
            (r.visible !== false ? '<button type="button" class="cf-dm-hide" data-hide="' + r.id + '">隐藏</button>' : '<span class="cf-dm-hidden">已隐藏</span>') +
            "</div>";
        }).join("") : '<div class="cf-empty">暂无弹幕</div>';
      }).catch(function(){});
    }
    var qbox = byId("cfLiveQuestionList");
    if(qbox){
      cloud().fetchQuestions(0).then(function(rows){
        qbox.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          var opts = parseOptions(r.options);
          return '<div class="cf-q-row"><b>#' + r.id + " " + esc(r.stem) + "</b>" +
            '<span class="cf-sub">' + opts.map(function(o, i){ return "ABCD"[i] + ". " + esc(o); }).join(" · ") + "</span>" +
            '<button type="button" class="cf-btn ghost" data-stats="' + r.id + '">答题统计</button>' +
            '<button type="button" class="cf-btn ghost" data-withdraw="' + r.id + '">撤回</button></div>';
        }).join("") : '<div class="cf-empty">暂无已发布题目</div>';
      }).catch(function(){});
    }
  }
  function parseOptions(raw){
    if(Array.isArray(raw)) return raw;
    try { var a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch(e){ return []; }
  }
  function openLivePanel(){
    var id = liveIdentity();
    if(!id) return openLiveEntry();
    if(id.role === "teacher") openTeacherPanel(id);
    else openStudentPanel(id);
  }
  function openTeacherPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge teacher">教师端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<h4 class="cf-h4">发布随堂题</h4>' +
      '<label class="cf-field"><span>题干</span><textarea id="cfQStem" rows="2" maxlength="500" placeholder="例如：需求分析阶段的核心产出是什么？"></textarea></label>' +
      '<label class="cf-field"><span>选项（每行一个，A/B/C/D）</span><textarea id="cfQOpts" rows="4" placeholder="需求规格说明书&#10;项目计划&#10;测试报告&#10;用户手册"></textarea></label>' +
      '<label class="cf-field"><span>正确答案</span><select id="cfQAnswer"><option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="livePublish">发布题目</button>' +
      '<h4 class="cf-h4">弹幕管理</h4><div id="cfLiveDmList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">已发布题目</h4><div id="cfLiveQuestionList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>';
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    openModal("课堂互动 · 教师端", body, foot);
    refreshTeacherList();
    var mb = state.modal.querySelector(".cf-modal-body");
    mb.addEventListener("click", function(e){
      var t = e.target;
      if(t.matches && t.matches("[data-hide]")){
        cloud().hideDanmaku(t.getAttribute("data-hide")).then(function(){ toast("已隐藏该弹幕"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-withdraw]")){
        cloud().withdrawQuestion(t.getAttribute("data-withdraw")).then(function(){ toast("题目已撤回"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-stats]")) showStats(t.getAttribute("data-stats"));
    });
  }
  /* ---------------- T03：答题统计增强（A4） ---------------- */
  var OPTION_LABELS = ["A", "B", "C", "D"];
  var CSV_HEADER = "question_id,option,count,ratio,accuracy,exported_at";

  /** 统计只消费 fetchAnswers() 原始行与 IF-12 最小权限答案键；有效答卷按 0 ≤ choice < 4 过滤。 */
  function computeStats(questionId, rows, answerKey){
    var list = Array.isArray(rows) ? rows : [];
    var qid = parseInt(questionId, 10) || 0;
    var counts = [0, 0, 0, 0], valid = [];
    list.forEach(function(r){
      if(r && r.choice >= 0 && r.choice < 4){  /* 与基线 :991 的过滤一致 */
        counts[parseInt(r.choice, 10)]++;
        valid.push(r);
      }
    });
    var total = valid.length;
    var ratios = counts.map(function(n){ return total ? Math.round(n * 1000 / total) / 10 : 0; });
    return {
      question_id: qid,
      counts: counts,
      ratios: ratios,
      valid_rows: valid,
      total: total,
      accuracy: computeAccuracy(valid, answerKey),
      empty: total === 0,
      generated_at: nowIso()
    };
  }
  /** 正确率 = 答对人数 ÷ 有效答卷数，保留 1 位小数；答案键缺失显示「无答案键」不按 0 误算。 */
  function computeAccuracy(validRows, answerKey){
    var rows = Array.isArray(validRows) ? validRows : [];
    var missing = !answerKey || answerKey.no_answer_key === true ||
      !(answerKey.answer_index >= 0 && answerKey.answer_index < 4);
    if(!rows.length) return {value:null, label:"—", correct:0, total:0, missing_key:missing};
    if(missing) return {value:null, label:"无答案键", correct:0, total:rows.length, missing_key:true};
    var idx = parseInt(answerKey.answer_index, 10);
    var correct = rows.filter(function(r){ return parseInt(r.choice, 10) === idx; }).length;
    var value = Math.round(correct * 1000 / rows.length) / 10;
    return {value:value, label:value.toFixed(1) + "%", correct:correct, total:rows.length, missing_key:false};
  }
  /** 无作答空状态：A–D 均 0 人 / 0%，正确率「—」，不抛异常、不弹报错。 */
  function renderStatsEmpty(stats){
    var qid = stats ? stats.question_id : 0;
    return '<p class="cf-sub">题目 #' + esc(qid) + " · 暂无作答（有效答卷 0 份）</p>" +
      '<div class="cf-stats">' + OPTION_LABELS.map(function(k){
        return '<span class="cf-stat">' + k + " <b>0</b> 人（0%）</span>";
      }).join("") + "</div>" +
      '<div class="cf-empty">正确率 —</div>';
  }
  function renderStatsFilled(stats){
    var rows = stats.valid_rows || [];
    return '<p class="cf-sub">题目 #' + esc(stats.question_id) + " · 有效答卷总数 " + stats.total + " 份</p>" +
      '<div class="cf-stats">' + OPTION_LABELS.map(function(k, i){
        return '<span class="cf-stat">' + k + " <b>" + stats.counts[i] + "</b> 人（" + stats.ratios[i].toFixed(1) + "%）</span>";
      }).join("") + "</div>" +
      '<p class="cf-sub">正确率：' + esc(stats.accuracy.label) + "（" + stats.accuracy.correct + " / " + stats.accuracy.total + "）</p>" +
      '<div class="cf-live-list">' + rows.slice(-20).map(function(r){
        return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.display_name) +
          '</span><span class="cf-dm-text">' + OPTION_LABELS[parseInt(r.choice, 10)] + "</span></div>";
      }).join("") + "</div>";
  }
  function csvCell(v){
    var s = String(v == null ? "" : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /** UTF-8 含 BOM 的 CSV；字段固定，无作答时仅表头（FR-10）。 */
  function exportStatsCsv(stats, exportedAt){
    var s = stats || computeStats(0, [], null);
    var at = exportedAt || s.generated_at || nowIso();
    var lines = [CSV_HEADER];
    if(s.total > 0){
      var acc = (s.accuracy && s.accuracy.value !== null && s.accuracy.value !== undefined)
        ? s.accuracy.value.toFixed(1) : "";
      OPTION_LABELS.forEach(function(label, i){
        lines.push([s.question_id, label, s.counts[i], s.ratios[i].toFixed(1), acc, at].map(csvCell).join(","));
      });
    }
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }
  /** FR-17：正确率 < 可配置阈值时给出「建议讲评」，阈值口径写入规则文档。 */
  function renderDifficultyHint(stats){
    var threshold = state.difficultyThreshold;
    var acc = stats && stats.accuracy;
    if(!acc || acc.value === null || acc.value === undefined){
      return '<div class="cf-sub">学情提示：暂无可判定正确率（阈值 ' + threshold + "%）</div>";
    }
    return acc.value < threshold
      ? '<div class="cf-hint warn">正确率 ' + esc(acc.label) + " < 阈值 " + threshold + "% · 建议讲评</div>"
      : '<div class="cf-sub">学情提示：正确率 ' + esc(acc.label) + " ≥ 阈值 " + threshold + "%，暂不需讲评</div>";
  }
  function setDifficultyThreshold(value){
    state.difficultyThreshold = Number(value) > 0 ? Number(value) : DIFFICULTY_THRESHOLD;
    return state.difficultyThreshold;
  }

  function showStats(qid){
    var c = cloud();
    if(!c){ toast("互动模块未加载", "warn"); return; }
    /* 权限前置：真实约束仍由云端 RLS / 列级策略承担（AP-4 / W-02）。 */
    var guard = assertTeacherOnly("show_stats");
    var noKey = {question_id: parseInt(qid, 10) || 0, answer_index: null, no_answer_key: true};
    var keyPromise = guard.ok
      ? c.fetchAnswerKey(qid).catch(function(err){
          handleAnswerColumnDenied(err);
          return noKey;
        })
      : Promise.resolve(noKey);
    Promise.all([c.fetchAnswers(qid), keyPromise]).then(function(pair){
      var stats = computeStats(qid, pair[0] || [], pair[1]);
      state.lastStats = stats;
      var body = (stats.empty ? renderStatsEmpty(stats) : renderStatsFilled(stats)) +
        renderDifficultyHint(stats);
      openModal("答题统计", body,
        '<button type="button" class="cf-btn ghost" data-cf-modal="exportCsv">导出 CSV</button>' +
        '<button type="button" class="cf-btn ghost" data-cf-modal="liveBack">返回教师端</button>');
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  function openStudentPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge">学生端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<label class="cf-field"><span>发送弹幕到教师端</span><input id="cfLiveDmText" type="text" maxlength="200" placeholder="输入弹幕，回车发送"></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveSend">发送弹幕</button>' +
      '<h4 class="cf-h4">当前题目</h4><div id="cfLiveQuestion" class="cf-q-card"><div class="cf-empty">等待教师发布题目…</div></div>' +
      '<p class="cf-sub">弹幕与题目每 2 秒自动同步；无需刷新页面。</p>';
    openModal("课堂互动 · 学生端", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
    var f = byId("cfLiveDmText");
    f.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); sendLive(); } });
  }
  function sendLive(){
    var f = byId("cfLiveDmText");
    if(!f || !f.value.trim()){ toast("请输入弹幕内容", "warn"); return; }
    var text = f.value.trim();
    cloud().sendDanmaku(text).then(function(){ f.value = ""; shoot(text); f.focus(); }).catch(function(err){ toast(err.message, "warn"); });
  }
  function showIncomingQuestion(q){
    var box = byId("cfLiveQuestion");
    if(!box) return;
    if(state.live.currentQ === q.id) return;
    state.live.currentQ = q.id;
    var opts = parseOptions(q.options);
    box.innerHTML = '<div class="cf-q-stem">#' + q.id + " " + esc(q.stem) + "</div>" +
      opts.map(function(o, i){
        return '<button type="button" class="cf-q-opt" data-answer="' + q.id + ":" + i + '">' + "ABCD"[i] + ". " + esc(o) + "</button>";
      }).join("");
    var mb = state.modal && state.modal.querySelector(".cf-modal-body");
    if(!mb) return;
    mb.onclick = function(e){
      var b = e.target.closest ? e.target.closest("[data-answer]") : null;
      if(!b) return;
      var parts = b.getAttribute("data-answer").split(":");
      /* FR-15：以「课堂号 + 题目 ID + 匿名身份标识」为判定键，键已存在仅提示「已作答」。 */
      var id0 = liveIdentity();
      var room = (id0 && id0.room) || (cloud() && cloud().config.defaultRoom) || "ISAD";
      var key = answerIdempotencyKey(parts[0], room);
      if(state.answeredKeys[key] || (cloud().hasAnswered && cloud().hasAnswered(key))){
        toast("已作答"); return;
      }
      cloud().submitAnswer(parts[0], parts[1]).then(function(){
        state.answeredKeys[key] = true;
        toast("已提交答案 " + "ABCD"[parseInt(parts[1], 10)]);
        Array.prototype.forEach.call(box.querySelectorAll(".cf-q-opt"), function(x){ x.classList.remove("picked"); });
        b.classList.add("picked");
      }).catch(function(err){ toast(err.message, "warn"); });
    };
  }

  /* ---------------- 弹幕 ---------------- */
  function shoot(text){
    var layer = byId("cfDanmaku");
    if(!layer || layer.hidden || !text) return;
    var item = document.createElement("span");
    item.className = "cf-danmaku-item";
    item.textContent = text;
    item.style.top = (6 + Math.random() * 76) + "%";
    item.style.animationDuration = (10 + Math.random() * 5) + "s";
    layer.appendChild(item);
    item.addEventListener("animationend", function(){ item.remove(); });
  }
  function toggleDanmaku(btn){
    state.danmakuOn = !state.danmakuOn;
    var layer = byId("cfDanmaku");
    if(!layer){
      layer = document.createElement("div");
      layer.id = "cfDanmaku";
      layer.className = "cf-danmaku";
      layer.hidden = true;
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    layer.hidden = !state.danmakuOn;
    if(btn){
      btn.classList.toggle("on", state.danmakuOn);
      btn.setAttribute("aria-pressed", String(state.danmakuOn));
    }
    if(state.danmakuOn){
      shoot("ClassFlow 弹幕已开启");
      state.danmakuTimer = setInterval(function(){
        shoot(SEEDS[Math.floor(Math.random() * SEEDS.length)]);
      }, 2800);
      openDanmakuInput();
    }else{
      clearInterval(state.danmakuTimer);
      state.danmakuTimer = null;
      layer.innerHTML = "";
      toast("弹幕已关闭");
    }
  }
  function openDanmakuInput(){
    var body =
      '<p class="cf-sub">弹幕仅在本机显示，不上传、不共享。输入内容后点击发送。</p>' +
      '<label class="cf-field"><span>弹幕内容</span><input id="cfDanmakuText" type="text" maxlength="60" placeholder="例如：这道题我选 B，对吗？"></label>';
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="send">发送弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="stop">关闭弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭面板</button>';
    openModal("课堂弹幕", body, foot);
    var f = byId("cfDanmakuText");
    f.addEventListener("keydown", function(e){
      if(e.key === "Enter"){
        e.preventDefault();
        if(f.value.trim()){ shoot(f.value.trim()); f.value = ""; f.focus(); }
        else toast("请输入弹幕内容", "warn");
      }
    });
  }

  /* ---------------- 练习入口 ---------------- */
  function openPractice(){
    var titles = [
      "信息系统与智能体概述", "规划与可行性", "需求分析", "总体设计与架构",
      "知识库与提示词", "记忆与多模态", "工作流与多智能体", "低代码与 AI 编程", "实施测试与项目管理"
    ];
    var cards = titles.map(function(t, i){
      var n = i + 1 < 10 ? "0" + (i + 1) : String(i + 1);
      return '<a class="cf-practice-card" href="' + baseHref() + 'ch' + n + '.html"><b>第 ' + n + " 章</b>" + esc(t) + "</a>";
    }).join("");
    var body =
      '<p class="cf-sub">九章练习与实验入口均来自教材现有页面，点击即可打开。</p>' +
      '<div class="cf-practice-grid">' + cards +
        '<a class="cf-practice-card" href="' + baseHref() + 'lab-redesign.html"><b>实验体系</b>抗 AI 代做四机制</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + 'project-packs.html"><b>场景项目包</b>三套贯穿式项目</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + '课程实验环境.html"><b>实验环境</b>平台与工具说明</a>' +
      "</div>";
    openModal("练习入口", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
  }

  /* ---------------- T04：课堂过程数据入仓（IF-13 / IF-14） ---------------- */
  function withFields(base, extra){
    Object.keys(extra).forEach(function(k){ base[k] = extra[k]; });
    return base;
  }
  function archivePath(room, category){ return ARCHIVE_ROOT + room + "/" + ARCHIVE_FILES[category]; }
  function archiveCommitMessage(room, category, generatedAt){
    return "data(classroom-data/" + room + "): 归档 " + category + " · generated_at=" + (generatedAt || nowIso());
  }
  function archiveDigest(value){
    var s = String(value == null ? "" : value);
    if(cloud() && cloud().stableDigest) return "a" + cloud().stableDigest(s);
    var h = 2166136261;
    for(var i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return "a" + ("00000000" + h.toString(16)).slice(-8);
  }

  /**
   * 按 §4.1.5 字段规范组装某一类别的入仓文本。
   * 返回 {path, category, room, text, record_count, cursor, source, generated_at}。
   * 全过程不经云端直写仓库，只消费 DF-04 增量行与 S2 本地状态。
   */
  function buildArchiveText(room, category, rows, generatedAt, cursorHint, options){
    var opt = options || {};
    var list = Array.isArray(rows) ? rows : [];
    var at = generatedAt || nowIso();
    var cursor = typeof cursorHint === "number" ? cursorHint : (state.archive.cursor[category] || 0);
    var source = category === "roster-attendance" ? "local_state" :
      (category === "stats" ? "computed" : "cloud_poll");
    var base = {
      schema_version: ARCHIVE_SCHEMA,
      room: room,
      category: category,
      generated_at: at,
      cursor: cursor,
      record_count: 0,
      source: source
    };
    var records = [], maxId = cursor;

    if(category === "roster-attendance"){
      records = list.map(function(r){
        var major = trim(r.专业 || r.major) || MAJOR_DEFAULT;
        var st = r.状态 || r.status || "正常";
        return {
          masked_student_id: maskStudentId(r.学号 || r.student_id || "", room),
          major: major,
          default_source: major === MAJOR_DEFAULT ? MAJOR_DEFAULT_SOURCE : "",
          status: STATUS.indexOf(st) > -1 ? st : "正常",
          note: String(r.备注 || r.note || ""),
          changed_at: r.changed_at || at,
          operator_role: r.operator_role || "teacher",
          change_from: r.change_from || "",
          change_to: r.change_to || st
        };
      });
    }else if(category === "danmaku"){
      records = list.filter(function(r){
        return parseInt(r.id, 10) > cursor && !isSeen("danmaku", r.id);
      }).map(function(r){
        maxId = Math.max(maxId, parseInt(r.id, 10));
        return {id:parseInt(r.id, 10), content:String(r.content || ""), nickname:String(r.nickname || ""),
          visible:r.visible !== false, created_at:r.created_at || at};
      });
    }else if(category === "questions"){
      records = list.filter(function(r){ return parseInt(r.id, 10) > cursor; }).map(function(r){
        maxId = Math.max(maxId, parseInt(r.id, 10));
        /* 只取 6 个字段，剔除答案键与解析（§4.1.4 第 ⑥ 项）。 */
        return {id:parseInt(r.id, 10), stem:String(r.stem || ""), options:parseOptions(r.options),
          published:r.published !== false, created_at:r.created_at || at, updated_at:r.updated_at || at};
      });
    }else if(category === "answers"){
      records = list.filter(function(r){ return parseInt(r.id, 10) > cursor && r.choice >= 0 && r.choice < 4; })
        .map(function(r){
          maxId = Math.max(maxId, parseInt(r.id, 10));
          return {id:parseInt(r.id, 10), question_id:parseInt(r.question_id, 10) || 0,
            display_name:String(r.display_name || ""), choice:parseInt(r.choice, 10),
            created_at:r.created_at || at,
            idempotency_key:archiveDigest(answerIdempotencyKey(r.question_id, room))};
        });
    }else if(category === "stats"){
      var answerRows = Array.isArray(rows) ? rows : ((rows && rows.answers) || []);
      var qid = opt.question_id || (answerRows[0] && answerRows[0].question_id) || 0;
      var stats = computeStats(qid, answerRows, opt.answer_key || null);
      var text = exportStatsCsv(stats, at);
      return {
        path:archivePath(room, category), category:category, room:room, text:text,
        record_count:stats.total > 0 ? 4 : 0, cursor:0, source:source, generated_at:at
      };
    }

    base.cursor = maxId;
    base.record_count = records.length;
    withFields(base, {records:records});
    return {
      path:archivePath(room, category), category:category, room:room,
      text:JSON.stringify(base, null, 2) + "\n",
      record_count:records.length, cursor:maxId, source:source, generated_at:at
    };
  }

  /** 归档侧安全事件文本：仅 6 个留痕字段 + 公共字段，不含凭据与完整学号。 */
  function buildSecurityEventsText(room, events, generatedAt){
    var at = generatedAt || nowIso();
    var list = (events || getSecurityEvents()).map(function(ev){
      return {
        occurred_at:ev.occurred_at || at,
        room:ev.room || room,
        actor_role:ev.actor_role || "student",
        action:ev.action || "unknown",
        result:ev.result || "denied",
        reason_code:ev.reason_code || ""
      };
    });
    var doc = {
      schema_version:ARCHIVE_SCHEMA, room:room, category:"security-events",
      generated_at:at, cursor:0, record_count:list.length, source:"computed", records:list
    };
    return JSON.stringify(doc, null, 2) + "\n";
  }

  /** buildArchiveManifest()：本课堂全部文件、游标、脱敏口径与隐私边界。 */
  function buildArchiveManifest(room, files, commitSha){
    var list = Array.isArray(files) ? files : [];
    var maxCursor = 0;
    var entries = list.map(function(f){
      maxCursor = Math.max(maxCursor, Number(f.cursor) || 0);
      return {
        path:f.path || archivePath(room, f.category),
        category:f.category,
        cursor:Number(f.cursor) || 0,
        record_count:Number(f.record_count) || 0,
        source:f.source || "computed",
        commit_sha:(f.commit_sha || "")
      };
    });
    return {
      schema_version:ARCHIVE_SCHEMA,
      room:room,
      category:"manifest",
      generated_at:nowIso(),
      cursor:maxCursor,
      record_count:entries.length,
      source:"computed",
      commit_sha:commitSha || state.archive.lastSha[room] || "",
      masked_student_id:maskStudentId("2503408001", room),
      files:entries,
      mask_rule:"保留前 4 后 4、中间掩码；同一课堂内同一学号映射一致且不可逆",
      privacy_boundary:"完整学号、凭据与答案键均不入仓；stats.csv 仅含聚合值",
      note:"示例/虚构课堂数据，字段口径见 D4 §4.1.5"
    };
  }

  /** 脱敏与字段口径前置校验：不合规即拒绝归档，不写入不合规文本（IF-13 错误情形 ④）。 */
  function validateArchiveText(artifact, room){
    var reasons = [];
    var text = artifact && artifact.text ? artifact.text : "";
    if(!artifact || artifact.room !== room) reasons.push("room 与目录不一致");
    if(ARCHIVE_CATEGORIES.indexOf(artifact && artifact.category) < 0) reasons.push("category 不在枚举内");
    if(!text) reasons.push("归档文本为空");
    if(text.indexOf("answer_index") > -1 || text.indexOf("explanation") > -1) reasons.push("答案键字段不得入仓");
    /* 凭据形态以拼接方式构造，避免把任何完整值 / 前缀字面量写进源码或文档。 */
    var secretShape = new RegExp("(?:gh" + "p_|github_" + "pat_|wbpk_)[A-Za-z0-9_]{10,}|isad-teacher-\\d{4}");
    if(secretShape.test(text)) reasons.push("凭据完整值不得入仓");
    if(/\b\d{8,12}\b/.test(text)) reasons.push("完整学号不得入仓");
    if(artifact && artifact.record_count < 0) reasons.push("record_count 非法");
    if(artifact && ["cloud_poll", "local_state", "computed"].indexOf(artifact.source) < 0) reasons.push("source 不在枚举内");
    return {ok:reasons.length === 0, reasons:reasons};
  }

  /** IF-14：仅 409 冲突重取 SHA 再提交、最多 2 次；其余错误不重试。 */
  function isShaConflict(err){
    if(!err) return false;
    if(err.status === 409) return true;
    return /409|sha.*conflict|conflict/i.test(String(err.message || ""));
  }
  function retryOnShaConflict(task, maxRetry){
    var limit = (typeof maxRetry === "number" && maxRetry >= 0) ? maxRetry : 2;
    var attempts = 0;
    function attempt(){
      return Promise.resolve().then(task).catch(function(err){
        if(!isShaConflict(err) || attempts >= limit){
          return {ok:false, queued:true, reason:(err && err.message) || "未入仓", attempts:attempts + 1, retries:attempts};
        }
        attempts++;
        return attempt();  /* task 内部重新调用 getOnlineSha() */
      });
    }
    return attempt();
  }

  function persistCommitQueue(){
    try {
      localStorage.setItem(COMMIT_QUEUE_KEY, JSON.stringify(commitQueue));
      return true;
    } catch(e){
      return downloadText("classflow-commit-queue.json", JSON.stringify(commitQueue, null, 2),
        "application/json;charset=utf-8");
    }
  }
  function enqueueCommit(artifact, reason){
    commitQueue.push({
      path:artifact.path, category:artifact.category, room:artifact.room,
      text:artifact.text, message:artifact.message, generated_at:artifact.generated_at,
      attempts:0, reason:reason || "未入仓"
    });
    persistCommitQueue();
    logSecurityEvent("archive_commit", "failed", "commit_queued");
    toast("未入仓：" + (reason || "提交失败") + "，已保留待归档队列", "warn");
    return getCommitQueue();
  }
  function getCommitQueue(){ return commitQueue.slice(); }
  function clearCommitQueue(){
    commitQueue = [];
    persistCommitQueue();
    return [];
  }

  /** 提交单个归档文本：复用 getOnlineSha() / putOnline() 的 SHA 更新能力，语义化 commit message。 */
  function commitArchiveText(artifact){
    var token = getToken();
    if(!token) return Promise.resolve({ok:false, reason:"缺少会话级令牌"});
    var path = artifact.path;
    var message = artifact.message || archiveCommitMessage(artifact.room, artifact.category, artifact.generated_at);
    function task(){
      return getOnlineSha(token, path).then(function(sha){
        return putOnline(token, artifact.text, sha, {path:path, message:message});
      });
    }
    return retryOnShaConflict(task, 2).then(function(res){
      if(res && res.ok === false){
        return {ok:false, reason:res.reason || "未入仓", attempts:res.attempts};
      }
      var sha = (res && res.content && res.content.sha) || "";
      state.archive.lastSha[path] = sha;
      var delay = Date.now() - Date.parse(artifact.generated_at);
      if(isNaN(delay)) delay = 0;
      state.archive.delaySamples.push(delay);
      if(delay > ARCHIVE_DELAY_LIMIT_MS){
        state.archive.lateArrivals.push({path:path, generated_at:artifact.generated_at, delay_ms:delay});
        logSecurityEvent("archive_commit", "late", "delay_over_60s");
      }
      logSecurityEvent("archive_commit", "success", "archived");
      return {ok:true, sha:sha, message:message, delay_ms:delay, response:res};
    });
  }

  /** 窗口可见 / 下一轮补提：失败载荷不丢、不空转。 */
  function flushCommitQueue(){
    var pending = commitQueue.splice(0, commitQueue.length);
    return pending.reduce(function(chain, item){
      return chain.then(function(acc){
        return commitArchiveText(item).then(function(res){
          if(res.ok) acc.succeeded++;
          else { commitQueue.push(item); acc.failed++; }
          return acc;
        });
      });
    }, Promise.resolve({succeeded:0, failed:0})).then(function(acc){
      persistCommitQueue();
      return {ok:acc.failed === 0, retried:pending.length, succeeded:acc.succeeded, failed:acc.failed};
    });
  }

  /** IF-13：组装 → 脱敏/字段校验 → 提交 → 409 重试 → 失败留队列提示「未入仓」。 */
  function archiveClassroomData(payload){
    var p = payload || {};
    var id = liveIdentity();
    var room = trim(p.room) || (id && id.room) || (cloud() && cloud().config.defaultRoom) || "ISAD";
    var category = trim(p.category);
    var generatedAt = p.generated_at || nowIso();
    if(ARCHIVE_CATEGORIES.indexOf(category) < 0){
      return Promise.resolve({ok:false, files:[], message:"不支持的数据类别：" + category});
    }
    if(room.length < 1 || room.length > 64){
      return Promise.resolve({ok:false, files:[], message:"课堂号长度非法"});
    }
    var artifact;
    try {
      artifact = buildArchiveText(room, category, p.rows || [], generatedAt, p.cursor, p);
    } catch(e){
      return Promise.resolve({ok:false, files:[], message:"归档文本组装失败：" + e.message});
    }
    var check = validateArchiveText(artifact, room);
    if(!check.ok){
      logSecurityEvent("archive_commit", "denied", "field_or_mask_check_failed");
      return Promise.resolve({ok:false, files:[], message:"拒绝归档：" + check.reasons.join("；")});
    }
    if(artifact.record_count === 0){
      return Promise.resolve({ok:true, files:[], message:"无新数据，未生成空提交"});
    }
    artifact.message = archiveCommitMessage(room, category, generatedAt);
    if(p.dryRun){
      return Promise.resolve({ok:true, files:[artifact], message:artifact.message, artifact:artifact});
    }
    return commitArchiveText(artifact).then(function(res){
      if(res.ok){
        if(state.archive.cursor[category] !== undefined){
          state.archive.cursor[category] = Math.max(state.archive.cursor[category], artifact.cursor);
        }
        var result = {
          ok:true,
          files:[{path:artifact.path, category:category, cursor:artifact.cursor,
            record_count:artifact.record_count, source:artifact.source, commit_sha:res.sha}],
          message:res.message,
          commit_sha:res.sha,
          delay_ms:res.delay_ms
        };
        return result;
      }
      enqueueCommit(artifact, res.reason);
      return {ok:false, files:[], message:"未入仓：" + res.reason, queued:true};
    });
  }
  function getArchiveCursor(){ return JSON.parse(JSON.stringify(state.archive.cursor)); }
  function getArchiveDelaySamples(){ return state.archive.delaySamples.slice(); }
  function getLateArrivals(){ return state.archive.lateArrivals.slice(); }

  /* ---------------- 启动 ---------------- */
  document.addEventListener("DOMContentLoaded", function(){
    var local = loadLocal();
    if(local) state.roster = local;
    else loadFromRepo(true).catch(function(){});
    initDock();
    if(cloud() && cloud().getIdentity()){
      cloud().ready().then(startLiveSync).catch(function(){});
    }
    document.addEventListener("visibilitychange", function(){
      if(!document.hidden){ state.visibilityPulled = false; onVisibilityPull(); }
    });
  });

  /* 供自动化检查使用（全部为本地 mock / 示例数据可复现调用） */
  window.ClassFlow = {
    parseText: parseRosterText,
    guessMapping: guessMapping,
    rosterJson: rosterJson,
    getRoster: function(){ return state.roster; },
    /* T01 公共能力 */
    maskStudentId: maskStudentId,
    logSecurityEvent: logSecurityEvent,
    getSecurityEvents: getSecurityEvents,
    assertTeacherOnly: assertTeacherOnly,
    handleAnswerColumnDenied: handleAnswerColumnDenied,
    answerIdempotencyKey: answerIdempotencyKey,
    isSeen: isSeen,
    markSeen: markSeen,
    /* T02 名单校验 */
    validateRosterRows: validateRosterRows,
    renderImportSummary: renderImportSummary,
    runImportPipeline: runImportPipeline,
    confirmImport: confirmImport,
    getImportTiming: function(){ return state.importTiming; },
    /* T03 统计 */
    computeStats: computeStats,
    computeAccuracy: computeAccuracy,
    renderStatsEmpty: renderStatsEmpty,
    exportStatsCsv: exportStatsCsv,
    renderDifficultyHint: renderDifficultyHint,
    setDifficultyThreshold: setDifficultyThreshold,
    getLastStats: function(){ return state.lastStats; },
    showStats: showStats,
    /* T04 归档 */
    archiveClassroomData: archiveClassroomData,
    buildArchiveText: buildArchiveText,
    buildArchiveManifest: buildArchiveManifest,
    buildSecurityEventsText: buildSecurityEventsText,
    validateArchiveText: validateArchiveText,
    retryOnShaConflict: retryOnShaConflict,
    archiveCommitMessage: archiveCommitMessage,
    getCommitQueue: getCommitQueue,
    clearCommitQueue: clearCommitQueue,
    flushCommitQueue: flushCommitQueue,
    getArchiveCursor: getArchiveCursor,
    getArchiveDelaySamples: getArchiveDelaySamples,
    getLateArrivals: getLateArrivals,
    onVisibilityPull: onVisibilityPull,
    onPollDegraded: onPollDegraded,
    /* v1.0 五类功能回归检查入口 */
    openUploadModal: openUploadModal,
    performUpload: performUpload,
    openPractice: openPractice
  };
})();
