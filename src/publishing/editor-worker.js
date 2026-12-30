'use strict';

const { editors } = require('./plan');
const { platforms } = require('./preflight');
const { inEmptyEditor } = require('./editor-session');
const { waitForEditor, retryable } = require('./editor-navigation');
const { inspectorFor } = require('./page-scripts');
const { startWithCover, chooseCover } = require('./native-cover');
const { prepare } = require('./article-form');
const { watchReceipt } = require('./publish-receipt');
const timing = require('./schedule');
const { version } = require('../../package.json');

const reopen = Symbol('reopen before writing');
function createWorker(adapter) {
  const { platform } = adapter;
  const config = { ...adapter, ...editors[platform], ...platforms[platform], inspectorCode:inspectorFor(platform) };
  return (session,task,options) => deliverArticle(config,session,task,options);
}

async function deliverArticle(config, session, task, options) {
  if (task.platform && task.platform !== config.platform) throw new Error('任务平台与发布窗口不匹配。');
  if (!config.scheduling && task.scheduledAt != null) throw new Error('不支持此平台的定时任务。');
  const open = previous => {
    if (task.scheduledAt != null) timing.validate(task.scheduledAt,Date.now(),config.platform);
    return inEmptyEditor(session,task.profileId,options.signal,
      clean=>attemptEditor(config,clean,task,options,previous),config.platform);
  };
  const first = await open();
  // Occupied editors and load failures share ONE extra clean window.
  if (first?.[reopen]) return open(first[reopen]);
  return first;
}

