'use strict';

const ORIGIN = 'https://baijiahao.baidu.com';
const EDITOR_URL = `${ORIGIN}/builder/rc/edit?type=news`;

function isBaijiahaoProfile(profile) {
  if (profile.platformId) return profile.platformId === 'baijiahao';
  try { return new URL(profile.startUrl).origin === ORIGIN; }
  catch { return false; }
}

// Runs once in the selected environment's isolated world. It never invokes a
// platform submit action, and leaves an existing editor draft intact.
function fillBlankEditor({ title, body, requiredUrl, expiresAt }) {
  if (location.href !== requiredUrl || Date.now() > expiresAt) return 'wrong-page';
  const titles = document.querySelectorAll('.input-box textarea');
  const frames = document.querySelectorAll('.edui-editor iframe');
  if (titles.length !== 1 || frames.length !== 1 || !titles[0].getClientRects().length ||
      !frames[0].getClientRects().length || titles[0].readOnly || titles[0].disabled) return 'missing';
  const field = titles[0];
  const editorDocument = frames[0].contentDocument;
  const editor = editorDocument?.querySelector('.news-editor-pc[contenteditable="true"]');
  if (!editor || !editor.isContentEditable || (field.maxLength > 0 && title.length > field.maxLength)) return 'missing';

  const normalize = value => value.replace(/\u00a0/g, ' ').replace(/\u200b/g, '').replace(/\r\n?/g, '\n').trim();
  const currentBody = () => normalize(editor.innerText);
  if (editor.querySelector('img, video, audio, iframe, table, object, embed, svg, canvas')) return 'occupied';
  if (field.value === title && currentBody() === normalize(body)) return 'filled';
  if (field.value.trim() || currentBody()) return 'occupied';

  editor.focus();
  const selection = editorDocument.getSelection();
  if (!selection || editorDocument.activeElement !== editor) return 'missing';
  selection.selectAllChildren(editor);
  // Build the insertion from text nodes so markup-looking text remains literal
  // and the editor receives exactly one break per authored newline.
  const fragment = editorDocument.createElement('div');
  for (const line of body.split('\n')) {
    if (fragment.hasChildNodes()) fragment.append(editorDocument.createElement('br'));
    fragment.append(editorDocument.createTextNode(line));
  }
  if (!editorDocument.execCommand('insertHTML', false, fragment.innerHTML) || currentBody() !== normalize(body)) return 'unverified';
  const setTitle = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setTitle.call(field, title);
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: title }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
  return field.value === title && currentBody() === normalize(body) ? 'filled' : 'unverified';
}

async function prefillBaijiahao(wc, { title, body }) {
  if (wc.isDestroyed() || wc.isLoadingMainFrame() || wc.getURL() !== EDITOR_URL) return 'wrong-page';
  let timer;
  try {
    const input = { title, body, requiredUrl: EDITOR_URL, expiresAt: Date.now() + 1800 };
    return await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(1002, [{ code: `(${fillBlankEditor})(${JSON.stringify(input)})` }]),
      new Promise(resolve => { timer = setTimeout(() => resolve('unverified'), 1800); })
    ]);
  } catch { return 'missing'; }
  finally { clearTimeout(timer); }
}

function topicStep({ action, topic, requiredUrl, expiresAt }) {
  if (location.href !== requiredUrl || Date.now() > expiresAt) return false;
  const visible = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const unique = nodes => nodes.length === 1 ? nodes[0] : null;
  const normalized = text => text.normalize('NFKC').replace(/^#+|#+$/g, '').trim();
  const name = node => normalized(node.getAttribute('aria-label') || node.textContent);
  const field = unique([...document.querySelectorAll('input[aria-label="搜索话题"], input[placeholder="搜索话题"]')]
    .filter(input => visible(input) && !input.disabled && !input.readOnly));
  const combobox = field?.closest('[role="combobox"]');
  const controls = field?.getAttribute('aria-controls') || combobox?.getAttribute('aria-controls');
  const listbox = controls ? document.getElementById(controls) :
    unique([...field?.closest('[role="dialog"]')?.querySelectorAll('[role="listbox"]') || []].filter(visible));
  const options = listbox?.matches('[role="listbox"]') && visible(listbox)
    ? [...listbox.querySelectorAll('[role="option"]')].filter(visible) : [];
  const match = unique(options.filter(option => name(option) === normalized(topic)));
  const selected = match?.getAttribute('aria-selected') === 'true' || [...document.querySelectorAll('button[aria-label], [role="button"][aria-label]')]
    .some(node => visible(node) && name(node) === `移除话题 ${normalized(topic)}`);

  if (action === 'verify') return selected;
  if (action === 'choose' && selected) return true;
  if (action === 'open') {
    if (field) return true;
    const opener = unique([...document.querySelectorAll('button[type="button"], [role="button"]:not(button)')]
      .filter(node => visible(node) && !node.disabled && node.getAttribute('aria-disabled') !== 'true' && /^(添加|选择)话题$/.test(name(node))));
    if (!opener) return false;
    opener.click();
    return true;
  }
  if (action === 'search' && field) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, topic);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: topic }));
    return true;
  }
  if (action === 'choose' && match && !selected && match.getAttribute('aria-disabled') !== 'true') {
    if (listbox.getAttribute('aria-multiselectable') !== 'true' && options.some(option => option.getAttribute('aria-selected') === 'true')) return false;
    match.click();
    return true;
  }
  return false;
}

async function matchBaijiahaoTopics(wc, topics, isActive) {
  const verified = [];
  const deadline = Date.now() + 4200;
  const available = () => isActive() && !wc.isDestroyed() && wc.getURL() === EDITOR_URL && Date.now() < deadline;
  const step = async (action, topic) => {
    if (!available()) return false;
    const input = { action, topic, requiredUrl: EDITOR_URL, expiresAt: Math.min(deadline, Date.now() + 400) };
    let timer;
    try {
      return await Promise.race([
        wc.executeJavaScriptInIsolatedWorld(1002, [{ code: `(${topicStep})(${JSON.stringify(input)})` }]),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), 400); })
      ]);
    } catch { return false; }
    finally { clearTimeout(timer); }
  };
  const wait = async (action, topic) => {
    const until = Date.now() + 650;
    while (available() && Date.now() < until) {
      if (await step(action, topic)) return true;
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    return false;
  };
  for (const topic of topics) {
    if (await step('verify', topic)) { verified.push(topic); continue; }
    if (!await step('open', topic)) break;
    if (await wait('search', topic) && await wait('choose', topic) && await wait('verify', topic)) verified.push(topic);
  }
  return verified;
}

module.exports = { EDITOR_URL, isBaijiahaoProfile, prefillBaijiahao, matchBaijiahaoTopics };
