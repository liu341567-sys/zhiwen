'use strict';

// Serialized into an isolated world. Only reviewed article data crosses the
// boundary. Platform controls handle the cover and final submission.
async function prepare(inspector, data, createControls, openSchedule, createBody, selectCover) {
  const { url, title, body, headings = [], jpeg, target, name, ai, declaration:aiLabel } = data;
  const { dialogs, fieldState, emptyField } = inspector;
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const unique = nodes => nodes.length === 1 ? nodes[0] : null;
  const started = Date.now();
  const steps = [];
  const mark = (step, details) => steps.push({step,elapsedMs:Date.now()-started,...details});
  let draft, startedWriting = false;
  const trace = () => ({actions:steps,draft,suppliedCover:!!jpeg});
  globalThis.qiyeDiagnostic = () => ({page:inspector.snapshot(),...trace()});
  const check = () => {
    if (location.href !== url || !inspector.accessible()) throw new Error('请在此环境完成' + name + '登录或平台验证后重试。');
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
  const hooks = {until,check,mark,delay,unique,openSchedule,selectCover};
  const {coverNodes,coverOK,missingMode,uploadCover,prepareSubmit} = createControls(inspector,data,hooks);

  let declarationSeen = false;
  function declaration() {
    const found = inspector.aiDeclarations();
    if (found.length>1) throw new Error('找到多个「' + aiLabel + '」选项，无法确认 AI 声明。');
    if (found.length) declarationSeen = true;
    return found[0];
  }
  async function setDeclaration() {
    if (ai == null) return; // Plans confirmed before this option existed.
    mark('set-ai-declaration');
    const control = await until(()=>{
      if (dialogs().length) return false;
      const field = declaration();
      // An account without this option can still publish without a declaration.
      if (!field && !ai && !declarationSeen) return {absent:true};
      if (!field || field.checked==null) return false;
      if (field.checked !== ai && field.disabled) throw new Error(name + ' AI 声明不可修改，请检查创作声明设置。');
      return field;
    },'未找到可读取的「' + aiLabel + '」选项，请检查' + name + '创作声明。',5000);
    if (control.absent) return;
    if (control.checked !== ai) control.target.click();
    // A controlled checkbox may be replaced or reverted after its click.
    // Only read the new state from here on. Never toggle a second time.
    mark('verify-ai-declaration');
    let since = 0;
    await until(()=>{
      if (dialogs().length || declaration()?.checked !== ai) {
        since = 0;
        return false;
      }
      since ||= Date.now();
      return Date.now()-since >= 300;
    },name + ' AI 声明未生效或需要额外确认，已停止发布。',3500);
  }
  function validateDeclaration() {
    if (ai == null) return;
    const field = declaration();
    if (!field && !ai && !declarationSeen) return;
    if (field?.checked !== ai) {
      mark('verify-ai-declaration');
      throw new Error('提交前 AI 声明与计划不符，已停止发布。');
    }
  }

  const levels = new Map(headings.map(h => [h.line,h.level]));
  const lines = body.split('\n');
  const clean = text => text.replace(/\u00a0/g,' ').replace(/[\u200b\ufeff]/g,'').trim();
  const platformBody = createBody?.(inspector,{lines,levels,clean,mark,until});
  function bodyState(editor) {
    const state = fieldState(editor,body);
    if (platformBody || !levels.size || state === 'media' || emptyField(state)) return state;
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
    throw new Error('检测到已有稿件（' + found.join('、') + '），已停止写入。请在' + name + '将原稿存入草稿箱并退出编辑后重试。');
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
    const singleHeading = levels.size && platformBody?.singleHeading(editor);
    for (const [i,line] of lines.entries()) {
      if (levels.size || platformBody) {
        const block = doc.createElement(levels.has(i) ? 'h' + (singleHeading ? 1 : levels.get(i)) : 'p');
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
    // ProseMirror maintains a separate document model. Offer a structured
    // paste first. Never insert twice when the page consumes the event.
    let insert = true;
    if (platformBody) {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain',body);
      clipboardData.setData('text/html',fragment.innerHTML);
      insert = editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
    }
    if (insert) {
      checkBlank();
      if (!doc.execCommand('insertHTML', false, fragment.innerHTML)) throw new Error('正文未能写入编辑器。');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await delay(450);
  }

  function missingCover() {
    mark('cover-required');
    return '此账号需要封面，请在发布记录点「补封面」后继续。';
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
    for (const [part,node] of [['title',field],['body',editor]]) {
      if (draft[part] !== 'text' || !node.isContentEditable || !inspector.promptLike(node)) continue;
      mark('check-' + part + '-prompt');
      node.focus();
      await delay(180);
      draft = checkFields(field,editor);
    }
    if (!empty(draft)) protectDraft(draft);
    if (field.maxLength > 0 && title.length > field.maxLength) {
      throw new Error('当前账号的标题框只允许 '+field.maxLength+' 个字符，请核对页面限制。未截断标题。');
    }
    if (!jpeg && missingMode()) throw new Error(missingCover());
    if (target) {
      mark('find-schedule');
      await until(()=>unique(inspector.scheduleButtons()),'未识别唯一的定时发布入口，请检查账号权限或采集页面。',4000);
    }
    await delay(300);
    const stable = checkFields(field,editor);
    if (!empty(draft) || !empty(stable)) protectDraft(empty(stable) ? draft : stable);
    await writeTitle(field,editor);
    await writeBody(field,editor);
    if (platformBody) await platformBody.settle(editor);
    function validateText() {
      check();
      const live = getEditor();
      if (!live || live.editor !== editor || live.field !== field || fieldState(field,title) !== 'matches') {
        throw new Error('编辑器中的标题或正文与核对稿不一致。');
      }
      if (platformBody) return platformBody.validate(editor);
      if (bodyState(editor) !== 'matches') {
        if (!levels.size) throw new Error('编辑器中的正文与核对稿不一致。');
        mark('check-headings');
        throw new Error(name + '编辑器中的正文或 H 标题层级与核对稿不一致，已停止发布。请检查平台支持的标题格式。');
      }
    }
    validateText();
    mark('check-cover');
    await uploadCover(missingCover);
    await setDeclaration();
    function validate() {
      validateText();
      if (!coverOK()) throw new Error('封面尚未就绪。');
      validateDeclaration();
    }
    const submit = await prepareSubmit(validate);
    // Only the main process can release this one-shot action, after the
    // durable submitting marker. Navigation and retries never replay it.
    globalThis.submitReviewedArticle = async () => {
      delete globalThis.submitReviewedArticle;
      try { return await submit(); } catch (error) { return {error:error.message}; }
    };
    return {ready:true,trace:trace()};
  } catch (error) {
    return { error: error.message, occupied: !startedWriting && steps.at(-1)?.step === 'existing-draft' };
  }
}
module.exports = { prepare };
