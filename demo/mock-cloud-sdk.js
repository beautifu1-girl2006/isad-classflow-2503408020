/* ===========================================================
   演示用本地 mock · 云端 SDK 垫片（浏览器端，无任何网络请求）
   -----------------------------------------------------------
   为什么需要它：
   classflow-cloud.js 的 ensureClient() 在 window.WorkBuddyCloud 已存在时
   会直接复用，不再加载 vendor SDK 或 CDN。本文件在 classflow-cloud.js
   之前加载，提供一个内存版 database.from() 链式接口，使改动后的
   classflow-cloud.js / classflow.js 能在浏览器里真实运行，
   同时不触碰线上云端生产数据（考题 1.2 第 3 条 / W-03）。

   边界声明：
   - 全部数据来自 demo-data.js 的示例 / 虚构数据；
   - 不发出 fetch / XHR / WebSocket，不加载外部脚本；
   - 列级权限按线上策略模拟：select 列清单含 answer_index 且非教师
     身份时返回 42501，用于演示「学生端不可读答案列」；
   - 本文件仅用于课堂现场演示，不属于 D5 交付成果的运行时依赖。
   =========================================================== */
(function(){
  "use strict";

  var ID_KEY = "isad_classflow_live_identity_v1";
  var DATA = window.DEMO_DATA || {room:"ISAD-DEMO-01", questions:[], danmaku:[], answers:[]};
  var TABLES = ["cf_danmaku", "cf_questions", "cf_answers"];

  function clone(o){ return JSON.parse(JSON.stringify(o)); }
  function identity(){
    try {
      var raw = localStorage.getItem(ID_KEY);
      var o = raw ? JSON.parse(raw) : null;
      return (o && o.role && o.nickname) ? o : null;
    } catch(e){ return null; }
  }
  function effectiveRoom(){
    var id = identity();
    return (id && id.room) || DATA.room;
  }
  function parseCols(s){
    return String(s || "").split(",").map(function(x){ return x.trim(); }).filter(Boolean);
  }
  function project(row, cols){
    if(!cols.length) return clone(row);
    var out = {};
    cols.forEach(function(c){ if(Object.prototype.hasOwnProperty.call(row, c)) out[c] = row[c]; });
    return out;
  }
  function looseEq(a, b){
    if(a === b) return true;
    if(a == null || b == null) return false;
    return String(a) === String(b);
  }

  var db = null;
  function initDb(){
    db = {
      cf_danmaku: clone(DATA.danmaku || []),
      cf_questions: clone(DATA.questions || []),
      cf_answers: clone(DATA.answers || [])
    };
  }
  initDb();

  function nextId(table){
    var rows = db[table] || [];
    return rows.reduce(function(m, r){ return Math.max(m, parseInt(r.id, 10) || 0); }, 0) + 1;
  }

  /* ---- 链式查询构造器（thenable，供 .then(unwrap) 使用） ---- */
  function Query(table){
    this.table = table;
    this._op = "select";
    this._cols = [];
    this._filters = [];
    this._order = null;
    this._limit = null;
    this._payload = null;
  }
  Query.prototype.select = function(cols){ this._cols = parseCols(cols); return this; };
  Query.prototype.insert = function(row){ this._op = "insert"; this._payload = row || {}; return this; };
  Query.prototype.update = function(patch){ this._op = "update"; this._payload = patch || {}; return this; };
  Query.prototype.eq = function(c, v){ this._filters.push(["eq", c, v]); return this; };
  Query.prototype.gt = function(c, v){ this._filters.push(["gt", c, v]); return this; };
  Query.prototype.order = function(c, opt){ this._order = {col:c, ascending: !opt || opt.ascending !== false}; return this; };
  Query.prototype.limit = function(n){ this._limit = parseInt(n, 10) || 0; return this; };
  Query.prototype.then = function(resolve, reject){
    try { resolve(exec(this)); }
    catch(e){ if(reject) reject(e); else throw e; }
  };
  Query.prototype.catch = function(){ return this; };

  function match(row, f){
    var kind = f[0], col = f[1], v = f[2];
    if(kind === "eq") return looseEq(row[col], v);
    if(kind === "gt") return (parseInt(row[col], 10) || 0) > (parseInt(v, 10) || 0);
    return true;
  }
  function applyFilters(rows, q){
    return rows.filter(function(r){ return q._filters.every(function(f){ return match(r, f); }); });
  }
  function denied(){
    return {data: null, error: {message: "permission denied for column answer_index (42501)"}};
  }

  function exec(q){
    if(TABLES.indexOf(q.table) < 0) return {data:[], error:{message:"未知表：" + q.table}};
    var rows = db[q.table];
    var id = identity();
    var isTeacher = !!(id && id.role === "teacher");

    /* 列级权限模拟：学生端读取答案列直接拒绝（线上由 RLS + 列级 REVOKE 承担） */
    if(q._cols.indexOf("answer_index") > -1 && !isTeacher) return denied();

    if(q._op === "insert"){
      var row = clone(q._payload);
      row.id = nextId(q.table);
      row.room = row.room || effectiveRoom();
      row.created_at = row.created_at || new Date().toISOString();
      if(q.table === "cf_questions"){
        if(Array.isArray(row.options)) row.options = JSON.stringify(row.options);
        if(row.published === undefined) row.published = true;
        if(row.answer_index !== undefined){
          /* 教师会话答案键仅缓存于本地 mock，模拟线上「发布回执不回显答案列」 */
          try { window.__DEMO_ANSWER_KEYS__ = window.__DEMO_ANSWER_KEYS__ || {};
                window.__DEMO_ANSWER_KEYS__[row.id] = row.answer_index; } catch(e){}
        }
      }
      if(q.table === "cf_danmaku" && row.visible === undefined) row.visible = true;
      rows.push(row);
      var inserted = project([row], q._cols);
      return {data: inserted.length ? inserted : [], error: null};
    }

    if(q._op === "update"){
      var targets = applyFilters(rows, q);
      targets.forEach(function(r){
        Object.keys(q._payload).forEach(function(k){ r[k] = q._payload[k]; });
      });
      return {data: targets.map(function(r){ return project(r, q._cols); }), error: null};
    }

    var out = applyFilters(rows, q);
    if(q._order){
      var col = q._order.col, asc = q._order.ascending;
      out = out.slice().sort(function(a, b){
        var x = a[col], y = b[col];
        var nx = parseFloat(x), ny = parseFloat(y);
        var c = (!isNaN(nx) && !isNaN(ny)) ? nx - ny : String(x).localeCompare(String(y));
        return asc ? c : -c;
      });
    }
    if(q._limit > 0) out = out.slice(0, q._limit);
    return {data: out.map(function(r){ return project(r, q._cols); }), error: null};
  }

  window.WorkBuddyCloud = {
    createWorkBuddyCloud: function(cfg){
      return {
        config: cfg || {},
        database: { from: function(t){ return new Query(t); } }
      };
    }
  };

  /* 演示控制台用：重置 / 查看内存库 / 统计口径，不改变任何线上数据 */
  window.DEMO_MOCK = {
    reset: function(){ initDb(); return true; },
    snapshot: function(){ return clone(db); },
    counts: function(){
      return {
        cf_danmaku: db.cf_danmaku.length,
        cf_questions: db.cf_questions.length,
        cf_answers: db.cf_answers.length
      };
    },
    room: effectiveRoom,
    isTeacher: function(){ var i = identity(); return !!(i && i.role === "teacher"); }
  };
})();
