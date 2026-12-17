/* ===========================================================
   ClassFlow Cloud · 师生双向互动数据层
   依赖：vendor/workbuddy-cloud-sdk.global.js（本地内置，CDN 兜底）
   说明：云端 SDK 不提供实时订阅，采用 2 秒轮询实现秒级同步。
   身份：课堂号 + 昵称；教师需口令，仅用于 UI 角色区分。
   本期（D5）新增：公共能力 T01、教师专用取答案键 IF-12、轮询失败计数与降级。
   =========================================================== */
(function(){
  "use strict";

  /* publicConfig 来自云服务开通返回值，可直接随静态站点分发 */
  var CFG = {
    endpoint: "https://isad-classflow.app.workbuddy.host",
    oauthRelayBaseUrl: "https://www.workbuddy.cn/v2/as/genie-baas/oauth",
    publishableKey: "wbpk_****（已脱敏，运行前填入公开配置值）",
    sdkLocal: "../vendor/workbuddy-cloud-sdk.global.js",
    sdkCdn: "https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-cloud-sdk@dev/lib/index.global.js",
    teacherCode: "isad-teacher-****",
    defaultRoom: "ISAD",
    pollMs: 2000
  };

  var ID_KEY = "isad_classflow_live_identity_v1";
  var ANON_KEY = "isad_classflow_anon_v1";
  var EVENT_LIMIT = 500;
  var POLL_FAIL_LIMIT = 3;
  var ANSWER_DENIED_MSG = "仅教师可读取答案键";
  var state = {
    client: null,
    readyPromise: null,
    identity: null,
    /* T01：安全事件、教师会话答案键、幂等键、失败计数、已见 id 集合 */
    securityEvents: [],
    answerKeys: {},
    answeredKeys: {},
    pollFailures: 0,
    pollDegraded: false,
    seenIds: {danmaku: {}, questions: {}, answers: {}}
  };

  function loadScript(src){
    return new Promise(function(resolve, reject){
      var s = document.createElement("script");
      s.src = src;
      s.onload = function(){ resolve(true); };
      s.onerror = function(){ reject(new Error("加载失败：" + src)); };
      document.head.appendChild(s);
    });
  }
  function ensureClient(){
    if(state.client) return Promise.resolve(state.client);
    if(state.readyPromise) return state.readyPromise;
    state.readyPromise = (window.WorkBuddyCloud
        ? Promise.resolve(true)
        : loadScript(CFG.sdkLocal).catch(function(){ return loadScript(CFG.sdkCdn); })
      ).then(function(){
        if(!window.WorkBuddyCloud || typeof window.WorkBuddyCloud.createWorkBuddyCloud !== "function"){
          throw new Error("云端 SDK 未就绪");
        }
        state.client = window.WorkBuddyCloud.createWorkBuddyCloud({
          endpoint: CFG.endpoint,
          oauthRelayBaseUrl: CFG.oauthRelayBaseUrl,
          publishableKey: CFG.publishableKey
        });
        return state.client;
      }).catch(function(e){
        state.readyPromise = null;
        throw e;
      });
    return state.readyPromise;
  }

  function unwrap(res){
    if(res && res.error) throw new Error(res.error.message || "云端请求失败");
    return (res && res.data) || [];
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function roomOf(){ return (state.identity && state.identity.room) || CFG.defaultRoom; }
  function roleOf(){ return (state.identity && state.identity.role) || "student"; }

  function loadIdentity(){
    try {
      var raw = localStorage.getItem(ID_KEY);
      var obj = raw ? JSON.parse(raw) : null;
      return obj && obj.role && obj.nickname ? obj : null;
    } catch(e){ return null; }
  }
  function setIdentity(role, room, nickname){
    state.identity = {role: role, room: trim(room) || CFG.defaultRoom, nickname: trim(nickname) || "同学"};
    try { localStorage.setItem(ID_KEY, JSON.stringify(state.identity)); } catch(e){}
    return state.identity;
  }
  function clearIdentity(){
    state.identity = null;
    try { localStorage.removeItem(ID_KEY); } catch(e){}
  }
  /* A3 教师身份改造本期不立项：checkTeacherCode() 保持基线明文比对口径不变，
     常量仅由主理人做脱敏处理；残余风险见 D4 §4.4。 */
  function checkTeacherCode(code){ return trim(code) === CFG.teacherCode; }

  /* ---------------- T01 公共能力：留痕、权限前置、幂等键、去重与失败计数 ---------------- */
  /** 记录 1 条安全事件；事件仅含时间 / 课堂号 / 身份角色 / 结果 / 原因码，不含凭据与完整学号。 */
  function logSecurityEvent(action, result, reasonCode, actorRole){
    var ev = {
      occurred_at: new Date().toISOString(),
      room: roomOf(),
      actor_role: actorRole || roleOf(),
      action: action || "unknown",
      result: result || "denied",
      reason_code: reasonCode || ""
    };
    state.securityEvents.push(ev);
    if(state.securityEvents.length > EVENT_LIMIT) state.securityEvents.shift();
    return ev;
  }
  function getSecurityEvents(){ return state.securityEvents.slice(); }
  function clearSecurityEvents(){ state.securityEvents = []; }

  /** IF-12 权限前置：返回 {ok, identity, reason, event}；非教师留痕 1 条拒绝事件。 */
  function assertTeacherOnly(action){
    var allowed = !!(state.identity && state.identity.role === "teacher");
    var ev = logSecurityEvent(action || "teacher_only_access",
      allowed ? "allowed" : "denied",
      allowed ? "teacher_role" : "not_teacher");
    return {
      ok: allowed,
      identity: allowed ? state.identity : null,
      reason: allowed ? "" : ANSWER_DENIED_MSG,
      event: ev
    };
  }

  /** 越权 / 42501 的可读提示；返回提示文案并留痕，绝不空白或吞掉错误。 */
  function handleAnswerColumnDenied(err){
    var msg = (err && err.message) || ANSWER_DENIED_MSG;
    if(msg.indexOf("42501") > -1) msg = "无权限读取答案列（42501）";
    if(msg.indexOf("fetch") > -1 || msg.indexOf("Failed") > -1) msg = "网络请求失败，请检查网络后重试";
    logSecurityEvent("answer_key_denied", "denied", "answer_column_protected");
    return msg;
  }

  /** 会话内稳定匿名标识：不含真实学号与姓名，仅存会话存储。 */
  function anonymousId(){
    var key = "";
    try { key = sessionStorage.getItem(ANON_KEY) || ""; } catch(e){}
    if(!key){
      key = "anon-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
      try { sessionStorage.setItem(ANON_KEY, key); } catch(e){}
    }
    return key;
  }
  /** 非加密稳定摘要，仅供幂等判定键与归档 idempotency_key 使用，不可逆推出身份原值。 */
  function stableDigest(s){
    var h = 2166136261;
    for(var i = 0; i < s.length; i++){
      h ^= s.charCodeAt(i);
      h = (h * 16777619) >>> 0;
    }
    return ("00000000" + h.toString(16)).slice(-8);
  }
  /** FR-15 判定键：课堂号 + 题目 ID + 匿名身份标识（脱敏摘要）。 */
  function answerIdempotencyKey(questionId, room){
    return "cf-" + trim(room || roomOf()) + "-q" + (parseInt(questionId, 10) || 0) + "-" + stableDigest(anonymousId());
  }
  function hasAnswered(key){ return !!state.answeredKeys[key]; }

  /** 已见 id 集合：与 .gt("id", n) 游标共同防止刷新重放（FR-16 / NFR-08）。 */
  function isSeen(kind, id){ return !!(state.seenIds[kind] && state.seenIds[kind][String(id)]); }
  function markSeen(kind, id){
    if(!state.seenIds[kind]) state.seenIds[kind] = {};
    state.seenIds[kind][String(id)] = true;
    return true;
  }
  function resetPollState(){
    state.pollFailures = 0;
    state.pollDegraded = false;
    return pollStatus();
  }
  function pollStatus(){
    return {failures: state.pollFailures, degraded: state.pollDegraded, limit: POLL_FAIL_LIMIT};
  }

  /* ---------------- 弹幕 ---------------- */
  function sendDanmaku(text){
    var id = state.identity;
    if(!id) return Promise.reject(new Error("请先进入课堂"));
    var content = trim(text).slice(0, 200);
    if(!content) return Promise.reject(new Error("弹幕内容不能为空"));
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").insert({
        room: id.room, content: content, nickname: id.nickname, visible: true
      }).select("id, content, nickname, created_at");
    }).then(unwrap);
  }
  function fetchDanmaku(sinceId, limit){
    var n = parseInt(sinceId, 10) || 0;
    return ensureClient().then(function(c){
      var q = c.database.from("cf_danmaku")
        .select("id, room, content, nickname, visible, created_at")
        .eq("room", roomOf())
        .gt("id", n)
        .order("id", {ascending:true})
        .limit(Math.min(parseInt(limit, 10) || 50, 100));
      return q;
    }).then(unwrap);
  }
  function hideDanmaku(id){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可隐藏弹幕"));
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").update({visible:false}).eq("id", id).select("id, visible");
    }).then(unwrap);
  }

  /* ---------------- 题目 ---------------- */
  function publishQuestion(q){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可发布题目"));
    var stem = trim(q.stem).slice(0, 500);
    if(!stem) return Promise.reject(new Error("题干不能为空"));
    var payload = {
      room: roomOf(),
      stem: stem,
      options: JSON.stringify((q.options || []).map(function(o){ return trim(o).slice(0, 120); }).filter(Boolean)),
      answer_index: parseInt(q.answer_index, 10) >= 0 ? parseInt(q.answer_index, 10) : 0,
      explanation: trim(q.explanation || "").slice(0, 500),
      published: true,
      updated_at: new Date().toISOString()
    };
    return ensureClient().then(function(c){
      return c.database.from("cf_questions").insert(payload).select("id, stem, options, published, created_at");
    }).then(unwrap).then(function(rows){
      /* 发布回执不回显答案列；教师会话内缓存答案键，供 IF-12 在 42501 时回落，不改云端策略（W-02）。 */
      if(rows && rows.length && rows[0].id !== undefined){
        state.answerKeys[parseInt(rows[0].id, 10)] = payload.answer_index;
      }
      return rows;
    });
  }
  function fetchQuestions(sinceId){
    var n = parseInt(sinceId, 10) || 0;
    return ensureClient().then(function(c){
      return c.database.from("cf_questions")
        .select("id, room, stem, options, published, created_at")
        .eq("room", roomOf())
        .eq("published", true)
        .gt("id", n)
        .order("id", {ascending:true})
        .limit(100);
    }).then(unwrap);
  }
  function withdrawQuestion(id){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可撤回题目"));
    return ensureClient().then(function(c){
      return c.database.from("cf_questions").update({published:false, updated_at:new Date().toISOString()}).eq("id", id).select("id, published");
    }).then(unwrap);
  }

  /**
   * IF-12 教师专用取答案键。
   * 权限前置 → 教师侧最小列查询；云端 42501 时仅回落教师会话内答案键，绝不放宽学生端列清单。
   * 成功仅返回 {question_id, answer_index}；题目不存在 / 答案键缺失返回明确的「无答案键」。
   */
  function fetchAnswerKey(questionId){
    var guard = assertTeacherOnly("fetch_answer_key");
    if(!guard.ok) return Promise.reject(new Error(handleAnswerColumnDenied(new Error(guard.reason))));
    var qid = parseInt(questionId, 10);
    if(!qid) return Promise.resolve({
      question_id: qid || 0, answer_index: null, no_answer_key: true, message: "无答案键"
    });
    return ensureClient().then(function(c){
      return c.database.from("cf_questions")
        .select("id, answer_index")
        .eq("room", roomOf())
        .eq("id", qid)
        .limit(1);
    }).then(unwrap).then(function(rows){
      var row = rows && rows[0];
      if(row && row.answer_index >= 0 && row.answer_index < 4){
        return {question_id: qid, answer_index: parseInt(row.answer_index, 10)};
      }
      if(state.answerKeys[qid] !== undefined && state.answerKeys[qid] >= 0){
        return {question_id: qid, answer_index: parseInt(state.answerKeys[qid], 10)};
      }
      return {question_id: qid, answer_index: null, no_answer_key: true, message: "无答案键"};
    }).catch(function(e){
      var msg = handleAnswerColumnDenied(e);
      if(state.answerKeys[qid] !== undefined && state.answerKeys[qid] >= 0){
        return {question_id: qid, answer_index: parseInt(state.answerKeys[qid], 10)};
      }
      return Promise.reject(new Error(msg));
    });
  }

  /* ---------------- 答卷 ---------------- */
  function submitAnswer(questionId, choice){
    if(!state.identity) return Promise.reject(new Error("请先进入课堂"));
    var qid = parseInt(questionId, 10);
    var idx = parseInt(choice, 10);
    if(!qid || idx < 0) return Promise.reject(new Error("作答无效"));
    /* FR-15：同一幂等判定键仅 1 份有效答卷，键已存在不新增 insert。 */
    var key = answerIdempotencyKey(qid, state.identity.room);
    if(state.answeredKeys[key]) return Promise.reject(new Error("已作答"));
    return ensureClient().then(function(c){
      return c.database.from("cf_answers").insert({
        question_id: qid, room: roomOf(), display_name: state.identity.nickname, choice: idx
      }).select("id, question_id, choice, created_at");
    }).then(unwrap).then(function(rows){
      state.answeredKeys[key] = true;
      return rows;
    });
  }
  function fetchAnswers(questionId){
    return ensureClient().then(function(c){
      return c.database.from("cf_answers")
        .select("id, question_id, display_name, choice, created_at")
        .eq("room", roomOf())
        .eq("question_id", parseInt(questionId, 10))
        .order("id", {ascending:true})
        .limit(500);
    }).then(unwrap);
  }

  /* ---------------- 轮询调度（T01：吞错误改为失败计数与降级） ---------------- */
  function poll(task, ms){
    var timer = null, stopped = false;
    function run(){
      if(stopped || state.pollDegraded) return;
      Promise.resolve().then(task).then(function(){
        state.pollFailures = 0;
      }).catch(function(){
        state.pollFailures++;
        logSecurityEvent("poll_failure", "failed", "poll_error");
        if(state.pollFailures >= POLL_FAIL_LIMIT){
          state.pollDegraded = true;
          stopped = true;
          clearInterval(timer);
          logSecurityEvent("poll_degraded", "degraded", "three_consecutive_failures");
          if(window.ClassFlow && typeof window.ClassFlow.onPollDegraded === "function"){
            window.ClassFlow.onPollDegraded();
          }
        }
      });
    }
    run();
    timer = setInterval(run, ms || CFG.pollMs);
    return function(){ stopped = true; clearInterval(timer); };
  }

  state.identity = loadIdentity();

  window.ClassFlowCloud = {
    config: CFG,
    ready: ensureClient,
    getIdentity: function(){ return state.identity; },
    setIdentity: setIdentity,
    clearIdentity: clearIdentity,
    checkTeacherCode: checkTeacherCode,
    logSecurityEvent: logSecurityEvent,
    getSecurityEvents: getSecurityEvents,
    clearSecurityEvents: clearSecurityEvents,
    assertTeacherOnly: assertTeacherOnly,
    handleAnswerColumnDenied: handleAnswerColumnDenied,
    answerIdempotencyKey: answerIdempotencyKey,
    stableDigest: stableDigest,
    hasAnswered: hasAnswered,
    isSeen: isSeen,
    markSeen: markSeen,
    resetPollState: resetPollState,
    pollStatus: pollStatus,
    sendDanmaku: sendDanmaku,
    fetchDanmaku: fetchDanmaku,
    hideDanmaku: hideDanmaku,
    publishQuestion: publishQuestion,
    fetchQuestions: fetchQuestions,
    fetchAnswerKey: fetchAnswerKey,
    withdrawQuestion: withdrawQuestion,
    submitAnswer: submitAnswer,
    fetchAnswers: fetchAnswers,
    poll: poll
  };
})();
