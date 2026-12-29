'use strict';

const { ORIGIN, EDITOR_URL } = require('./plan');
const { inEmptyEditor } = require('./editor-session');
const { isNewArticle, waitForEditor, retryable } = require('./editor-navigation');
const { inspectorCode } = require('./page-scripts');
const { openSchedule } = require('./schedule-dialog');
const { readReceipt, watchReceipt } = require('./publish-receipt');
const timing = require('./schedule');
const { version } = require('../../package.json');

// This function runs only in an isolated world on a new Baijiahao editor.
// The remote page gets no preload, IPC bridge, filesystem access or credentials.
async function prepare(inspector, { url, title, body, headings = [], jpeg, target, baijiahaoAI }, openSchedule) {
  const { visible, find, enabled, dialogs, label, coverModes, coverConfirmation, fieldState, emptyField } = inspector;
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const unique = nodes => nodes.length === 1 ? nodes[0] : null;
  const started = Date.now();
  const steps = [];
  const mark = (step, details) => steps.push({step,elapsedMs:Date.now()-started,...details});
  let draft, startedWriting = false;
  const trace = () => ({actions:steps,draft,suppliedCover:!!jpeg});
  globalThis.qiyeDiagnostic = () => ({page:inspector.snapshot(),...trace()});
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
  // An empty uploader can contain a decorative icon or a drop-zone
  // background. Only ignore explicit placeholders, never a draft thumbnail.
  const coverNodes = () => find('.coverUploaderView img,.coverUploaderView .container,.coverUploaderView [style],' +
    '#bjhNewsCover img[class*="coverImg"],#bjhNewsCover [class*="coverWrapper"] img')
    .filter(n=>!n.closest('[data-placeholder="true"],[class*="uploadIcon"],[class*="placeholderIcon"]'))
    .filter(n=>n.tagName==='IMG' ? n.currentSrc || n.getAttribute('src') : getComputedStyle(n).backgroundImage.includes('url('));
  const coverSource = () => coverNodes().map(n => n.tagName === 'IMG' ? (n.currentSrc || n.getAttribute('src')) :
      getComputedStyle(n).backgroundImage.match(/url\(.+?\)/)?.[0]).filter(Boolean);
  const coverImage = () => coverNodes().length>0;
  const loadedCover = () => coverNodes().some(n=>n.tagName!=='IMG' || n.complete && n.naturalWidth>0);
  let verifiedCover;
  const coverOK = () => (!coverModes().length || selected(mode())) &&
    (jpeg ? loadedCover() && (!verifiedCover || verifiedCover === JSON.stringify(coverSource())) :
      !coverImage());

  let declarationSeen = false;
  function declaration() {
    const found = inspector.aiDeclarations();
    if (found.length>1) throw new Error('找到多个「采用 AI 生成内容」选项，无法确认 AI 声明。');
    if (found.length) declarationSeen = true;
    return found[0];
  }
  async function setDeclaration() {
    if (baijiahaoAI == null) return; // Plans confirmed before this option existed.
    mark('set-ai-declaration');
    const control = await until(()=>{
      if (dialogs().length) return false;
      const field = declaration();
      // An account without this option can still publish without a declaration.
      if (!field && !baijiahaoAI && !declarationSeen) return {absent:true};
      if (!field || field.checked==null) return false;
      if (field.checked !== baijiahaoAI && field.disabled) throw new Error('百家号 AI 声明不可修改，请检查创作声明设置。');
      return field;
    },'未找到可读取的「采用 AI 生成内容」选项，请检查百家号创作声明。',5000);
    if (control.absent) return;
    if (control.checked !== baijiahaoAI) control.el.click();
    // A controlled checkbox may be replaced or reverted after its click.
    // Only read the new state from here on. Never toggle a second time.
    mark('verify-ai-declaration');
    let since = 0;
    await until(()=>{
      if (dialogs().length || declaration()?.checked !== baijiahaoAI) {
        since = 0;
        return false;
      }
      since ||= Date.now();
      return Date.now()-since >= 300;
    },'百家号 AI 声明未生效或需要额外确认，已停止发布。',3500);
  }
  function validateDeclaration() {
    if (baijiahaoAI == null) return;
    const field = declaration();
    if (!field && !baijiahaoAI && !declarationSeen) return;
    if (field?.checked !== baijiahaoAI) {
      mark('verify-ai-declaration');
      throw new Error('提交前 AI 声明与计划不符，已停止发布。');
    }
  }

  const levels = new Map(headings.map(h => [h.line,h.level]));
  const lines = body.split('\n');
  const clean = text => text.replace(/\u00a0/g,' ').replace(/[\u200b\ufeff]/g,'').trim();
  function bodyState(editor) {
    const state = fieldState(editor,body);
    if (!levels.size || state === 'media' || emptyField(state)) return state;
    // innerText introduces extra line breaks around block elements in
    // Chromium. Compare every block and its actual tag instead.
    const blocks = [...editor.childNodes].filter(n => n.nodeType !== 3 || clean(n.textContent));
    const padding = n => n?.matches?.('p,div,br') && !clean(n.textContent);
    let start = 0, end = blocks.length;
    while (start < end && padding(blocks[start])) start++;
    while (end > start && padding(blocks[end-1])) end--;
    if (end - start !== lines.length) return 'text';
    for (let i = 0; i < lines.length; i++) {
      const block = blocks[i+start], level = levels.get(i);
      if (!block.matches?.(level ? 'h' + level : 'p,div') ||
          block.querySelector('h1,h2,h3,h4,h5,h6,p,div,script,style,template') ||
          clean(block.textContent) !== clean(lines[i])) return 'text';
    }
    return 'matches';
  }

  // A page can restore an old article asynchronously, including when an
  // editor first receives focus. Observe without clearing or saving it.
  function inspectDraft(field,editor) {
    const nodes=coverNodes();
    return { title:fieldState(field,title), body:bodyState(editor), cover:nodes.length>0,
      ...(nodes.length && {coverIndicators:nodes.slice(0,6).map(n=>n.tagName==='IMG'?
        (n.complete && n.naturalWidth?'image':'pending-image'):'background')}) };
  }
  function checkFields(field,editor) {
    check();
    const current = getEditor();
    if (current?.field !== field || current.editor !== editor || dialogs().length) {
      throw new Error('编辑区已变化或出现弹窗，请查看账号后重试。');
    }
    return inspectDraft(field,editor);
  }
  function protectDraft(state) {
    draft = state;
    mark('existing-draft');
    const found = [];
    if (!emptyField(state.title)) found.push(state.title === 'media' ? '标题内的媒体' : '标题');
    if (!emptyField(state.body)) found.push(state.body === 'media' ? '正文内的媒体或链接' : '正文');
    if (state.cover) found.push('封面');
    throw new Error('检测到已有稿件（' + found.join('、') + '），已停止写入。请在百家号将原稿存入草稿箱并退出编辑后重试。');
  }
  async function writeTitle(field, editor) {
    mark('fill-title');
    field.focus();
    if (field.isContentEditable) {
      // Allow Lexical to reconcile the caret before sending the editing event.
      const selection = document.getSelection();
      selection.collapse(field.querySelector('p') || field, 0);
      await delay(100);
      if (document.activeElement !== field || !selection.isCollapsed || !field.contains(selection.anchorNode)) {
        throw new Error('标题框焦点发生变化，已停止写入。');
      }
    }
    const live = checkFields(field,editor);
    if (!emptyField(live.title) || !emptyField(live.body) || live.cover) protectDraft(live);
    startedWriting = true;
    if (field.isContentEditable) {
      document.execCommand('insertText', false, title);
    } else {
      const prototype = field.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, title);
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: title }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await delay(180);
  }
  async function writeBody(field,editor) {
    const checkBlank = () => {
      const live = checkFields(field,editor);
      if (!emptyField(live.body) || live.cover) protectDraft(live);
      if (live.title !== 'matches') throw new Error('标题未能完整写入，请检查标题限制或采集页面。');
    };
    checkBlank();
    mark('fill-body');
    const doc = editor.ownerDocument;
    const fragment = doc.createElement('div');
    for (const [i,line] of lines.entries()) {
      if (levels.size) {
        const block = doc.createElement(levels.has(i) ? 'h' + levels.get(i) : 'p');
        block.append(line ? doc.createTextNode(line) : doc.createElement('br'));
        fragment.append(block);
      } else {
        if (fragment.hasChildNodes()) fragment.append(doc.createElement('br'));
        fragment.append(doc.createTextNode(line));
      }
    }
    editor.focus();
    await delay(120);
    checkBlank();
    if (doc.activeElement !== editor) throw new Error('正文区焦点发生变化，已停止写入。');
    // Insert into an empty paragraph, never select and replace a whole draft.
    doc.getSelection().collapse(editor.querySelector('p:not([contenteditable=false])') || editor, 0);
    if (!doc.execCommand('insertHTML', false, fragment.innerHTML)) throw new Error('正文未能写入编辑器。');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await delay(450);
  }

  function missingCover() {
    mark('cover-required');
    return '此账号需要封面，请在发布记录点「补封面」后继续。';
  }
  async function uploadCover() {
    if (coverModes().length || (jpeg && !modernCover())) {
      const choice = await until(mode, jpeg ? '未识别单图封面模式，请采集页面。' : missingCover, 3500);
      if (!selected(choice)) choice.click();
      await until(() => selected(mode()), '封面模式未能选中。');
    }
    if (!jpeg) {
      if (coverImage()) throw new Error('页面出现了其他封面，已停止提交。');
      if (modernCover() && !mode()) throw new Error(missingCover());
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
    const modal = await until(() => unique(dialogs()),'未找到唯一的封面弹窗。');
    const panel = () => unique(find('[role=tabpanel][id$="-panel-local_main"]',modal));
    const uploadInput = () => {
      if (!visible(modal) || dialogs().length !== 1) return null;
      const scope = panel() || modal;
      const uploads = find('.cheetah-upload-select,.choose-cover-local-upload',scope);
      const local = uploads.filter(el => /本地上传|本地图片/.test(label(el)));
      const area = !uploads.length && scope !== modal ? scope : unique(local.length ? local : uploads);
      if (!area) return null;
      return unique([...area.querySelectorAll('input[type=file]:not(:disabled)')]);
    };
    const tab = await until(() => uploadInput() || unique(find('.cheetah-tabs-tab',modal)
      .filter(n => /^(本地图片|本地上传|正文\/本地上传)$/.test(label(n)))), '未找到本地图片选项。');
    if (!tab.matches('input')) tab.click();
    const input = await until(uploadInput,'未找到唯一的封面上传框。');
    const modern = !!panel() || !!input.closest('.cheetah-upload-select');
    const images = () => find('[class*="-imgItem"] img',panel() || modal);
    const preview = () => find('[class*="-coverItem"] img',panel() || modal);
    const prior = new Set([...images(),...preview()].map(n => n.src));
    const fresh = n => n.src && !prior.has(n.src) && n.complete && n.naturalWidth;
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(jpeg), c => c.charCodeAt(0))], 'cover.jpg', { type: 'image/jpeg' }));
    mark('upload-cover');
    input.files = data.files;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const uploaded = () => unique(images().filter(fresh));
    const selectedImage = () => uploaded()?.closest('[class*="-selectedItem"]') &&
      preview().length === 1 && preview().every(fresh);
    if (modern) {
      const image = await until(uploaded,'无法确认新上传的封面，请检查图片。',20000);
      const item = image.closest('[class*="-imgItem"]');
      if (!image.closest('[class*="-selectedItem"]')) (item.querySelector('[class*="-hotArea"]') || image).click();
      mark('check-cover-preview');
      await until(selectedImage, '未能确认本次封面裁剪预览。');
    }
    // Counted controls such as “确定 (1)” are safe only inside this upload
    // dialog and after the newly selected single image has finished cropping.
    mark('check-cover-confirm');
    let readySince = 0;
    const save = await until(() => {
      const buttons = find('button.cheetah-btn-primary',modal).filter(n => coverConfirmation(n));
      const button = unique(buttons);
      if (!button || !enabled(button) || !['plain','single'].includes(coverConfirmation(button)) ||
          dialogs().length !== 1 || find('.cheetah-spin-spinning,.cheetah-upload-list-item-error',modal).length ||
          (modern && !selectedImage())) {
        readySince = 0;
        return false;
      }
      readySince ||= Date.now();
      return Date.now() - readySince >= 950 && button;
    }, '未找到可用的单图确认按钮，请检查封面数量、尺寸或裁剪状态。', 20000);
    mark('confirm-cover');
    save.click();
    await until(() => !visible(modal) && coverOK(), '请检查封面尺寸或平台裁剪要求。');
    verifiedCover = JSON.stringify(coverSource());
  }
  try {
    mark('locate-editor');
    check();
    const controls = getEditor();
    const candidate = globalThis.qiyeCandidate;
    delete globalThis.qiyeCandidate;
    if (!candidate || candidate.url !== url || candidate.field !== controls?.field || candidate.editor !== controls?.editor) {
      throw new Error('新建文章页已变化，已停止写入。');
    }
    if (!controls || dialogs().length) throw new Error('编辑器需要处理弹窗，请在此环境检查平台。');
    const { field, editor } = controls;
    mark('check-existing-draft');
    draft = inspectDraft(field,editor);
    const empty = s => emptyField(s.title) && emptyField(s.body) && !s.cover;
    // Some versions show a plain text prompt which only disappears on
    // focus. If unmarked text remains, treat it as a real draft.
    for (const [name,node] of [['title',field],['body',editor]]) {
      if (draft[name] !== 'text' || !node.isContentEditable || !inspector.promptLike(node)) continue;
      mark('check-' + name + '-prompt');
      node.focus();
      await delay(180);
      draft = checkFields(field,editor);
    }
    if (!empty(draft)) protectDraft(draft);
    if (field.maxLength > 0 && title.length > field.maxLength) {
      throw new Error('当前账号的标题框只允许 '+field.maxLength+' 个字符，请核对页面限制。未截断标题。');
    }
    if (!jpeg && (modernCover() || coverModes().length) && !mode()) throw new Error(missingCover());
    if (target) {
      mark('find-schedule');
      await until(()=>unique(inspector.scheduleButtons()),'未识别唯一的定时发布入口，请检查账号权限或采集页面。',4000);
    }
    await delay(300);
    const stable = checkFields(field,editor);
    if (!empty(draft) || !empty(stable)) protectDraft(empty(stable) ? draft : stable);
    await writeTitle(field,editor);
    await writeBody(field,editor);
    function validateText() {
      check();
      const live = getEditor();
      if (!live || live.editor !== editor || live.field !== field || fieldState(field,title) !== 'matches') {
        throw new Error('编辑器中的标题或正文与核对稿不一致。');
      }
      if (bodyState(editor) !== 'matches') {
        if (!levels.size) throw new Error('编辑器中的正文与核对稿不一致。');
        mark('check-headings');
        throw new Error('百家号编辑器中的正文或 H 标题层级与核对稿不一致，已停止发布。请检查平台支持的标题格式。');
      }
    }
    validateText();
    mark('check-cover');
    await uploadCover();
    await setDeclaration();
    function validate() {
      validateText();
      if (!coverOK()) throw new Error('封面尚未就绪。');
      validateDeclaration();
    }
    if (target) {
      const submit = await openSchedule(inspector,target,{until,check,mark,delay,unique,notices,validate});
      globalThis.submitReviewedArticle = async () => {
        delete globalThis.submitReviewedArticle;
        try { return await submit(); } catch (error) { return {error:error.message}; }
      };
      return {ready:true,trace:trace()};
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
    return { ready: true, trace:trace() };
  } catch (error) {
    return { error: error.message, occupied: !startedWriting && steps.at(-1)?.step === 'existing-draft' };
  }
}

