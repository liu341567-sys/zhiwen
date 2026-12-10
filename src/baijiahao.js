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

module.exports = { EDITOR_URL, isBaijiahaoProfile, prefillBaijiahao };
