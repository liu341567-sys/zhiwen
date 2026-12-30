'use strict';

// Shared by the background worker, diagnostic window and offline userscript.
// Keep this factory self-contained: it runs in the editor's isolated world.
function createInspector(finder, platform='baijiahao', createUpload) {
  const toutiao = platform === 'toutiao';
  const name = toutiao ? '今日头条' : '百家号';
  const visible = el => {
    if (!el?.isConnected || !el.getClientRects().length) return false;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && !el.closest('[inert],[hidden],[aria-hidden="true"]');
  };
  const find = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const label = el => el.textContent.replace(/\s/g, '');
  const enabled = el => !el.disabled && !el.readOnly && el.getAttribute('aria-disabled') !== 'true' &&
    !el.matches('.cheetah-btn-loading,.cheetah-radio-wrapper-disabled,.byte-btn-loading,.byte-btn-disabled,.byte-radio-disabled');
  const dialogSelector = '.byte-drawer,.byte-modal,.cheetah-modal,.ant-modal,.modal,[role=alertdialog],[role=dialog],[aria-modal=true],dialog[open]' + (toutiao ? ',.common-timing-picker' : '');
  const dialogs = () => find(dialogSelector).filter(el => !el.parentElement?.closest(dialogSelector));
  const needsLogin = () => !!find('iframe[src*="captcha"],.vcode-dialog,.pass-login-pop,.tang-pass-login,input[type=password],.pass-login-form').length ||
    dialogs().some(d => /登录|验证码|安全验证|身份验证|人机验证/.test(d.textContent));
  const titleZone = '[data-testid="news-title-input"],.client_components_titleInput,.client_pages_edit_components_titleInput,' +
    '[class*="titleInput"],[class*="title-input"],.article-title';
  const titleField = 'textarea,input:not([type]),input[type=text],[contenteditable=true],[contenteditable=""],[contenteditable=plaintext-only]';
  const bodyZone = '[data-testid=news-content-editor],[data-testid=news-editor],.article-editor,.news-editor-pc,.edui-editor-iframeholder';
  const editorFrame = 'iframe[id^=ueditor_],iframe[id^=edui],iframe[name^=ueditor_],.edui-editor iframe,.edui-editor-iframeholder iframe';
  const sensitive = 'input[type=password],input[autocomplete=one-time-code],input[autocomplete=current-password],input[autocomplete=new-password],' +
    'input[type=tel],input[type=email],[class*=captcha i],[id*=captcha i],[class*=login i],[id*=login i]';
  const excluded = dialogSelector + ',[role=search],.edui-editor-toolbar,.cheetah-popover,' + sensitive;
  const isWritable = el => enabled(el) && (el.isContentEditable || el.matches('textarea,input'));
  const isTitle = el => !!el.closest(titleZone) || el.matches('.input-box textarea,[class*="FeEditorApp"][contenteditable=true]') ||
    ['placeholder','data-placeholder','aria-label'].some(key => /标题/.test(el.getAttribute(key) || ''));
  const isBody = el => !el.closest(excluded) && !isTitle(el) && el.isContentEditable &&
    (el.matches('.ProseMirror,.public-DraftEditor-content,.news-editor-pc,[data-placeholder*="正文"],[aria-label*="正文"]') ||
     !!el.closest(bodyZone));
  const frames = () => find('iframe').filter(f => !f.closest(excluded));
  const trustedFrame = f => f.matches(editorFrame) || !!f.closest(bodyZone);
  const editable = '[contenteditable=true],[contenteditable=""],[contenteditable=plaintext-only]';
  const uniqueOuter = nodes => nodes.filter(node => !nodes.some(other => other !== node && other.contains(node)));
  const upload = createUpload?.({find,enabled,label,dialogSelector,uniqueOuter});
  const publishButtons = () => toutiao ?
    find('button,[role=button],.publish-btn').filter(el=>!el.closest(excluded + ',[contenteditable=true]') && label(el)==='预览并发布') :
    find('.editor-component-operator button,button[data-testid=publish-btn],button.cheetah-btn-primary')
    .filter(el => !el.closest(excluded) && /^(立即)?发布$/.test(label(el)));
  // Toutiao may insert the picker directly into the footer, with the
  // timed preview button beside it. The original trigger can stay visible.
  const timingPanel = el => !!el && (/定时(发布|发文)/.test(label(el)) ||
    (toutiao && (el.matches('.common-timing-picker') || find('.common-timing-picker',el).length===1)));
  const timedPreview = () => toutiao ? find('button,[role=button]').filter(el=>
    !el.closest('[contenteditable=true],.article-content,.preview-content,'+sensitive) && label(el)==='预览并定时发布') : [];
  const scheduleButtons = () => toutiao && (timedPreview().length || dialogs().some(timingPanel)) ? [] : uniqueOuter(find('button,[role=button],.editor-component-operator :is(a,span,div),[data-testid=schedule-btn]')
    .filter(el=>!el.closest(excluded + ',[contenteditable=true]') && /^定时(发布|发文)$/.test(label(el)) &&
      (el.matches('button,[role=button],[data-testid=schedule-btn]') || !el.querySelector('button,[role=button],span,a,div'))));
  const coverModes = () => uniqueOuter(find(toutiao ? 'label.byte-radio,label:has(input[type=radio]),[role=radio]' :
    'label.cheetah-radio-wrapper,#bjhNewsCover [role=radio]')
    .filter(el => !el.closest(excluded + ',[contenteditable=true]') && /^(单图|三图|无图|无封面)$/.test(label(el))));
  // Match a checkbox's own name. Nearby choices (source, auto-video and
  // tipping), title/body text and items in a dialog are never candidates.
  function aiDeclarations() {
    const selector = 'input[type=checkbox],[role=checkbox]' + (toutiao ? ',input[type=radio],[role=radio]' : '');
    const pattern = toutiao ? /^(引用AI|内容由AI生成|作品含AI生成内容|采用AI生成内容)[?？]?$/i : /^采用AI生成内容[?？]?$/i;
    const matches = text => pattern.test((text || '').replace(/\s/g,''));
    const found = [];
    for (const el of document.querySelectorAll(selector)) {
      if (el.closest(excluded + ',[contenteditable]:not([contenteditable=false]),[inert]') ||
          el.parentElement?.closest('[hidden],[aria-hidden=true]') ||
          el.querySelector(selector)) continue;
      const native = el.matches('input');
      const wrapper = el.closest('label,.byte-checkbox,.byte-radio,.cheetah-checkbox-wrapper,.ant-checkbox-wrapper');
      const names = [...(el.labels || [])];
      if (wrapper && !names.includes(wrapper) && !wrapper.matches('label[for]')) names.push(wrapper);
      if (!wrapper && !names.length && el.parentElement?.matches('span,div') &&
          el.parentElement.querySelectorAll(selector).length===1) names.push(el.parentElement);
      if (!native) names.push(el);
      const shown = names.filter(visible);
      if (!visible(el) && !(native && shown.length)) continue;
      const referenced = (el.getAttribute('aria-labelledby') || '').split(/\s+/)
        .map(id=>id && document.getElementById(id)?.textContent).join('');
      if (!matches(el.getAttribute('aria-label')) && !matches(referenced) &&
          !shown.some(n=>matches(n.innerText || n.textContent))) continue;
      const aria = el.getAttribute('aria-checked');
      const checked = native ? (el.indeterminate ? null : el.checked) :
        aria==='true' ? true : aria==='false' ? false : null;
      const disabled = !enabled(el) || !!el.closest(':disabled,[aria-disabled=true],.byte-checkbox-disabled,.byte-radio-disabled,.cheetah-checkbox-disabled,' +
        '.ant-checkbox-disabled,.cheetah-checkbox-wrapper-disabled,.ant-checkbox-wrapper-disabled');
      // Byte's hidden native input is sometimes controlled by a click
      // handler on its label. Use only its own label, never the group.
      const target = toutiao && wrapper?.matches('label.byte-checkbox,label.byte-radio') &&
        wrapper.control===el && visible(wrapper) ? wrapper : el;
      found.push({el,target,checked,disabled});
    }
    return found;
  }
  const coverConfirmation = el => {
    if (upload) return upload.selection(el);
    const text = label(el).replace(/（/g,'(').replace(/）/g,')');
    if (/^(确定|确认|完成)$/.test(text)) return 'plain';
    if (/^(确定|确认|完成)\(1\)$/.test(text)) return 'single';
    if (/^(确定|确认|完成)\(\d+\)$/.test(text)) return 'wrong-count';
    return null;
  };

  // Editor controls may contain non-author UI and caret markers even when
  // visually empty. Never infer emptiness from the prompt text alone.
  const normalize = text => text.replace(/\u00a0/g,' ').replace(/\r\n?/g,'\n').replace(/[\u200b\ufeff]/g,'').trim();
  const blank = text => !text.replace(/[\s\u200b-\u200f\u2060\ufeff]/g,'');
  const objects = 'img,video,audio,iframe,table,object,embed,svg,canvas,hr,attachment,input,textarea,select,a[href]';
  const hints = '[data-lexical-placeholder],[class*="placeholder" i],[class*="holderText" i],[data-placeholder][contenteditable=false]';
  const promptLike = el => /^(?:请输入(?:文章)?(?:标题|正文|正文内容)|在此输入(?:标题|正文))(?:[（(]\d+[-–~至]\d+字[)）])?[.。…]*$/
    .test(label(el));
  const isHint = el => promptLike(el) && !el.querySelector('img,video,audio,iframe,table,object,embed,canvas,a[href],input,textarea');
  function fieldState(el, expected) {
    const plain = el.matches('textarea,input');
    const value = plain ? el.value : el.innerText;
    let raw = plain ? value : el.textContent;
    if (!plain) {
      const placeholders = [...el.querySelectorAll(hints)].filter(isHint);
      const decoration = 'svg[aria-hidden=true],button[contenteditable=false] svg,[role=button][contenteditable=false] svg';
      const media = [...el.querySelectorAll(objects)].find(n =>
        !n.matches(decoration) && !placeholders.some(p => p.contains(n)));
      if (media) return 'media';
      if (placeholders.length || el.querySelector('style,script,template,noscript')) {
        // Work only on a detached copy. Never delete placeholder nodes, even
        // when a delayed draft is restored inside the original editor.
        const copy = el.cloneNode(true);
        for (const n of copy.querySelectorAll('style,script,template,noscript')) n.remove();
        for (const n of copy.querySelectorAll(hints)) if (isHint(n)) n.remove();
        raw = copy.textContent;
        if (placeholders.length && blank(raw)) return 'placeholder';
      }
    }
    if (blank(raw) && blank(value)) return raw.length ? 'spacing' : 'empty';
    if (expected !== undefined && !blank(expected) && normalize(value) === normalize(expected) &&
        normalize(raw).replace(/\n/g,'') === normalize(expected).replace(/\n/g,'')) return 'matches';
    return 'text';
  }
  const emptyField = state => ['empty','spacing','placeholder'].includes(state);

  function locate() {
    const fields = find(titleField).filter(el => !el.closest(excluded) && isWritable(el));
    // Prefer an explicit title container. A Lexical widget can have several
    // internal nodes or be accompanied by an unrelated search box.
    const explicit = fields.filter(el => el.closest(titleZone));
    const titles = uniqueOuter(explicit.length ? explicit : fields.filter(isTitle));
    const framed = [];
    const frameList = frames();
    for (const f of frameList) {
      const doc = f.contentDocument;
      if (!doc?.body || !trustedFrame(f)) continue;
      const body = doc.body;
      if (body.isContentEditable || doc.designMode === 'on') framed.push(body);
      else framed.push(...uniqueOuter(find(editable,doc).filter(el =>
        el.isContentEditable && !el.closest(excluded) && !isTitle(el))));
    }
    const direct = fields.filter(el => !el.matches('textarea,input') && isBody(el) && !titles.includes(el));
    const bodies = uniqueOuter([...framed,...direct]);
    const field = titles.length === 1 ? titles[0] : null;
    const editor = bodies.length === 1 ? bodies[0] : null;
    const reason = !titles.length ? 'missing-title' : !field ? 'ambiguous-title' :
      bodies.length > 1 ? 'ambiguous-body' : !editor && frameList.some(f => trustedFrame(f) && !f.contentDocument) ? 'inaccessible-frame' :
        !editor ? 'missing-body' : 'ready';
    return { titles, bodies, field, editor, reason };
  }

  const reasons = {
    'missing-title': '未识别文章标题框', 'ambiguous-title': '存在多个标题框，无法安全选择',
    'missing-body': '未识别正文编辑区', 'ambiguous-body': '存在多个正文编辑区，无法安全选择',
    'inaccessible-frame': '正文框架暂时不可读取', ready: '已定位标题和正文',
    login: '请在对应环境完成'+name+'登录或验证', 'not-editor': '未进入'+name+'的新建文章页'
  };

  // Never put arbitrary attributes, URLs, text, form values or class tokens in
  // a report. Finder only gets a fixed dictionary of public UI identifiers.
  const classes = new Set(('input-box edui-editor edui-editor-iframeholder news-editor-pc view title-input titleInput ' +
    'article-title article-editor client_components_titleInput client_pages_edit_components_titleInput ' +
    'common-timing-picker byte-select byte-select-view day-select hour-select minute-select byte-select-option byte-select-popup ' +
    'article-cover article-cover-add article-cover-images byte-radio byte-checkbox byte-drawer byte-modal byte-tabs-header-title publish-btn ' +
    'byte-drawer-wrapper mp-ic-img-drawer upload-image-panel upload-handler confirm-btns byte-btn-primary byte-drawer-footer ' +
    'ProseMirror public-DraftEditor-content FeEditorApp editor-component-operator cheetah-btn cheetah-btn-primary ' +
    'cheetah-radio-wrapper cheetah-checkbox-wrapper cheetah-checkbox cheetah-modal cheetah-modal-footer cheetah-tabs-tab cheetah-upload-select coverUploaderView ' +
    'choose-cover-local-upload cheetah-select cheetah-picker cheetah-select-selection-item cheetah-select-selector ' +
    'cheetah-picker-dropdown cheetah-select-dropdown cheetah-select-item-option cheetah-picker-cell cheetah-picker-cell-inner').split(' '));
  const attrs = {
    'data-e2e': ['imageUploadConfirm-btn','image-upload'],
    'data-testid': ['news-title-input','news-content-editor','news-editor','publish-btn','schedule-btn'],
    'data-lexical-editor': ['true'], contenteditable: ['true','plaintext-only'],
    role: ['textbox','button','tab','tabpanel','dialog','radio','checkbox','combobox'],
    type: ['text','file','button','submit','radio','checkbox','date','time','datetime-local']
  };
  const safeTag = name => /^(html|head|body|main|section|article|div|span|button|input|textarea|select|form|iframe|label|p|a|header|footer|aside|nav|ul|li|i|b|strong|small|img|figure|dialog|table|tr|tbody|td|h[1-6])$/.test(name);
  const allowId = name => /^(bjhNewsCover|ueditor_\d{1,2}|edui\d{1,3}_iframe|select-(date|hour|minute))$/.test(name);
  function selector(el) {
    // Finder's positional fallback can include ancestor tags. Disallow custom
    // element names along the entire path, including shadow hosts.
    for (let node = el; node; node = node.parentElement) {
      if (!safeTag(node.localName)) return null;
    }
    try {
      const doc = el.ownerDocument;
      const css = finder(el, {root:doc, idName:allowId, className:s => classes.has(s), tagName:safeTag,
        attr:(k,v) => Object.hasOwn(attrs,k) && attrs[k].includes(v),
        seedMinLength:1, timeoutMs:12, maxNumberOfPathChecks:48 });
      return css.length <= 250 && doc.querySelectorAll(css).length === 1 && doc.querySelector(css) === el ? css : null;
    } catch { return null; }
  }
  function describe(el, role) {
    const frame = el.ownerDocument.defaultView?.frameElement;
    return {
      role, tag: safeTag(el.localName) ? el.localName : 'other',
      selector: selector(el), frame: frame ? selector(frame) : null,
      editable: !!el.isContentEditable, lexical: el.matches('[data-lexical-editor=true]'),
      titleContainer: !!el.closest(titleZone), enabled: enabled(el)
    };
  }
  const inEditor = () => toutiao ?
    location.origin === 'https://mp.toutiao.com' && /^\/profile_v4\/graphic\/publish\/?$/.test(location.pathname) :
    location.origin === 'https://baijiahao.baidu.com' && location.pathname === '/builder/rc/edit' &&
    new URLSearchParams(location.search).get('type') === 'news';
  const accessible = () => inEditor() && !needsLogin();
  function snapshot() {
    const match = !inEditor() ? 'not-editor' : needsLogin() ? 'login' : null;
    if (match) return { match, message: reasons[match] };
    const {titles, bodies, reason} = locate();
    const actionButtons = publishButtons();
    const timers = scheduleButtons();
    const timeControls = dialogs().filter(timingPanel)
      .flatMap(m=>find('input,select,.cheetah-select,.ant-select,.byte-select,.byte-select-view,button,[role=button]',m).filter(n=>!n.closest(sensitive)));
    for (const button of timedPreview()) if (!timeControls.includes(button)) timeControls.push(button);
    const popup = find('.cheetah-picker-dropdown,.ant-picker-dropdown,.cheetah-select-dropdown,.ant-select-dropdown,.byte-select-popup,[role=listbox]')
      .filter(n=>timeControls.length && !n.closest(sensitive));
    const modes = coverModes();
    const declarations = aiDeclarations();
    const extra = [];
    const panels = upload?.panels() || [];
    const drawer = panels.length===1 ? upload.inspect(panels[0]) : null;
    if (toutiao) {
      for (const el of find('.article-cover-add,.byte-tabs-header-title,[role=tab],button')) {
        if (el.closest(sensitive+', [contenteditable=true]')) continue;
        const type = el.matches('.article-cover-add') ? 'cover-open' :
          /^(上传图片|本地上传)$/.test(label(el)) ? 'cover-tab' :
          label(el)==='确认发布' ? 'publish-confirm' : null;
        if (type) extra.push(describe(el,type));
        if (extra.length>=8) break;
      }
      if (drawer) {
        for (const el of drawer.buttons.slice(0,3)) extra.push(describe(el,'cover-confirm'));
      }
    }
    const candidates = [...titles,...bodies,...actionButtons,...modes];
    const unknown = find(titleField).filter(el => !el.closest(excluded) && !candidates.includes(el));
    const frameList = frames();
    const describeSet = (nodes, role) => nodes.slice(0,6).map(el => describe(el,role));
    return {
      match: reason, message: reasons[reason], readyState: document.readyState,
      viewport: [innerWidth,innerHeight], visibility: document.visibilityState, dialogCount: dialogs().length,
      titleCount: titles.length, bodyCount: bodies.length, publishCount: actionButtons.length,
      ...(toutiao && timeControls.length ? {schedulePicker:{
        inline:dialogs().some(n=>n.matches('.common-timing-picker')), preview:timedPreview().length,
        day:find('.common-timing-picker .day-select').length,hour:find('.common-timing-picker .hour-select').length,
        minute:find('.common-timing-picker .minute-select').length,summary:find('.common-timing-picker .publish-time').length
      }} : {}),
      scheduleCount:timers.length, scheduleEntries:describeSet(timers,'schedule-open'),
      scheduleControls:timeControls.slice(0,16).map(n=>describe(n,n.matches('button,[role=button]')?'schedule-button':'schedule-field')),
      scheduleMenus:describeSet(popup,'schedule-menu'),
      fields: { title:titles.length === 1 ? fieldState(titles[0]) : null,
        body:bodies.length === 1 ? fieldState(bodies[0]) : null },
      coverPanel: !!document.querySelector(toutiao?'.article-cover,.article-cover-add,.article-cover-images':'#bjhNewsCover'), coverModes: modes.map(label).slice(0,6),
      ...(drawer && {coverUpload:drawer.summary}),
      coverConfirmations: (toutiao ? drawer?.buttons || [] : dialogs().flatMap(d=>find('button.cheetah-btn-primary',d)))
        .map(coverConfirmation).filter(Boolean).slice(0,6),
      frames: frameList.slice(0,8).map(f => ({ selector:selector(f), recognized:trustedFrame(f),
        accessible: !!f.contentDocument, bodyEditable: !!f.contentDocument?.body?.isContentEditable })),
      controls: [...describeSet(titles,'title'), ...describeSet(bodies,'body'), ...describeSet(actionButtons,'publish'),
        ...describeSet(timers,'schedule'), ...describeSet(modes,'cover-mode'),
        ...describeSet(declarations.map(d=>d.el),'ai-declaration'), ...extra, ...describeSet(unknown,'unmatched')]
    };
  }
  return { platform, locate, reasons, snapshot, inEditor, accessible, needsLogin, visible, enabled, label, find, dialogs, frames, upload,
    publishButtons, scheduleButtons, timingPanel, timedPreview, aiDeclarations, dialogSelector, coverModes, coverConfirmation, fieldState, emptyField, promptLike, describe, sensitive, titleZone, isTitle, trustedFrame };
}
module.exports = { createInspector };
