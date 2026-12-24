'use strict';

const { ORIGIN, EDITOR_URL } = require('./plan');
const { inspectorCode } = require('./page-scripts');
const { version } = require('../../package.json');

function isNewArticle(raw) {
  try {
    const u = new URL(raw);
    const allowed = new Set(['type','is_from_cms','from','source','fr','app_id']);
    return u.origin === ORIGIN && !u.username && !u.password && u.pathname === '/builder/rc/edit' &&
      !u.hash && u.searchParams.getAll('type').length === 1 && u.searchParams.get('type') === 'news' &&
      [...u.searchParams.keys()].every(key => allowed.has(key));
  } catch { return false; }
}

// This function runs only in an isolated world on a new Baijiahao editor.
// The remote page gets no preload, IPC bridge, filesystem access or credentials.
async function prepare(inspector, { url, title, body, jpeg }) {
  const { visible, find, enabled, dialogs, label, coverModes } = inspector;
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const unique = nodes => nodes.length === 1 && nodes[0];
  const started = Date.now();
  const steps = [];
  const mark = step => steps.push({step,elapsedMs:Date.now()-started});
  globalThis.qiyeDiagnostic = () => ({ page:inspector.snapshot(), actions:steps });
  const check = () => {
    if (location.href !== url || !inspector.accessible()) throw new Error('请在此环境完成百家号登录或平台验证后重试。');
  };
  async function until(test, reason, timeout = 12000) {
    const end = Date.now() + timeout;
    do {
      check();
      const result = test();
      if (result) return result;
      await delay(160);
    } while (Date.now() < end);
    throw new Error(typeof reason === 'function' ? reason() : reason);
  }

  const normalize = s => s.replace(/\u00a0/g, ' ').replace(/\u200b/g, '').replace(/\r\n?/g, '\n').trim();
  const readTitle = field => normalize(field.isContentEditable ? field.innerText : field.value);
  const hasMedia = e => e.querySelector('img,video,audio,iframe,table,object,embed,svg,canvas');
  const getEditor = () => {
    const match = inspector.locate();
    return match.reason === 'ready' && match;
  };
  const publishButton = () => unique(inspector.publishButtons().filter(enabled));
  const notices = () => find('.cheetah-message-notice,.cheetah-notification-notice,[role=alert],.publish-success,.publish-result,.cheetah-result-success');

  const modernCover = () => unique(find('#bjhNewsCover'));
  const mode = () => unique(coverModes().filter(n => jpeg ? label(n) === '单图' : /^无(图|封面)$/.test(label(n))));
  const selected = n => n && (n.querySelector('input:checked,[aria-checked=true],.cheetah-radio-checked') ||
    n.matches('.cheetah-radio-wrapper-checked,[aria-checked=true]'));
  const coverImage = () => find('.coverUploaderView img,.coverUploaderView .container,.coverUploaderView [style],' +
    '#bjhNewsCover img[class*="coverImg"],#bjhNewsCover [class*="coverWrapper"] img').some(
    n => n.tagName === 'IMG' ? n.complete && n.naturalWidth > 0 : getComputedStyle(n).backgroundImage.includes('url('));
  const coverOK = () => (!coverModes().length || selected(mode())) && (!jpeg || coverImage());

  async function uploadCover() {
    if (coverModes().length || (jpeg && !modernCover())) {
      const choice = await until(mode, jpeg ? '未识别单图封面模式，请采集页面。' : '此账号需要封面，请取消此条并补充封面后重新分配。', 3500);
      if (!selected(choice)) choice.click();
      await until(() => selected(mode()), '封面模式未能选中。');
    }
    if (!jpeg) {
      if (modernCover() && !mode()) throw new Error('此页面需要封面，请取消此条并补充封面后重新分配。');
      return;
    }
    mark('open-cover');
    const open = await until(() => {
      if (!modernCover()) return unique(find('.coverUploaderView .container'));
      return unique(find('button,span,div,[role=button]',modernCover()).filter(
        el => !el.childElementCount && label(el) === '选择封面'));
    }, '未能定位唯一的单图封面入口，请检查封面模式。');
    if (coverImage()) throw new Error('检测到已有封面，请先处理平台草稿。');
    open.click();
    const panel = () => unique(find('[role=dialog] [role=tabpanel][id$="-panel-local_main"],.cheetah-modal [role=tabpanel][id$="-panel-local_main"]'));
    const tab = await until(() => panel() || unique(find('.cheetah-tabs-tab').filter(n => /^(本地图片|本地上传|正文\/本地上传)$/.test(label(n)))),
      '未找到本地图片选项。');
    if (!panel()) tab.click();
    const input = await until(() => {
      const root = panel();
      if (!root) return unique([...document.querySelectorAll('.choose-cover-local-upload input[type=file]')]);
      const uploads = find('.cheetah-upload-select',root).filter(el => /本地上传/.test(label(el)));
      return unique([...(unique(uploads) || root).querySelectorAll('input[type=file]')]);
    }, '未找到封面上传框。');
    const modal = input.closest('.cheetah-modal,[role=dialog]');
    if (!modal || !visible(modal)) throw new Error('封面弹窗无法识别。');
    const images = () => panel() ? find('[class*="-imgItem"] img',panel()) : [];
    const prior = new Set(images().map(n => n.src));
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(jpeg), c => c.charCodeAt(0))], 'cover.jpg', { type: 'image/jpeg' }));
    mark('upload-cover');
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await delay(1000);
    if (panel()) {
      const fresh = await until(() => unique(images().filter(n => n.src && !prior.has(n.src) && n.complete && n.naturalWidth)),
        '无法确认新上传的封面，请检查图片。',20000);
      const item = fresh.closest('[class*="-imgItem"]');
      if (!fresh.closest('[class*="-selectedItem"]')) (item.querySelector('[class*="-hotArea"]') || fresh).click();
      await until(() => panel() && find('[class*="-coverItem"] img',panel()).some(n => n.complete && n.naturalWidth),
        '未能确认本次封面裁剪预览。');
    }
    const save = await until(() => !find('.cheetah-spin-spinning',modal).length &&
      unique(find('button.cheetah-btn-primary', modal).filter(n => enabled(n) && /^(确定|确认|完成)$/.test(label(n)))),
      '封面未上传成功，请检查图片或网络。', 20000);
    save.click();
    await until(() => !visible(modal) && coverOK(), '请检查封面尺寸或平台裁剪要求。');
  }
  try {
    mark('locate-editor');
    await until(getEditor, () => inspector.reasons[inspector.locate().reason] + '，请在发布记录查看诊断报告。', 25000);
    await delay(850);
    check();
    const controls = getEditor();
    if (!controls || dialogs().length) throw new Error('编辑器需要处理弹窗，请在此环境检查平台。');
    const { field, editor } = controls;
    mark('check-existing-draft');
    if (readTitle(field) || normalize(editor.innerText) || hasMedia(editor) || hasMedia(field)) {
      mark('existing-draft');
      throw new Error('平台恢复了已有稿件，请先处理该草稿。');
    }
    if (field.maxLength > 0 && title.length > field.maxLength) throw new Error('标题超出平台长度限制。');
    if (!jpeg && modernCover() && !mode()) {
      mark('cover-required');
      throw new Error('此页面需要封面，请取消此条并补充封面后重新分配。');
    }

    mark('fill-title');
    field.focus();
    if (field.isContentEditable) {
      // Lexical consumes the browser editing event and reconciles its own DOM.
      // Replacing innerHTML would bypass its state and lose the title on blur.
      // Wait for the editor to reconcile the caret on selectionchange.
      // Writing in the focus task can be discarded on the next render.
      const selection = document.getSelection();
      selection.collapse(field.querySelector('p') || field, 0);
      await delay(100);
      check();
      if (document.activeElement !== field || getEditor()?.field !== field || readTitle(field) || hasMedia(field) ||
          !selection.isCollapsed || !field.contains(selection.anchorNode)) throw new Error('标题框焦点或内容发生变化，已停止写入。');
      document.execCommand('insertText', false, title);
    } else {
      const prototype = field.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, title);
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: title }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await delay(180);
    check();
    if (readTitle(field) !== normalize(title)) throw new Error('标题未能完整写入，请检查标题限制或采集页面。');
    if (getEditor()?.editor !== editor || normalize(editor.innerText) || hasMedia(editor)) {
      throw new Error('正文编辑区发生变化或存在草稿，已停止写入。');
    }
    mark('fill-body');
    const doc = editor.ownerDocument;
    const fragment = doc.createElement('div');
    for (const line of body.split('\n')) {
      if (fragment.hasChildNodes()) fragment.append(doc.createElement('br'));
      fragment.append(doc.createTextNode(line));
    }
    editor.focus();
    doc.getSelection().selectAllChildren(editor);
    if (!doc.execCommand('insertHTML', false, fragment.innerHTML)) throw new Error('正文未能写入编辑器。');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await delay(450);
    check();
    mark('check-cover');
    await uploadCover();
    function validate() {
      check();
      const live = getEditor();
      if (!live || live.editor !== editor || live.field !== field || readTitle(live.field) !== normalize(title) || hasMedia(editor) ||
          normalize(editor.innerText) !== normalize(body)) throw new Error('编辑器中的标题或正文与核对稿不一致。');
      if (!coverOK()) throw new Error('封面尚未就绪。');
    }
    mark('check-publish');
    await until(() => !dialogs().length && publishButton(), '发布按钮不可用，请检查封面、平台必填项与发文权限。');
    validate();
    // Hold the actual click until the main process has committed "submitting".
    globalThis.submitReviewedArticle = async () => {
      delete globalThis.submitReviewedArticle;
      try {
        validate();
        const button = publishButton();
        if (dialogs().length || !button) throw new Error('平台表单已变化。');
        const before = new Map(notices().map(n => [n, label(n)]));
        let confirmed = false;
        mark('click-publish');
        button.click();
        return await until(() => {
          const ok = notices().find(n => before.get(n) !== label(n) &&
            /^(?:文章|作品)?(?:发布成功|提交成功|已提交审核|提交审核成功)(?:$|[！!，,。])/.test(label(n)));
          if (ok) return { receipt: '百家号页面已确认提交' };
          const popup = unique(dialogs());
          if (popup && !confirmed && /确认发布|确定发布|是否发布|确认立即发布/.test(label(popup)) &&
              !/声明|同意|承诺|授权|原创|付费|定时|协议|风险/.test(label(popup)) &&
              !popup.querySelector('input,textarea,select,[contenteditable=true]')) {
            const yes = unique(find('button', popup).filter(n => enabled(n) && /^(确定|确认|发布|确认发布|立即发布)$/.test(label(n))));
            if (yes) {
              validate();
              confirmed = true;
              mark('confirm-publish');
              yes.click();
            }
          }
        }, '未收到明确的发布回执。', 24000);
      } catch (error) { return { error: error.message }; }
    };
    return { ready: true };
  } catch (error) { return { error: error.message }; }
}

