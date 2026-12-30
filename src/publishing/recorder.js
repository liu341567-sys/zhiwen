'use strict';

// No network, storage, keyboard or clipboard listeners. Only a structural
// descriptor of an interacted control can leave this closure on user export.
function mountRecorder(inspector, version, nativeWindow) {
  if (window.top !== window || !inspector.inEditor() || document.getElementById('qiye-collector-host')) return false;
  const host = document.createElement('div');
  host.id = 'qiye-collector-host';
  const ui = host.attachShadow({mode:'closed'});
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host { all: initial; position: fixed; z-index: 2147483647; right: 16px; top: 16px;
      width: min(354px,calc(100vw - 32px)); color: #212834; font: 14px/1.55 "Segoe UI","Microsoft YaHei UI",sans-serif; }
    :host([data-folded]) { width: auto; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    section { background: #fff; border: 1px solid #dce2eb; border-radius: 14px; box-shadow: 0 6px 26px #18274422;
      padding: 14px; overflow: auto; max-height: calc(100vh - 36px); }
    header, footer, .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    header { justify-content: space-between; }
    strong { font-weight: 600; font-size: 16px; }
    #status { margin: 12px 0; color: #2155dc; font-weight: 550; }
    #help, #notice { font-size: 13px; color: #515d6f; }
    #notice { margin-top: 9px; }
    button { cursor: pointer; color: inherit; font: inherit; border: 1px solid #d8dee8; background: #fff;
      padding: 7px 11px; border-radius: 8px; }
    button:hover { background: #edf3ff; }
    button:focus-visible { outline: 2px solid #2155dc; outline-offset: 2px; }
    #record, #save { color: white; background: #2155dc; border-color: transparent; }
    #record:hover, #save:hover { background: #1944bc; }
    #fold, #close { color: #2155dc; border: 0; padding: 3px 5px; }
    .row, footer { margin-top: 12px; }
    .row button, footer button { flex: 1; }
    textarea { margin-top: 12px; width: 100%; resize: vertical; min-height: 120px; height: 25vh;
      border: 1px solid #e4e7eb; border-radius: 8px; background: #f5f6f8; padding: 8px; font: 12px/1.6 monospace; color: #212834; }
    #log { margin-top: 10px; font-size: 13px; color: #26734f; }
  `);
  ui.adoptedStyleSheets = [sheet];
  const add = (parent, tag, id, text = '') => {
    const el = document.createElement(tag);
    el.id = id;
    el.textContent = text;
    parent.append(el);
    return el;
  };
  const box = add(ui, 'section','box');
  const header = add(box, 'header','header');
  const heading = add(header,'strong','heading','栖页 · 页面采集器');
  const keys = add(header,'div','keys');
  const button = (parent,id,text,fn) => {
    const b = add(parent,'button',id,text);
    b.type = 'button';
    b.addEventListener('click', e => { if (e.isTrusted) fn(); });
    return b;
  };
  const body = add(box,'div','body');
  const status = add(body,'div','status');
  add(body,'div','help','可打开定时弹窗，操作日期和时分。请勿确认发布。仅记录控件结构和操作类型，最长 2 分钟。');
  const log = add(body,'div','log');
  const controls = add(body,'div','controls');
  controls.className = 'row';
  const preview = add(body,'textarea','preview');
  preview.setAttribute('aria-label','脱敏报告预览');
  preview.readOnly = true;
  const footer = add(body,'footer','footer');
  const notice = add(body,'div','notice','报告仅在本机生成。发送前请核对预览。');
  preview.hidden = footer.hidden = true;
  const fold = button(keys,'fold','收起',() => {
    body.hidden = !body.hidden;
    host.toggleAttribute('data-folded',body.hidden);
    fold.textContent = body.hidden ? '展开' : '收起';
  });

  let started = 0, running = false, lastTarget = null, endReason = '', timer;
  let initial = null;
  const steps = [];
  const listeners = new Map();
  const signals = new AbortController();
  const labels = {'ai-declaration':'AI 声明','schedule-open':'定时入口','schedule-field':'定时控件','schedule-day':'日期选项','schedule-option':'时间选项',title:'标题',body:'正文',publish:'发布',cover:'封面',file:'文件选择',button:'按钮',input:'输入框',choice:'选项',confirm:'确认','cover-confirm':'封面确认'};
  const events = {click:'点击',focusin:'聚焦',input:'输入',change:'更改'};
  const describePage = page => {
    if (page.match !== 'ready') return page.message;
    const field = {empty:'空白',spacing:'仅空白符',placeholder:'占位提示',text:'有文字',media:'含媒体或链接'};
    return '标题' + field[page.fields.title] + ' · 正文' + field[page.fields.body];
  };
  const update = () => {
    heading.textContent = running ? '正在记录 · ' + steps.length + ' 步' : '栖页 · 页面采集器';
    startButton.textContent = running ? '停止并预览' : steps.length || initial ? '重新记录' : '开始记录';
    const last = steps.at(-1);
    log.textContent = last ? '第 ' + steps.length + ' 步 · ' + events[last.type] + labels[last.target.role] : '';
  };
  function targetOf(node) {
    if (!node?.closest || node === host || node.closest(inspector.sensitive)) return null;
    const dialog = node.closest(inspector.dialogSelector);
    const timing = inspector.timingPanel(dialog);
    // Calendar and time menus are often mounted in a portal outside the dialog.
    if (node.closest('.cheetah-picker-dropdown,.ant-picker-dropdown,.cheetah-select-dropdown,.ant-select-dropdown,.byte-select-popup,[role=listbox]') &&
        inspector.dialogs().some(inspector.timingPanel)) {
      const day = node.closest('[role=gridcell],td,.cheetah-picker-cell,.ant-picker-cell');
      const option = node.closest('[role=option],li,.cheetah-select-item-option,.ant-select-item-option,.byte-select-option');
      if (day || option) return {el:day || option,role:day?'schedule-day':'schedule-option'};
    }
    const el = node.closest('button,a,[role=button],[role=tab],[role=radio],[role=checkbox],input,textarea,select,[contenteditable],label,' +
      '.article-cover-add,.byte-tabs-header-title,.publish-btn,.cheetah-tabs-tab,.cheetah-upload-select,.coverUploaderView .container,#bjhNewsCover span,#bjhNewsCover div,[data-testid=publish-btn],[data-testid=schedule-btn],.cheetah-select-selector,.ant-select-selector,.byte-select-view,' +
      '.editor-component-operator span,.editor-component-operator div');
    if (!el || el.matches('input[type=hidden]')) return null;
    const frame = el.ownerDocument.defaultView.frameElement;
    const button = node.closest('button,a,[role=button],.publish-btn,[data-testid=publish-btn],[data-testid=schedule-btn]');
    const action = !button && el.isContentEditable ? '' : inspector.label(button || el);
    let role = 'button';
    if (frame && inspector.trustedFrame(frame)) role = 'body';
    else if (node.closest('[data-testid=publish-btn]')) role='publish';
    else if (!dialog && /^定时(发布|发文)$/.test(action) && !inspector.dialogs().length &&
      inspector.scheduleButtons().some(opener=>opener.contains(node))) role='schedule-open';
    else if (button?.matches('[data-testid=schedule-btn]') ||
      /^(?:(预览并定时|预览并|确定|确认|立即|定时|确认立即|确认定时|确定定时)?发布|定时发文)$/.test(action) ||
      (timing && button && /^(确认|确定|提交|完成|确认提交|确定发布|设置定时|确认定时)$/.test(action))) role = 'publish';
    else if (timing && el.matches('input,select,.cheetah-select-selector,.ant-select-selector,.byte-select-view')) role='schedule-field';
    else if (inspector.upload && button===el && inspector.coverConfirmation(el) &&
      inspector.upload.panels().some(panel=>panel.contains(el) && inspector.upload.inspect(panel).buttons.includes(el))) role='cover-confirm';
    else if (el.matches('button.cheetah-btn-primary') && inspector.coverConfirmation(el) &&
      el.closest('.cheetah-modal,[role=dialog]')?.querySelector('.cheetah-upload-select,.choose-cover-local-upload')) role = 'cover-confirm';
    else if (/^(确认|确定|完成)$/.test(action)) role = 'confirm';
    else if (el.matches('input[type=file]')) role = 'file';
    else if (el.matches('input[type=checkbox],input[type=radio],label,[role=checkbox],[role=radio]') &&
      inspector.aiDeclarations().some(c=>c.el===el || el.control===c.el || el.contains(c.el))) role='ai-declaration';
    else if (el.closest('.article-cover,.article-cover-add,.article-cover-images,#bjhNewsCover,.coverUploaderView,.cheetah-upload-select') || /^(单图|三图|无图|无封面|选择封面|本地图片|本地上传|正文\/本地上传)$/.test(action)) role = 'cover';
    else if (inspector.isTitle(el)) role = 'title';
    else if (el.isContentEditable) role = 'body';
    else if (el.matches('textarea,input:not([type]),input[type=text]')) role = 'input';
    else if (el.matches('select,label,input,[role=radio]')) role = 'choice';
    return {el,role};
  }
  function accept(event) {
    if (!running || !event.isTrusted || !inspector.accessible() || Date.now()-started >= 120000) return;
    const target = targetOf(event.target);
    if (!target || (event.type === 'focusin' && !['title','body','input'].includes(target.role))) return;
    const { el,role } = target;
    // Coalesce consecutive text edits without counting characters or keystrokes.
    if (event.type === 'input' && lastTarget === el && steps.at(-1)?.type === 'input') return;
    const description = inspector.describe(el,role);
    if (role === 'cover-confirm') description.selection = inspector.coverConfirmation(el);
    steps.push({ type:event.type, elapsedSeconds:Math.floor((Date.now()-started)/1000), target:description });
    lastTarget = el;
    update();
    if (steps.length >= 100) finish('limit');
  }
  function preventPublish(event) {
    if (!nativeWindow && !running) return;
    if (event.type === 'submit' || targetOf(event.target)?.role === 'publish') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (running) { if (event.type==='click') accept(event); finish('submit-blocked'); }
      notice.textContent = '已拦截提交操作，请直接生成报告。';
    }
  }
  function syncDocuments() {
    const docs = new Set([document]);
    for (const f of inspector.frames()) {
      if (inspector.trustedFrame(f) && f.contentDocument) docs.add(f.contentDocument);
    }
    for (const [doc, controller] of listeners) {
      if (!docs.has(doc)) { controller.abort(); listeners.delete(doc); }
    }
    for (const doc of docs) {
      if (listeners.has(doc)) continue;
      const controller = new AbortController();
      for (const name of Object.keys(events)) doc.addEventListener(name,accept,{capture:true,signal:controller.signal});
      listeners.set(doc,controller);
    }
  }
  function stop() {
    running = false;
    clearInterval(timer);
    for (const controller of listeners.values()) controller.abort();
    listeners.clear();
    lastTarget = null;
  }
  function finish(reason) {
    if (running || !endReason) endReason = reason;
    stop();
    const page = inspector.snapshot();
    status.textContent = describePage(page);
    const report = { schema:'qiye.editor/1', platform:inspector.platform, source:nativeWindow ? 'window' : 'userscript',
      version, endReason, initial, page, actions:steps };
    preview.value = JSON.stringify(report,null,2);
    preview.hidden = footer.hidden = false;
    notice.textContent = '本报告记录手动操作。排查自动发布请优先导出「发布记录 → 查看诊断报告」中的任务报告。';
    update();
  }
  const startButton = button(controls,'record','开始记录',() => {
    if (running) return finish('manual');
    if (!inspector.accessible()) return finish('unavailable');
    steps.length = 0;
    started = Date.now();
    running = true;
    initial = inspector.snapshot();
    preview.hidden = footer.hidden = true;
    status.textContent = describePage(initial);
    notice.textContent = '记录中，可收起面板操作。完成后点击「停止并预览」。';
    update();
    syncDocuments();
    timer = setInterval(() => {
      if (Date.now()-started >= 120000) return finish('timeout');
      if (!inspector.accessible()) return finish('page-changed');
      syncDocuments();
    },500);
  });
  button(controls,'snapshot','生成报告',() => finish('snapshot'));
  button(footer,'copy','复制报告',async () => {
    try { await navigator.clipboard.writeText(preview.value); notice.textContent = '已复制报告。'; }
    catch { preview.focus(); preview.select(); notice.textContent = '报告已选中，请按 Ctrl+C 复制。'; }
  });
  button(footer,'save','导出 JSON',() => {
    const blob = new Blob([preview.value], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'qiye-'+inspector.platform+'-page-' + Date.now() + '.json';
    ui.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url),30000);
  });
  function cleanup() {
    stop();
    signals.abort();
    host.remove();
  }
  if (!nativeWindow) button(keys,'close','关闭',cleanup);
  window.addEventListener('pagehide',cleanup,{once:true,signal:signals.signal});
  window.addEventListener('click',preventPublish,{capture:true,signal:signals.signal});
  window.addEventListener('submit',preventPublish,{capture:true,signal:signals.signal});
  document.documentElement.append(host);
  status.textContent = '等待页面就绪，可直接生成结构报告。';
  setTimeout(() => { if (!initial && preview.hidden) status.textContent = describePage(inspector.snapshot()); },1500);
  return true;
}
module.exports = { mountRecorder };
