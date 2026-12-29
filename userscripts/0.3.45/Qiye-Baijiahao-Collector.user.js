// ==UserScript==
// @name         栖页 · 百家号页面采集器
// @namespace    https://github.com/liu341567-sys/zhiwen
// @version      0.3.45
// @description  本地诊断文章编辑器并导出脱敏操作记录。请勿点击真实发布。
// @match        https://baijiahao.baidu.com/builder/rc/edit*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==
(() => {
"use strict";
const inspect = (() => {
/* @medv/finder 4.0.2
MIT License

Copyright (c) 2018 Anton Medvedev

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
// License: MIT
// Author: Anton Medvedev <anton@medv.io>
// Source: https://github.com/antonmedv/finder
const acceptedAttrNames = new Set(['role', 'name', 'aria-label', 'rel', 'href']);
/** Check if attribute name and value are word-like. */
function attr(name, value) {
    let nameIsOk = acceptedAttrNames.has(name);
    nameIsOk ||= name.startsWith('data-') && wordLike(name);
    let valueIsOk = wordLike(value) && value.length < 100;
    valueIsOk ||= value.startsWith('#') && wordLike(value.slice(1));
    return nameIsOk && valueIsOk;
}
/** Check if id name is word-like. */
function idName(name) {
    return wordLike(name);
}
/** Check if class name is word-like. */
function className(name) {
    return wordLike(name);
}
/** Check if tag name is word-like. */
function tagName(name) {
    return true;
}
/** Finds unique CSS selectors for the given element. */
function finder(input, options) {
    if (input.nodeType !== Node.ELEMENT_NODE) {
        throw new Error(`Can't generate CSS selector for non-element node type.`);
    }
    if (input.tagName.toLowerCase() === 'html') {
        return 'html';
    }
    const defaults = {
        root: document.body,
        idName: idName,
        className: className,
        tagName: tagName,
        attr: attr,
        timeoutMs: 1000,
        seedMinLength: 3,
        optimizedMinLength: 2,
        maxNumberOfPathChecks: Infinity,
    };
    const startTime = new Date();
    const config = { ...defaults, ...options };
    const rootDocument = findRootDocument(config.root, defaults);
    let foundPath;
    let count = 0;
    for (const candidate of search(input, config, rootDocument)) {
        const elapsedTimeMs = new Date().getTime() - startTime.getTime();
        if (elapsedTimeMs > config.timeoutMs ||
            count >= config.maxNumberOfPathChecks) {
            const fPath = fallback(input, rootDocument);
            if (!fPath) {
                throw new Error(`Timeout: Can't find a unique selector after ${config.timeoutMs}ms`);
            }
            return selector(fPath);
        }
        count++;
        if (unique(candidate, rootDocument)) {
            foundPath = candidate;
            break;
        }
    }
    if (!foundPath) {
        throw new Error(`Selector was not found.`);
    }
    const optimized = [
        ...optimize(foundPath, input, config, rootDocument, startTime),
    ];
    optimized.sort(byPenalty);
    if (optimized.length > 0) {
        return selector(optimized[0]);
    }
    return selector(foundPath);
}
function* search(input, config, rootDocument) {
    const stack = [];
    let paths = [];
    let current = input;
    let i = 0;
    while (current && current !== rootDocument) {
        const level = tie(current, config);
        for (const node of level) {
            node.level = i;
        }
        stack.push(level);
        current = current.parentElement;
        i++;
        paths.push(...combinations(stack));
        if (i >= config.seedMinLength) {
            paths.sort(byPenalty);
            for (const candidate of paths) {
                yield candidate;
            }
            paths = [];
        }
    }
    paths.sort(byPenalty);
    for (const candidate of paths) {
        yield candidate;
    }
}
function wordLike(name) {
    if (/^[a-z\-]{3,}$/i.test(name)) {
        const words = name.split(/-|[A-Z]/);
        for (const word of words) {
            if (word.length <= 2) {
                return false;
            }
            if (/[^aeiou]{4,}/i.test(word)) {
                return false;
            }
        }
        return true;
    }
    return false;
}
function tie(element, config) {
    const level = [];
    const elementId = element.getAttribute('id');
    if (elementId && config.idName(elementId)) {
        level.push({
            name: '#' + CSS.escape(elementId),
            penalty: 0,
        });
    }
    for (let i = 0; i < element.classList.length; i++) {
        const name = element.classList[i];
        if (config.className(name)) {
            level.push({
                name: '.' + CSS.escape(name),
                penalty: 1,
            });
        }
    }
    for (let i = 0; i < element.attributes.length; i++) {
        const attr = element.attributes[i];
        if (config.attr(attr.name, attr.value)) {
            level.push({
                name: `[${CSS.escape(attr.name)}="${CSS.escape(attr.value)}"]`,
                penalty: 2,
            });
        }
    }
    const tagName = element.tagName.toLowerCase();
    if (config.tagName(tagName)) {
        level.push({
            name: tagName,
            penalty: 5,
        });
        const index = indexOf(element, tagName);
        if (index !== undefined) {
            level.push({
                name: nthOfType(tagName, index),
                penalty: 10,
            });
        }
    }
    const nth = indexOf(element);
    if (nth !== undefined) {
        level.push({
            name: nthChild(tagName, nth),
            penalty: 50,
        });
    }
    return level;
}
function selector(path) {
    let node = path[0];
    let query = node.name;
    for (let i = 1; i < path.length; i++) {
        const level = path[i].level || 0;
        if (node.level === level - 1) {
            query = `${path[i].name} > ${query}`;
        }
        else {
            query = `${path[i].name} ${query}`;
        }
        node = path[i];
    }
    return query;
}
function penalty(path) {
    return path.map((node) => node.penalty).reduce((acc, i) => acc + i, 0);
}
function byPenalty(a, b) {
    return penalty(a) - penalty(b);
}
function indexOf(input, tagName) {
    const parent = input.parentNode;
    if (!parent) {
        return undefined;
    }
    let child = parent.firstChild;
    if (!child) {
        return undefined;
    }
    let i = 0;
    while (child) {
        if (child.nodeType === Node.ELEMENT_NODE &&
            (tagName === undefined ||
                child.tagName.toLowerCase() === tagName)) {
            i++;
        }
        if (child === input) {
            break;
        }
        child = child.nextSibling;
    }
    return i;
}
function fallback(input, rootDocument) {
    let i = 0;
    let current = input;
    const path = [];
    while (current && current !== rootDocument) {
        const tagName = current.tagName.toLowerCase();
        const index = indexOf(current, tagName);
        if (index === undefined) {
            return;
        }
        path.push({
            name: nthOfType(tagName, index),
            penalty: NaN,
            level: i,
        });
        current = current.parentElement;
        i++;
    }
    if (unique(path, rootDocument)) {
        return path;
    }
}
function nthChild(tagName, index) {
    if (tagName === 'html') {
        return 'html';
    }
    return `${tagName}:nth-child(${index})`;
}
function nthOfType(tagName, index) {
    if (tagName === 'html') {
        return 'html';
    }
    return `${tagName}:nth-of-type(${index})`;
}
function* combinations(stack, path = []) {
    if (stack.length > 0) {
        for (let node of stack[0]) {
            yield* combinations(stack.slice(1, stack.length), path.concat(node));
        }
    }
    else {
        yield path;
    }
}
function findRootDocument(rootNode, defaults) {
    if (rootNode.nodeType === Node.DOCUMENT_NODE) {
        return rootNode;
    }
    if (rootNode === defaults.root) {
        return rootNode.ownerDocument;
    }
    return rootNode;
}
function unique(path, rootDocument) {
    const css = selector(path);
    switch (rootDocument.querySelectorAll(css).length) {
        case 0:
            throw new Error(`Can't select any node with this selector: ${css}`);
        case 1:
            return true;
        default:
            return false;
    }
}
function* optimize(path, input, config, rootDocument, startTime) {
    if (path.length > 2 && path.length > config.optimizedMinLength) {
        for (let i = 1; i < path.length - 1; i++) {
            const elapsedTimeMs = new Date().getTime() - startTime.getTime();
            if (elapsedTimeMs > config.timeoutMs) {
                return;
            }
            const newPath = [...path];
            newPath.splice(i, 1);
            if (unique(newPath, rootDocument) &&
                rootDocument.querySelector(selector(newPath)) === input) {
                yield newPath;
                yield* optimize(newPath, input, config, rootDocument, startTime);
            }
        }
    }
}

return (function createInspector(finder) {
  const visible = el => {
    if (!el?.isConnected || !el.getClientRects().length) return false;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && !el.closest('[inert],[hidden],[aria-hidden="true"]');
  };
  const find = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const label = el => el.textContent.replace(/\s/g, '');
  const enabled = el => !el.disabled && !el.readOnly && el.getAttribute('aria-disabled') !== 'true' &&
    !el.matches('.cheetah-btn-loading,.cheetah-radio-wrapper-disabled');
  const dialogSelector = '.cheetah-modal,.ant-modal,.modal,[role=alertdialog],[role=dialog],[aria-modal=true],dialog[open]';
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
  const publishButtons = () => find('.editor-component-operator button,button[data-testid=publish-btn],button.cheetah-btn-primary')
    .filter(el => !el.closest(excluded) && /^(立即)?发布$/.test(label(el)));
  const scheduleButtons = () => uniqueOuter(find('button,[role=button],.editor-component-operator :is(a,span,div),[data-testid=schedule-btn]')
    .filter(el=>!el.closest(excluded + ',[contenteditable=true]') && /^定时(发布|发文)$/.test(label(el)) &&
      (el.matches('button,[role=button],[data-testid=schedule-btn]') || !el.querySelector('button,[role=button],span,a,div'))));
  const coverModes = () => find('label.cheetah-radio-wrapper,#bjhNewsCover [role=radio]')
    .filter(el => /^(单图|三图|无图|无封面)$/.test(label(el)));
  const coverConfirmation = el => {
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
    login: '请在对应环境完成百家号登录或验证', 'not-editor': '未进入百家号的新建文章页'
  };

  // Never put arbitrary attributes, URLs, text, form values or class tokens in
  // a report. Finder only gets a fixed dictionary of public UI identifiers.
  const classes = new Set(('input-box edui-editor edui-editor-iframeholder news-editor-pc view title-input titleInput ' +
    'article-title article-editor client_components_titleInput client_pages_edit_components_titleInput ' +
    'ProseMirror public-DraftEditor-content FeEditorApp editor-component-operator cheetah-btn cheetah-btn-primary ' +
    'cheetah-radio-wrapper cheetah-modal cheetah-modal-footer cheetah-tabs-tab cheetah-upload-select coverUploaderView ' +
    'choose-cover-local-upload cheetah-select cheetah-picker cheetah-select-selection-item cheetah-select-selector ' +
    'cheetah-picker-dropdown cheetah-select-dropdown cheetah-select-item-option cheetah-picker-cell cheetah-picker-cell-inner').split(' '));
  const attrs = {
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
  const inEditor = () => location.origin === 'https://baijiahao.baidu.com' && location.pathname === '/builder/rc/edit' &&
    new URLSearchParams(location.search).get('type') === 'news';
  const accessible = () => inEditor() && !needsLogin();
  function snapshot() {
    const match = !inEditor() ? 'not-editor' : needsLogin() ? 'login' : null;
    if (match) return { match, message: reasons[match] };
    const {titles, bodies, reason} = locate();
    const actionButtons = publishButtons();
    const timers = scheduleButtons();
    const timeControls = dialogs().filter(m=>/定时(发布|发文)/.test(label(m)))
      .flatMap(m=>find('input,select,.cheetah-select,.ant-select,button,[role=button]',m).filter(n=>!n.closest(sensitive)));
    const popup = find('.cheetah-picker-dropdown,.ant-picker-dropdown,.cheetah-select-dropdown,.ant-select-dropdown,[role=listbox]')
      .filter(n=>timeControls.length && !n.closest(sensitive));
    const modes = coverModes();
    const candidates = [...titles,...bodies,...actionButtons,...modes];
    const unknown = find(titleField).filter(el => !el.closest(excluded) && !candidates.includes(el));
    const frameList = frames();
    const describeSet = (nodes, role) => nodes.slice(0,6).map(el => describe(el,role));
    return {
      match: reason, message: reasons[reason], readyState: document.readyState,
      viewport: [innerWidth,innerHeight], visibility: document.visibilityState, dialogCount: dialogs().length,
      titleCount: titles.length, bodyCount: bodies.length, publishCount: actionButtons.length,
      scheduleCount:timers.length, scheduleEntries:describeSet(timers,'schedule-open'),
      scheduleControls:timeControls.slice(0,16).map(n=>describe(n,n.matches('button,[role=button]')?'schedule-button':'schedule-field')),
      scheduleMenus:describeSet(popup,'schedule-menu'),
      fields: { title:titles.length === 1 ? fieldState(titles[0]) : null,
        body:bodies.length === 1 ? fieldState(bodies[0]) : null },
      coverPanel: !!document.querySelector('#bjhNewsCover'), coverModes: modes.map(label).slice(0,6),
      coverConfirmations: dialogs().flatMap(d=>find('button.cheetah-btn-primary',d))
        .map(coverConfirmation).filter(Boolean).slice(0,6),
      frames: frameList.slice(0,8).map(f => ({ selector:selector(f), recognized:trustedFrame(f),
        accessible: !!f.contentDocument, bodyEditable: !!f.contentDocument?.body?.isContentEditable })),
      controls: [...describeSet(titles,'title'), ...describeSet(bodies,'body'), ...describeSet(actionButtons,'publish'),
        ...describeSet(timers,'schedule'), ...describeSet(modes,'cover-mode'), ...describeSet(unknown,'unmatched')]
    };
  }
  return { locate, reasons, snapshot, inEditor, accessible, needsLogin, visible, enabled, label, find, dialogs, frames,
    publishButtons, scheduleButtons, dialogSelector, coverModes, coverConfirmation, fieldState, emptyField, promptLike, describe, sensitive, titleZone, isTitle, trustedFrame };
})(finder);
})();
return (function mountRecorder(inspector, version, nativeWindow) {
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
  const labels = {'schedule-open':'定时入口','schedule-field':'定时控件','schedule-day':'日期选项','schedule-option':'时间选项',title:'标题',body:'正文',publish:'发布',cover:'封面',file:'文件选择',button:'按钮',input:'输入框',choice:'选项',confirm:'确认','cover-confirm':'封面确认'};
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
    const timing = dialog && /定时(发布|发文)/.test(inspector.label(dialog));
    // Calendar and time menus are often mounted in a portal outside the dialog.
    if (node.closest('.cheetah-picker-dropdown,.ant-picker-dropdown,.cheetah-select-dropdown,.ant-select-dropdown,[role=listbox]') &&
        inspector.dialogs().some(m=>/定时(发布|发文)/.test(inspector.label(m)))) {
      const day = node.closest('[role=gridcell],td,.cheetah-picker-cell,.ant-picker-cell');
      const option = node.closest('[role=option],li,.cheetah-select-item-option,.ant-select-item-option');
      if (day || option) return {el:day || option,role:day?'schedule-day':'schedule-option'};
    }
    const el = node.closest('button,a,[role=button],[role=tab],[role=radio],input,textarea,select,[contenteditable],label,' +
      '.cheetah-tabs-tab,.cheetah-upload-select,.coverUploaderView .container,#bjhNewsCover span,#bjhNewsCover div,[data-testid=publish-btn],[data-testid=schedule-btn],.cheetah-select-selector,.ant-select-selector,' +
      '.editor-component-operator span,.editor-component-operator div');
    if (!el || el.matches('input[type=hidden]')) return null;
    const frame = el.ownerDocument.defaultView.frameElement;
    const button = node.closest('button,a,[role=button],[data-testid=publish-btn],[data-testid=schedule-btn]');
    const action = !button && el.isContentEditable ? '' : inspector.label(button || el);
    let role = 'button';
    if (frame && inspector.trustedFrame(frame)) role = 'body';
    else if (node.closest('[data-testid=publish-btn]')) role='publish';
    else if (!dialog && /^定时(发布|发文)$/.test(action) && !inspector.dialogs().length &&
      inspector.scheduleButtons().some(opener=>opener.contains(node))) role='schedule-open';
    else if (button?.matches('[data-testid=schedule-btn]') ||
      /^(?:(确认|立即|定时|确认立即|确认定时|确定定时)?发布|定时发文)$/.test(action) ||
      (timing && button && /^(确认|确定|提交|完成|确认提交|确定发布|设置定时|确认定时)$/.test(action))) role = 'publish';
    else if (timing && el.matches('input,select,.cheetah-select-selector,.ant-select-selector')) role='schedule-field';
    else if (el.matches('button.cheetah-btn-primary') && inspector.coverConfirmation(el) &&
      el.closest('.cheetah-modal,[role=dialog]')?.querySelector('.cheetah-upload-select,.choose-cover-local-upload')) role = 'cover-confirm';
    else if (/^(确认|确定|完成)$/.test(action)) role = 'confirm';
    else if (el.matches('input[type=file]')) role = 'file';
    else if (el.closest('#bjhNewsCover,.coverUploaderView,.cheetah-upload-select') || /^(单图|三图|无图|选择封面|本地图片|本地上传|正文\/本地上传)$/.test(action)) role = 'cover';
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
    const report = { schema:'qiye.editor/1', platform:'baijiahao', source:nativeWindow ? 'window' : 'userscript',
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
    a.download = 'qiye-baijiahao-page-' + Date.now() + '.json';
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
})(inspect,"0.3.45",false);
})();