function readReceipt(raw) {
  if (typeof raw !== 'string' || raw.length > 256000) return null;
  try {
    const json = raw.trim().match(/^bjhpublish\s*\(([\s\S]*)\)\s*;?$/)?.[1] || raw;
    const result = JSON.parse(json);
    if (result?.errno !== 0) return null;
    const id = result.ret?.article_id ?? result.data?.article_id;
    return (typeof id === 'string' || Number.isSafeInteger(id)) && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
      ? '百家号稿件 ' + id : '百家号发布接口已接收';
  } catch { return null; }
}

// Passive fallback for editors that redirect immediately on success. Only the
// exact publish POST in this dedicated view can count. Never inspect drafts,
// cookies, request payloads or responses from other tabs.
async function watchReceipt(wc) {
  const dev = wc.debugger;
  let armed = false;
  let resolve;
  const received = new Promise(r => { resolve = r; });
  const requests = new Map();
  function listener(_event, method, data) {
    if (!armed) return;
    const id = data.requestId;
    const target = url => url?.split('?')[0] === ORIGIN + '/pcui/article/publish';
    if (method === 'Network.requestWillBeSent') {
      requests.delete(id);
      if (data.request.method === 'POST' && target(data.request.url)) requests.set(id, false);
    } else if (method === 'Network.responseReceived' && requests.has(id)) {
      requests.set(id, target(data.response.url) && data.response.status === 200);
    } else if (method === 'Network.loadingFinished' && requests.get(id)) {
      requests.delete(id);
      dev.sendCommand('Network.getResponseBody', { requestId: id }).then(({ body, base64Encoded }) => {
        const receipt = readReceipt(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body);
        if (receipt) resolve({ receipt });
      }).catch(() => {});
    }
  }
  try {
    dev.attach();
    dev.on('message', listener);
    await dev.sendCommand('Network.enable');
  } catch { /* The isolated page can still supply a positive receipt. */ }
  return { received, arm() { armed = true; }, close() {
    dev.removeListener('message', listener);
    if (!wc.isDestroyed() && dev.isAttached()) dev.detach();
  } };
}

