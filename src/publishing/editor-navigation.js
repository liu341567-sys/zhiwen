'use strict';

const { ORIGIN } = require('./plan');
const { inspectorCode:defaultInspector } = require('./page-scripts');

function isNewArticle(raw) {
  try {
    const u = new URL(raw);
    const allowed = new Set(['type','is_from_cms','from','source','fr','app_id']);
    return u.origin === ORIGIN && !u.username && !u.password && u.pathname === '/builder/rc/edit' &&
      !u.hash && u.searchParams.getAll('type').length === 1 && u.searchParams.get('type') === 'news' &&
      [...u.searchParams.keys()].every(key => allowed.has(key));
  } catch { return false; }
}

// Read-only probe in the same isolated world as prepare(). The DOM references
// never cross IPC. A refresh, replaced control or changed URL resets stability.
function probe(inspector, url) {
  if (location.href !== url || document.readyState !== 'complete') return null;
  if (!inspector.accessible()) return { reason:'login' };
  const { reason, field, editor } = inspector.locate();
  const previous = globalThis.qiyeCandidate;
  if (reason !== 'ready') {
    delete globalThis.qiyeCandidate;
    return { reason, message:inspector.reasons[reason] };
  }
  if (previous?.url !== url || previous.field !== field || previous.editor !== editor) {
    globalThis.qiyeCandidate = { url, field, editor, since:performance.now() };
    return { reason:'settling' };
  }
  return { reason:performance.now() - previous.since >= 850 ? 'ready' : 'settling' };
}

// A renderer-initiated reload can reject loadURL with ERR_ABORTED even while
// the replacement document is loading. Only a successful main-frame commit,
// finish and stable editor in that very document can release the writer.
function waitForEditor(wc, entry, run, signal, navigation, { isNewArticle:allowed=isNewArticle,
  inspectorCode=defaultInspector, name='百家号' }={}) {
  const started = Date.now();
  Object.assign(navigation, { outcome:'loading', redirects:0, reloads:0, httpStatus:null,
    lastNetError:null, loadMs:null, editorReadyMs:null });
  return new Promise((resolve, reject) => {
    let done = false, sequence = 0, committed = false, finished = false;
    let deadline, poll, lastMissing, lastURL;
    const listeners = [];
    const listen = (name, fn) => {
      wc.on(name, fn);
      listeners.push([name, fn]);
    };
    function end(outcome, error, url) {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      clearTimeout(poll);
      for (const [name, fn] of listeners) wc.off(name, fn);
      signal.removeEventListener('abort', cancel);
      navigation.outcome = outcome;
      if (error) reject(new Error(error));
      else resolve(url);
    }
    const cancel = () => end('cancelled','执行已中断。');
    const blocked = () => end('not-editor','未进入新建文章页，请在对应环境检查登录或验证状态。');
    function timeout() {
      if (finished && lastMissing) return end('missing-fields',lastMissing + '，请在发布记录查看诊断报告。');
      end('timeout','等待'+name+'新建文章页加载超时。');
    }
    function failure(code) {
      if (done) return;
      if (Number.isInteger(code) && code < 0) navigation.lastNetError = code;
      // Never treat an abort as success. A replacement must independently
      // pass all checks within the same deadline.
      if (code === -3) return;
      end('network','无法打开'+name+'编辑器，请检查登录状态和网络。');
    }
    function changed() {
      clearTimeout(poll);
      lastMissing = null;
      if (++sequence > 8) end('loop','新建文章页反复刷新或跳转，请检查账号登录和验证状态。');
    }
    async function inspect(ticket, installed = false) {
      if (done || ticket !== sequence || !finished) return;
      const url = wc.getURL();
      if (!allowed(url)) return blocked();
      if (!wc.isLoadingMainFrame()) {
        let state;
        try {
          // Send the inspector only once per document, not on every poll.
          const code = installed ? 'globalThis.qiyeProbe?.()' :
            '(() => {const inspect = ' + inspectorCode + '; globalThis.qiyeProbe = () => (' +
              probe + ')(inspect,' + JSON.stringify(url) + '); return globalThis.qiyeProbe();})()';
          state = await run(code);
          installed = true;
        } catch {
          if (!done && ticket === sequence) end('unavailable','无法读取'+name+'新建文章页。');
          return;
        }
        if (done || ticket !== sequence) return;
        if (wc.getURL() === url && !wc.isLoadingMainFrame()) {
          if (state?.reason === 'login') return end('login','请在此环境完成'+name+'登录或平台验证后重试。');
          if (state?.reason === 'ready') {
            navigation.editorReadyMs = Date.now() - started;
            return end('ready',null,url);
          }
          lastMissing = state?.message;
        }
      }
      poll = setTimeout(() => inspect(ticket,installed), 160);
    }
    function protect(event) {
      if (event.isMainFrame && !allowed(event.url)) {
        event.preventDefault();
        blocked();
      }
    }
    listen('will-navigate', protect);
    listen('will-redirect', event => {
      if (!event.isMainFrame) return;
      navigation.redirects++;
      protect(event);
    });
    listen('did-start-navigation', event => {
      if (!event.isMainFrame || event.isSameDocument) return;
      if (lastURL === event.url) navigation.reloads++;
      else if (lastURL) navigation.redirects++;
      lastURL = event.url;
      if (!allowed(event.url)) return blocked();
      committed = finished = false;
      navigation.httpStatus = null;
      changed();
    });
    listen('did-navigate', (_event,url,status) => {
      if (!allowed(url)) return blocked();
      lastURL = url;
      navigation.httpStatus = status;
      if (status < 200 || status >= 300) return end('http',name+'新建文章页返回异常状态，请检查账号和网络。');
      committed = true;
    });
    listen('did-navigate-in-page', (_event,url,main) => {
      if (!main || url === lastURL) return;
      navigation.redirects++;
      if (!allowed(url)) return blocked();
      lastURL = url;
      changed();
      if (finished) inspect(sequence);
    });
    listen('did-fail-load', (_event,code,_text,_url,main) => { if (main) failure(code); });
    listen('did-finish-load', () => {
      if (!committed || finished) return;
      finished = true;
      // Keep the original budgets. Subsequent refreshes cannot reset them.
      if (navigation.loadMs === null) {
        clearTimeout(deadline);
        deadline = setTimeout(timeout, 25000);
      }
      navigation.loadMs = Date.now() - started;
      inspect(sequence);
    });
    listen('render-process-gone', () => end('unavailable',name+'编辑页已意外关闭。'));
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once:true });
    deadline = setTimeout(timeout, 35000);
    wc.loadURL(entry,{ extraHeaders:'Cache-Control: no-cache\r\n' })
      .catch(error => failure(error.code === 'ERR_ABORTED' ? -3 : error.errno));
  });
}

function retryable(navigation) {
  // Timeouts and transient connection failures only. Never retry a login,
  // access denial, unsafe URL, redirect loop or unsupported editor layout.
  return navigation.outcome === 'timeout' ||
    (navigation.outcome === 'http' && [502,503,504].includes(navigation.httpStatus)) ||
    (navigation.outcome === 'network' && [-7,-21,-100,-101,-118,-324].includes(navigation.lastNetError));
}

module.exports = { isNewArticle, waitForEditor, retryable };
