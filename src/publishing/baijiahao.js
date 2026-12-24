'use strict';

const { ORIGIN, EDITOR_URL } = require('./plan');

// This function runs only in an isolated world on a new Baijiahao editor.
// The remote page gets no preload, IPC bridge, filesystem access or credentials.
async function prepare({ url, title, body, jpeg }) {
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible';
  const find = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const unique = matches => matches.length === 1 && matches[0];
  const label = node => node.textContent.replace(/\s/g, '');
  const enabled = node => !node.disabled && node.getAttribute('aria-disabled') !== 'true' &&
    !node.matches('.cheetah-btn-loading,.cheetah-radio-wrapper-disabled');
  const dialogs = () => find('.cheetah-modal,[role=dialog]').filter(node => !node.parentElement.closest('.cheetah-modal,[role=dialog]'));
  const login = '请在此环境完成百家号登录或平台验证后重试。';
  function check() {
    if (location.href !== url || find('iframe[src*="captcha"],.vcode-dialog,.pass-login-pop,.tang-pass-login').length ||
        dialogs().some(d => /登录|验证码|安全验证|身份验证|人机验证/.test(d.textContent))) throw new Error(login);
  }
  async function until(test, reason, timeout = 12000) {
    const end = Date.now() + timeout;
    do {
      check();
      const result = test();
      if (result) return result;
      await delay(150);
    } while (Date.now() < end);
    throw new Error(reason);
  }
  const normalize = s => s.replace(/\u00a0/g, ' ').replace(/\u200b/g, '').replace(/\r\n?/g, '\n').trim();
  const getEditor = () => {
    const field = unique(find('.input-box textarea'));
    const frame = unique(find('.edui-editor iframe'));
    const editor = frame && frame.contentDocument?.querySelector('.news-editor-pc[contenteditable=true],body.view[contenteditable=true]');
    return field && enabled(field) && !field.readOnly && editor?.isContentEditable && { field, editor };
  };
  const hasMedia = e => e.querySelector('img,video,audio,iframe,table,object,embed,svg,canvas');
  const coverImage = () => find('.coverUploaderView img,.coverUploaderView .container,.coverUploaderView [style]').some(
    n => n.tagName === 'IMG' ? n.complete && n.naturalWidth > 0 : getComputedStyle(n).backgroundImage.includes('url('));
  const coverModes = () => find('label.cheetah-radio-wrapper').filter(n => /^(单图|三图|无图|无封面)$/.test(label(n)));
  const mode = () => unique(coverModes().filter(n => jpeg ? label(n) === '单图' : /^无(图|封面)$/.test(label(n))));
  const selected = n => n && (n.querySelector('input:checked,[aria-checked=true],.cheetah-radio-checked') ||
    n.matches('.cheetah-radio-wrapper-checked,[aria-checked=true]'));
  const coverOK = () => jpeg ? selected(mode()) && coverImage() : !coverModes().length || selected(mode());
  const publishButton = () => unique(find('.editor-component-operator button')
    .filter(n => enabled(n) && /^(立即)?发布$/.test(label(n))));
  const notices = () => find('.cheetah-message-notice,.cheetah-notification-notice,[role=alert],.publish-success,.publish-result,.cheetah-result-success');
  try {
    await until(getEditor, '未找到百家号文章编辑器，请检查登录状态或页面版本。', 25000);
    // Give draft restoration time to settle. Do not clear any existing draft.
    await delay(850);
    check();
    const controls = getEditor();
    if (!controls || dialogs().length) throw new Error('编辑器需要处理弹窗，请在此环境检查平台。');
    const { field, editor } = controls;
    if (field.value.trim() || normalize(editor.innerText) || hasMedia(editor)) throw new Error('平台恢复了已有稿件，请先处理该草稿。');
    if (field.maxLength > 0 && title.length > field.maxLength) throw new Error('标题超出平台长度限制。');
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
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, title);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: title }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await delay(450);
    check();
    if (jpeg || coverModes().length) {
      const choice = await until(mode, jpeg ? '平台未提供单图模式。' : '此账号需要封面，请为稿件添加封面后重新分配。', 2500);
      if (!selected(choice)) choice.click();
      await until(() => selected(mode()), '封面模式未能选中。');
    }
    if (jpeg) {
      const open = await until(() => unique(find('.coverUploaderView .container')), '未找到单图封面入口。');
      if (coverImage()) throw new Error('检测到已有封面，请先处理平台草稿。');
      open.click();
      const tab = await until(() => unique(find('.cheetah-tabs-tab').filter(n => label(n) === '本地图片')), '未找到本地图片选项。');
      tab.click();
      const input = await until(() => unique([...document.querySelectorAll('.choose-cover-local-upload input[type=file]')]),
        '未找到封面上传框。');
      const modal = input.closest('.cheetah-modal,[role=dialog]');
      if (!modal || !visible(modal)) throw new Error('封面弹窗无法识别。');
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(jpeg), c => c.charCodeAt(0))], 'cover.jpg', { type: 'image/jpeg' }));
      input.files = data.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await delay(1000);
      const save = await until(() => unique(find('.cheetah-modal-footer button.cheetah-btn-primary', modal)
        .filter(n => enabled(n) && /^(确定|确认|完成)$/.test(label(n)))), '封面未上传成功，请检查图片或网络。', 20000);
      save.click();
      await until(() => !visible(modal) && coverOK(), '请检查封面尺寸或平台裁剪要求。');
    }
    function validate() {
      check();
      const live = getEditor();
      if (!live || live.editor !== editor || live.field.value !== title || hasMedia(editor) ||
          normalize(editor.innerText) !== normalize(body)) throw new Error('编辑器中的标题或正文与核对稿不一致。');
      if (!coverOK()) throw new Error('封面尚未就绪。');
    }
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
    if (wc.getURL() !== EDITOR_URL) throw new Error('请在对应环境重新登录百家号并完成验证。');
    const data = { url: EDITOR_URL, title: task.title, body: task.body, jpeg: cover?.toString('base64') };
    const ready = await bounded(run('(' + prepare + ')(' + JSON.stringify(data) + ')'), 75000);
    if (!ready?.ready) throw new Error(ready?.error || '未能准备文章。');
    observe = await bounded(watchReceipt(wc), 5000);
    if (wc.getURL() !== EDITOR_URL || wc.isLoadingMainFrame()) throw new Error('发布页面已改变。');
    beforeSubmit();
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
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    try { observe?.close(); } finally { if (!worker.isDestroyed()) worker.destroy(); }
  }
}
module.exports = { deliverArticle, readReceipt };