// Read only the page reached by this submission. A generic success or the
// presence of an old article with the same title cannot confirm a schedule.
function resultShowsSchedule(title,target) {
  if (location.origin!=='https://baijiahao.baidu.com' || !location.pathname.startsWith('/builder/') ||
      location.pathname==='/builder/rc/edit') return false;
  const clean=text=>text.replace(/\s+/g,' ').trim();
  const visible=node=>node.getClientRects().length && getComputedStyle(node).visibility!=='hidden' &&
    !node.closest('[hidden],[aria-hidden=true],[inert]');
  const rows='tr,[role=row],li,.cheetah-list-item,.article-item,[data-article-id],[class*="article-list-item"]';
  const found=new Set();
  for (const el of document.querySelectorAll('a,h2,h3,h4,[title],[data-testid=title],[class*="title"]')) {
    const row=el.closest(rows);
    if (row && visible(el) && clean(el.innerText||'')===clean(title)) found.add(row);
  }
  if (found.size!==1) return false;
  const text=clean([...found][0].innerText).replace(clean(title),'');
  if (/取消成功|定时已取消|已取消定时|未定时|失败|草稿|未通过|已发布|立即发布/.test(text)) return false;
  const times=[...text.matchAll(/(?:已定时|定时中|定时发布(?:时间)?|定时时间|将于)[\s：:，,]*((?:\d{4})[-/.年])(\d{1,2})[-/.月](\d{1,2})日?[\sT]+(\d{1,2})[:：](\d{2})(?:[:：](\d{2}))?(?![\d:：])/g)];
  if (times.length!==1) return false;
  const [,year,m,d,h,min,sec]=times[0];
  const pad=n=>n.padStart(2,'0');
  return (!sec || sec==='00') && year.slice(0,4)+'-'+pad(m)+'-'+pad(d)+'T'+pad(h)+':'+min===target;
}