async function deliverArticle(session, task, { cover, signal, beforeSubmit }) {
  signal.throwIfAborted();
  const { BrowserWindow } = require('electron');
  const worker = new BrowserWindow({
    show: false, skipTaskbar: true, width: 1440, height: 960, focusable: false,
    webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, backgroundThrottling: false, disableDialogs: true }
  });
  const wc = worker.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  const guard = (event, url) => {
    try { if (new URL(url).origin === ORIGIN) return; } catch { /* Invalid navigation. */ }
    event.preventDefault();
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  const started = Date.now();
  let phase = 'navigation';
  const run = code => wc.executeJavaScriptInIsolatedWorld(1002, [{ code }]);
  let timer, observe, abort;
  const interrupt = new Promise((_, reject) => {
    abort = () => reject(new Error('执行已中断。'));
    signal.addEventListener('abort', abort, { once: true });
  });
  function bounded(operation, ms) {
    clearTimeout(timer);
    return Promise.race([operation, interrupt, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('等待百家号响应超时。')), ms);
    })]);
  }
  try {
    await bounded(wc.loadURL(EDITOR_URL).catch(() => {
      throw new Error('无法打开百家号编辑器，请检查登录状态和网络。');
    }), 35000);
    const url = wc.getURL();
    if (!isNewArticle(url)) throw new Error('未进入新建文章页，请在对应环境检查登录或验证状态。');
    phase = 'prepare';
    const data = { url, title: task.title, body: task.body, jpeg: cover?.toString('base64') };
    const ready = await bounded(run('(' + prepare + ')(' + inspectorCode + ',' + JSON.stringify(data) + ')'), 95000);
    if (!ready?.ready) throw new Error(ready?.error || '未能准备文章。');
    observe = await bounded(watchReceipt(wc), 5000);
    if (wc.getURL() !== url || wc.isLoadingMainFrame()) throw new Error('发布页面已改变。');
    beforeSubmit();
    phase = 'submit';
    observe.arm();
    // A cross-document navigation can orphan an isolated-world promise.
    // Give the exact publish response time to arrive after the navigation.
    const navigated = new Promise(resolve => wc.once('did-navigate', () => resolve(null)));
    const click = run('globalThis.submitReviewedArticle()').catch(() => null);
    const result = await bounded(Promise.race([click, observe.received, navigated]), 29000);
    if (result?.receipt) return result.receipt;
    const late = await bounded(Promise.race([observe.received, new Promise(resolve => setTimeout(resolve, 1300))]), 2500);
    if (late?.receipt) return late.receipt;
    throw new Error(result?.error || '发布页已跳转，回执不明。');
  } catch (error) {
    // Collect only the typed snapshot, never an exception payload, raw DOM,
    // request, draft, account identifier, screenshot or URL.
    if (!signal.aborted) {
      let detail = { page:{match:'not-editor'}, actions:[] };
      if (!wc.isDestroyed() && isNewArticle(wc.getURL())) {
        try {
          detail = await bounded(run('globalThis.qiyeDiagnostic?.() || {page:(' + inspectorCode + ').snapshot(),actions:[]}'), 1800);
        } catch { detail = { page:{match:'unavailable'}, actions:[] }; }
      }
      error.diagnostic = { schema:'qiye.editor/1', platform:'baijiahao', source:'worker', version,
        phase, elapsedMs:Date.now()-started, ...detail };
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    try { observe?.close(); } finally { if (!worker.isDestroyed()) worker.destroy(); }
  }
}
module.exports = { deliverArticle, readReceipt, isNewArticle };
