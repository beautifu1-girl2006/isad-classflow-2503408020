/* ===========================================================
   ClassFlow D5 验证公共夹具（Node 原生，无第三方依赖）
   作用：在 vm 沙箱中加载仓库根的两份真实 JS，注入本地 mock 的
   window / document / localStorage / fetch / 云端 SDK，供
   verify.js 与 generate-sample.js 复用；不访问任何线上服务。
   =========================================================== */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

/** 内存版 Web Storage。 */
function makeStorage(){
  const data = Object.create(null);
  return {
    getItem(k){ return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem(k, v){ data[k] = String(v); },
    removeItem(k){ delete data[k]; },
    clear(){ Object.keys(data).forEach(function(k){ delete data[k]; }); },
    _data: data
  };
}

/** 最小 DOM 元素：支持两份 JS 用到的属性与方法，不做真实渲染。 */
function makeEl(tag){
  const el = {
    tagName: tag || "div", id: "", hidden: true, innerHTML: "", textContent: "",
    className: "", value: "", checked: false, style: {}, parentNode: null,
    _children: Object.create(null), _listeners: Object.create(null),
    classList: {
      toggle(){}, add(){}, remove(){}, contains(){ return false; }
    },
    setAttribute(){}, getAttribute(){ return null; }, removeAttribute(){},
    appendChild(c){ c.parentNode = this; return c; },
    removeChild(c){ return c; },
    addEventListener(type, fn){ (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener(){},
    querySelector(sel){
      if(!this._children[sel]){
        const c = makeEl(sel);
        c.parentNode = this;
        this._children[sel] = c;
      }
      return this._children[sel];
    },
    querySelectorAll(){ return []; },
    closest(){ return null; },
    matches(){ return false; },
    cloneNode(){ const c = makeEl(tag); c.parentNode = this.parentNode; return c; },
    scrollIntoView(){}, focus(){}, remove(){}, click(){},
    insertBefore(c){ return c; },
    replaceChild(c, old){
      /* openModal() 用 cloneNode + replaceChild 替换模态体；mock 需同步更新 querySelector 缓存。 */
      Object.keys(this._children).forEach(function(k){
        if(this._children[k] === old){ c.parentNode = this; this._children[k] = c; }
      }, this);
      return c;
    }
  };
  return el;
}

/** 云端 SDK 的本地 mock：handler(q) 返回 {data:[...]} 或 {error:{message}}。 */
function makeCloudSdk(handler){
  return {
    createWorkBuddyCloud(){
      return {
        database: {
          from(table){
            const q = {
              _table: table, _op: "select", _select: "", _payload: null,
              _filters: Object.create(null), _gt: null, _order: null, _limit: null,
              /* 返回 q 本身：既可继续链式 .eq()/.gt()/.limit()，又是 thenable，
                 使 ensureClient().then(...) 的返回值被 Promise 解析后再交给 unwrap()。 */
              select(cols){ q._select = cols; return q; },
              then(onFulfilled, onRejected){
                return Promise.resolve().then(function(){ return handler(q); }).then(onFulfilled, onRejected);
              },
              insert(payload){ q._op = "insert"; q._payload = payload; return q; },
              update(payload){ q._op = "update"; q._payload = payload; return q; },
              eq(k, v){ q._filters[k] = v; return q; },
              gt(k, v){ q._gt = {k:k, v:v}; return q; },
              order(k, o){ q._order = {k:k, o:o}; return q; },
              limit(n){ q._limit = n; return q; }
            };
            return q;
          }
        }
      };
    }
  };
}

/** 建立一个隔离沙箱并加载两份真实 JS。opts 可注入 fetch / cloudSdk / storage 初值。 */
function createHarness(opts){
  const options = opts || {};
  const els = Object.create(null);
  const handlers = Object.create(null);
  const document = {
    hidden: false,
    body: makeEl("body"),
    head: makeEl("head"),
    documentElement: makeEl("html"),
    getElementById(id){
      if(!els[id]){ els[id] = makeEl("div"); els[id].id = id; }
      return els[id];
    },
    createElement(tag){ const e = makeEl(tag); document._created.push(e); return e; },
    querySelector(){ return null; },
    querySelectorAll(){ return []; },
    addEventListener(type, fn){ (handlers[type] = handlers[type] || []).push(fn); },
    _handlers: handlers,
    _created: []
  };
  const localStorage = makeStorage();
  const sessionStorage = makeStorage();
  if(options.storage){
    Object.keys(options.storage).forEach(function(k){ localStorage.setItem(k, options.storage[k]); });
  }
  if(options.sessionStorage){
    Object.keys(options.sessionStorage).forEach(function(k){ sessionStorage.setItem(k, options.sessionStorage[k]); });
  }
  const fetchLog = [];
  const defaultFetch = function(){
    return Promise.resolve({status:200, ok:true, json(){ return Promise.resolve({}); }});
  };
  const sandbox = {
    console: {log(){}, warn(){}, error(){}},
    document: document,
    localStorage: localStorage,
    sessionStorage: sessionStorage,
    location: {pathname:"/index.html"},
    performance: {now(){ return Number(process.hrtime.bigint()) / 1e6; }},
    setTimeout(){ return 0; },
    clearTimeout(){},
    setInterval(){ return 0; },
    clearInterval(){},
    TextEncoder: TextEncoder,
    TextDecoder: TextDecoder,
    btoa(s){ return Buffer.from(s, "binary").toString("base64"); },
    atob(s){ return Buffer.from(s, "base64").toString("binary"); },
    Blob: function(parts, o){ this.parts = parts; this.type = (o && o.type) || ""; },
    URL: {createObjectURL(){ return "blob:mock"; }, revokeObjectURL(){}},
    confirm(){ return true; },
    fetch: function(url, init){
      fetchLog.push({url:String(url), method:(init && init.method) || "GET", init:init});
      return (options.fetch || defaultFetch)(url, init, fetchLog);
    },
    WorkBuddyCloud: options.cloudSdk || null,
    indexedDB: undefined
  };
  const ctx = vm.createContext(sandbox);
  ctx.window = ctx;
  ["classflow-cloud.js", "classflow.js"].forEach(function(f){
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, {filename:f});
  });
  return {
    ctx: ctx,
    window: ctx.window,
    document: document,
    els: els,
    handlers: handlers,
    localStorage: localStorage,
    sessionStorage: sessionStorage,
    fetchLog: fetchLog,
    CF: ctx.window.ClassFlow,
    Cloud: ctx.window.ClassFlowCloud
  };
}

/** 列出仓库内需要检索凭据的文本文件（排除 .git 与二进制）。 */
function repoTextFiles(){
  const out = [];
  function walk(dir){
    fs.readdirSync(dir, {withFileTypes:true}).forEach(function(e){
      const p = path.join(dir, e.name);
      if(e.isDirectory()){
        if(e.name === ".git" || e.name === "node_modules") return;
        walk(p);
      }else if(e.isFile() && /\.(js|json|csv|md|txt|html|css|yml|yaml)$/i.test(e.name)){
        out.push(p);
      }
    });
  }
  walk(ROOT);
  return out;
}

module.exports = {
  ROOT: ROOT,
  makeStorage: makeStorage,
  makeEl: makeEl,
  makeCloudSdk: makeCloudSdk,
  createHarness: createHarness,
  repoTextFiles: repoTextFiles
};
