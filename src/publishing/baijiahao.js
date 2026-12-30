'use strict';

const { EDITOR_URL } = require('./plan');
const { isNewArticle } = require('./editor-navigation');
const { openSchedule } = require('./schedule-dialog');
const { readReceipt } = require('./publish-receipt');
const { createWorker } = require('./editor-worker');

function controls(inspector,{jpeg,target},{until,check,mark,delay,unique,openSchedule}) {
  const {visible,find,enabled,dialogs,label,coverModes,coverConfirmation} = inspector;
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

  async function uploadCover(missingCover) {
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
  async function prepareSubmit(validate) {
    if (target) return openSchedule(inspector,target,{until,check,mark,delay,unique,notices,validate});
    mark('check-publish');
    await until(() => !dialogs().length && publishButton(), '发布按钮不可用，请检查封面、平台必填项与发文权限。');
    validate();
    return async () => {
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
    };
  }
  const missingMode = () => (modernCover() || coverModes().length) && !mode();
  return {coverNodes,coverOK,missingMode,uploadCover,prepareSubmit};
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

const deliverArticle = createWorker({ platform:'baijiahao', isNewArticle, controls, openSchedule,
  resultShowsSchedule, alternate:EDITOR_URL + '&is_from_cms=1' });
module.exports = { deliverArticle, readReceipt, isNewArticle };