async function attemptEditor(config, session, task, { cover, signal, beforeSubmit }, previous) {
  const {platform, name, origin, isNewArticle, inspectorCode, controls, openSchedule, resultShowsSchedule} = config;
  signal.throwIfAborted();
  const { BrowserWindow } = require('electron');
  const worker = new BrowserWindow({
    show: false, skipTaskbar: true, width: 1440, height: 960, focusable: false,
    webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, backgroundThrottling: false, disableDialogs: true }
  });
  const wc = worker.webContents;
  const cleanup=[];
  const started = Date.now();
  const navigation = {};
  let phase = 'navigation';
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  const guard = (event, url) => {
    // did-start-navigation may have already terminated the read-only wait.
    // Keep enforcing the boundary until the worker is destroyed.
    if (event.isMainFrame && phase !== 'submit' && (phase === 'prepare' || !isNewArticle(url))) {
      event.preventDefault();
      return;
    }
    try { if (new URL(url).origin === origin) return; } catch { /* Invalid navigation. */ }
    event.preventDefault();
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  const run = code => wc.executeJavaScriptInIsolatedWorld(1002, [{ code }]);
  let timer, observe, abort, prepared;
  let redirected=false;
  const interrupt = new Promise((_, reject) => {
    abort = () => reject(new Error('执行已中断。'));
    signal.addEventListener('abort', abort, { once: true });
  });
  function bounded(operation, ms) {
    clearTimeout(timer);
    return Promise.race([operation, interrupt, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('等待'+name+'响应超时。')), ms);
    })]);
  }
  try {
    const entry = previous?.reason === 'existing-draft' && config.alternate ? config.alternate : config.url;
    const url = await Promise.race([waitForEditor(wc, entry, run, signal, navigation, config), interrupt]);
    phase = 'prepare';
    signal.throwIfAborted();
    if (task.scheduledAt != null) timing.validate(task.scheduledAt,Date.now(),config.platform);
    if (wc.getURL() !== url || wc.isLoadingMainFrame()) throw new Error('新建文章页已变化，已停止写入。');
    // Once the writer takes over, a navigation must never replay it, even
    // if the replacement page has the identical URL.
    const replaced = new Promise((_, reject) => {
      wc.on('did-start-navigation', event => {
        if (phase === 'prepare' && event.isMainFrame && !event.isSameDocument) {
          navigation.interruptedWhilePreparing = true;
          reject(new Error('准备稿件时编辑页发生跳转，已停止提交。'));
        }
      });
    });
    const target = task.scheduledAt == null ? null : timing.format(task.scheduledAt);
    const native=platform==='toutiao' && !!cover;
    const data = { url, title: task.title, body: task.body, headings:task.headings, jpeg: native || cover?.toString('base64'),
      target, name, declaration:config.declaration, ai:task[platform+'AI'] };
    const args = [inspectorCode, JSON.stringify(data), controls, openSchedule || 'null', config.createBody || 'null'];
    const writing = (async()=>{
      if (!native) return run('(' + prepare + ')(' + args.join(',') + ')');
      const initial=await run('('+startWithCover+')('+[prepare,...args].join(',')+')');
      if (!initial?.needsCoverFile) return initial;
      const mode=await chooseCover(wc,url,cover,signal,cleanup);
      signal.throwIfAborted();
      return run('globalThis.qiyeFinishCover('+JSON.stringify(mode)+')');
    })();
    const ready = await bounded(Promise.race([writing,replaced]), target ? 135000 : 95000);
    if (ready?.occupied && !previous && wc.getURL() === url && !wc.isLoadingMainFrame()) {
      return { [reopen]:{ reason:'existing-draft', navigation } };
    }
    if (ready?.occupied && previous?.reason === 'existing-draft') throw new Error('两个独立窗口仍检测到内容。' + ready.error);
    if (!ready?.ready) throw new Error(ready?.error || '未能准备文章。');
    // Keep the typed steps in the main process. The isolated world and its
    // diagnostics disappear on a cross-document success redirect.
    prepared=ready.trace;
    observe = await bounded(Promise.race([watchReceipt(wc,task.scheduledAt,config.receipt),replaced]), 5000);
    if (wc.getURL() !== url || wc.isLoadingMainFrame()) throw new Error('发布页面已改变。');
    beforeSubmit();
    phase = 'submit';
    observe.arm();
    const navigated = new Promise(resolve => {
      const changed = () => { redirected=true; resolve(null); };
      wc.once('did-navigate',changed);
      wc.on('did-navigate-in-page',(_event,location,main)=>{if (main && !isNewArticle(location)) changed();});
    });
    const click = run('globalThis.submitReviewedArticle()').catch(() => null);
    const result = await bounded(Promise.race([click,observe.received,navigated]),29000);
    const receipt = message => target ? {scheduledAt:task.scheduledAt,message} : message;
    if (result?.receipt && !target) return receipt(result.receipt);
    // A navigation can win the race against a late network response. Keep the
    // same worker alive briefly, without posting again or opening another tab.
    async function settle() {
      const end=Date.now()+(target && !result?.receipt ? 6000 : 1300);
      while (Date.now()<end) {
        const event=await Promise.race([observe.received,new Promise(resolve=>setTimeout(resolve,300))]);
        if (event) return event;
        if (target && resultShowsSchedule && redirected && observe.summary.api==='no-time' && !wc.isDestroyed() &&
            wc.getURL().startsWith(origin+'/builder/')) {
          const matches=await run('('+resultShowsSchedule+')('+JSON.stringify(task.title)+','+JSON.stringify(target)+')').catch(()=>false);
          if (matches) return {receipt:'百家号作品列表已核对定时'};
        }
      }
    }
    const late=await bounded(settle(),7500);
    if (late?.conflict || result?.conflict) throw new Error('平台返回的状态或定时时间与本次计划不符。');
    if (late?.receipt) return receipt(late.receipt);
    if (result?.receipt) return receipt(result.receipt);
    throw new Error(result?.error || '发布页已跳转，回执不明。');
  } catch (error) {
    // Collect only the typed snapshot, never an exception payload, raw DOM,
    // request, draft, account identifier, screenshot or URL.
    if (!signal.aborted) {
      if (phase === 'navigation' && !previous && retryable(navigation)) {
        return { [reopen]:{ reason:'load', navigation } };
      }
      const locating = ['login','missing-fields'].includes(navigation.outcome);
      if (locating) phase = 'prepare';
      let detail = { page:{match:phase === 'navigation' && navigation.outcome !== 'not-editor' ? 'load-failed' : 'not-editor'}, actions:[] };
      if (phase !== 'navigation' && !wc.isDestroyed() && isNewArticle(wc.getURL())) {
        try {
          detail = await bounded(run('globalThis.qiyeDiagnostic?.() || {page:(' + inspectorCode + ').snapshot(),actions:[]}'), 1800);
        } catch { detail = { page:{match:'unavailable'}, actions:[] }; }
      }
      if (phase==='submit') {
        if (!detail.actions?.length && prepared) Object.assign(detail,prepared);
        detail.submission={timed:task.scheduledAt!=null,redirected,...observe?.summary};
      }
      if (locating) detail.actions = [{step:'locate-editor',elapsedMs:0}];
      error.diagnostic = { schema:'qiye.editor/1', platform, source:'worker', version,
        phase, isolatedEditor:true, editorAttempt:previous ? 2 : 1, navigation,
        ...(previous && {reopenReason:previous.reason, previousNavigation:previous.navigation}),
        elapsedMs:Date.now()-started, ...detail };
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    try { observe?.close(); } finally {
      if (!worker.isDestroyed()) worker.destroy();
      for (const remove of cleanup) {
        try { remove(); } catch { /* A file lock cannot change a posting result. */ }
      }
    }
  }
}
module.exports = { createWorker };