const reopen = Symbol('reopen before writing');
async function deliverArticle(session, task, options) {
  const open = previous => {
    if (task.scheduledAt != null) timing.validate(task.scheduledAt);
    return inEmptyEditor(session,task.profileId,options.signal,
      clean=>attemptEditor(clean,task,options,previous));
  };
  const first = await open();
  // Occupied editors and load failures share ONE extra clean window.
  if (first?.[reopen]) return open(first[reopen]);
  return first;
}

async function attemptEditor(session, task, { cover, signal, beforeSubmit }, previous) {
  signal.throwIfAborted();
  const { BrowserWindow } = require('electron');
  const worker = new BrowserWindow({
    show: false, skipTaskbar: true, width: 1440, height: 960, focusable: false,
    webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, backgroundThrottling: false, disableDialogs: true }
  });
  const wc = worker.webContents;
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
    try { if (new URL(url).origin === ORIGIN) return; } catch { /* Invalid navigation. */ }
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
      timer = setTimeout(() => reject(new Error('等待百家号响应超时。')), ms);
    })]);
  }
  try {
    const entry = previous?.reason === 'existing-draft' ? EDITOR_URL + '&is_from_cms=1' : EDITOR_URL;
    const url = await Promise.race([waitForEditor(wc, entry, run, signal, navigation), interrupt]);
    phase = 'prepare';
    signal.throwIfAborted();
    if (task.scheduledAt != null) timing.validate(task.scheduledAt);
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
    const data = { url, title: task.title, body: task.body, headings:task.headings, jpeg: cover?.toString('base64'),
      target, baijiahaoAI:task.baijiahaoAI };
    const writing = run('(' + prepare + ')(' + inspectorCode + ',' + JSON.stringify(data) + ',' + openSchedule + ')');
    const ready = await bounded(Promise.race([writing,replaced]), target ? 135000 : 95000);
    if (ready?.occupied && !previous && wc.getURL() === url && !wc.isLoadingMainFrame()) {
      return { [reopen]:{ reason:'existing-draft', navigation } };
    }
    if (ready?.occupied && previous?.reason === 'existing-draft') throw new Error('两个独立窗口仍检测到内容。' + ready.error);
    if (!ready?.ready) throw new Error(ready?.error || '未能准备文章。');
    // Keep the typed steps in the main process. The isolated world and its
    // diagnostics disappear on a cross-document success redirect.
    prepared=ready.trace;
    observe = await bounded(Promise.race([watchReceipt(wc,task.scheduledAt),replaced]), 5000);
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
        if (target && redirected && observe.summary.api==='no-time' && !wc.isDestroyed() &&
            wc.getURL().startsWith(ORIGIN+'/builder/')) {
          const matches=await run('('+resultShowsSchedule+')('+JSON.stringify(task.title)+','+JSON.stringify(target)+')').catch(()=>false);
          if (matches) return {receipt:'百家号作品列表已核对定时'};
        }
      }
    }
    const late=await bounded(settle(),7500);
    if (late?.conflict) throw new Error('平台返回的状态或定时时间与本次排期不符。');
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
      error.diagnostic = { schema:'qiye.editor/1', platform:'baijiahao', source:'worker', version,
        phase, isolatedEditor:true, editorAttempt:previous ? 2 : 1, navigation,
        ...(previous && {reopenReason:previous.reason, previousNavigation:previous.navigation}),
        elapsedMs:Date.now()-started, ...detail };
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    try { observe?.close(); } finally { if (!worker.isDestroyed()) worker.destroy(); }
  }
}
module.exports = { deliverArticle, readReceipt, isNewArticle };
