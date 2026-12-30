'use strict';

const { editors } = require('./plan');
const { createWorker } = require('./editor-worker');
const { createToutiaoBody } = require('./toutiao-body');
const { origin,url } = editors.toutiao;

function isNewArticle(raw) {
  try {
    const u = new URL(raw);
    return u.origin===origin && !u.username && !u.password && !u.hash &&
      /^\/profile_v4\/graphic\/publish\/?$/.test(u.pathname) &&
      [...u.searchParams].every(([key,value])=>key==='from' && ['menu','toutiao_pc'].includes(value));
  } catch { return false; }
}

// Toutiao uses one endpoint for autosave, mobile preview and publication.
// Only the reviewed immediate submission may produce a success receipt.
const receipt = {
  match(raw) {
    try {
      const u = new URL(raw);
      return u.origin===origin && /^\/mp\/agw\/article\/publish\/?$/.test(u.pathname) &&
        u.searchParams.getAll('type').every(type=>type==='article');
    } catch { return false; }
  },
  acceptPost({headers,postData}) {
    const type = headers?.['Content-Type'] ?? headers?.['content-type'] ?? '';
    if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(type) || !postData) return false;
    // Do not decode the article, cookies or unrelated form fields.
    let publish = false;
    for (const [,key,value] of postData.matchAll(/(?:^|&)(save|is_app_preview|timer_status|type)=([^&]*)/g)) {
      if (key==='save') {
        if (publish || value!=='1') return false;
        publish=true;
      } else if (key==='type' ? value!=='article' : value!=='0') return false;
    }
    return publish;
  },
  parse(raw) {
    const unknown = {state:'unreadable'};
    if (typeof raw!=='string' || raw.length>256000) return unknown;
    let result;
    try { result=JSON.parse(raw); } catch { return unknown; }
    if (!result || typeof result!=='object') return unknown;
    const codes=['code','err_no','errno'].filter(key=>Object.hasOwn(result,key));
    if (!codes.length) return unknown;
    const data=result.data;
    if (codes.some(key=>![0,'0'].includes(result[key])) || result.success===false || data?.success===false ||
        /^(draft|failed|error|rejected|scheduled)$/i.test(data?.status) ||
        [1,'1',true].includes(data?.is_draft) || /草稿|保存成功|预览|失败/.test(result.message)) return {state:'rejected'};
    const id=data?.pgc_id ?? data?.article_id;
    // Numeric identifiers may exceed Number.MAX_SAFE_INTEGER. Never display
    // a rounded ID or treat a draft_id as evidence of publication.
    if (!((typeof id==='string' && /^[1-9]\d{0,31}$/.test(id)) ||
          (typeof id==='number' && Number.isInteger(id) && id>0))) return unknown;
    return {state:'accepted',receipt:'今日头条已接收稿件'};
  }
};

// Runs in an isolated world. Only inspect the article cover region and its
// own upload panel. Body images, QR uploads and unrelated dialogs are off limits.
function controls(inspector,{jpeg,title},{until,mark,unique,delay}) {
  const {find,visible,enabled,label,coverModes,dialogs} = inspector;
  const mode = () => unique(coverModes().filter(n=>jpeg ? label(n)==='单图' : /^无(封面|图)$/.test(label(n))));
  const selected = el => el && (el.matches('[aria-checked=true],.byte-radio-checked') ||
    el.querySelector('input:checked,.byte-radio-inner.checked,[aria-checked=true]'));
  const missingMode = () => !mode() && (coverModes().length || find('.article-cover,.article-cover-add').length);
  const coverNodes = () => find('.article-cover-images img,.article-cover-img-wrap img,.article-cover img,'+
    '.article-cover-images [style*="background-image"],.article-cover-img-wrap[style*="background-image"]')
    .filter(n=>!n.closest('.article-cover-add,[class*="placeholder" i],.byte-radio') &&
      (n.tagName==='IMG' ? n.currentSrc || n.getAttribute('src') : getComputedStyle(n).backgroundImage.includes('url(')));
  const source = () => {
    const node=unique(coverNodes());
    if (!node) return null;
    return node.tagName==='IMG' ? node.complete && node.naturalWidth && (node.currentSrc || node.src) :
      getComputedStyle(node).backgroundImage;
  };
  let expected;
  const coverOK = () => (!coverModes().length || selected(mode())) &&
    (jpeg ? !!expected && source()===expected : !coverNodes().length && !missingMode());
  const panels = () => find('.byte-drawer,.byte-modal,[role=dialog],.byte-modal-wrapper')
    .filter(n=>!n.parentElement?.closest('.byte-drawer,.byte-modal,[role=dialog],.byte-modal-wrapper'));
  const files = root => [...root.querySelectorAll('input[type=file]:not(:disabled)')].filter(n=>
    (!n.accept || /image|jpeg|jpg/i.test(n.accept)) &&
    !n.closest('[inert],[aria-hidden=true],[class*="qrcode" i],[class*="scan" i]'));
  function localInput(panel) {
    const candidates = files(panel);
    const local = candidates.filter(n=>n.matches('[class*="local" i]') ||
      n.closest('[class*="local" i], [data-e2e*="local" i]') ||
      n.closest('label') && /本地上传|上传图片/.test(label(n.closest('label'))));
    return unique(local.length ? local : candidates);
  }
  async function uploadCover(missingCover) {
    if (coverModes().length) {
      const choice = await until(mode,jpeg?'今日头条未提供单图封面。':missingCover,3000);
      if (!selected(choice)) choice.click();
      await until(()=>selected(mode()),'未能选中今日头条封面模式。',4000);
    }
    if (!jpeg) {
      if (!coverOK()) throw new Error(missingCover());
      return;
    }
    mark('open-cover');
    if (coverNodes().length || panels().length) throw new Error('检测到其他封面或弹窗，已停止上传。');
    const area=await until(()=>unique(find('.article-cover-add')) || unique(find('.article-cover-images')) || unique(find('.article-cover')),
      '无法定位今日头条单图封面区域。',5000);
    let input=localInput(area), panel;
    if (!input) {
      if (!area.matches('.article-cover-add')) throw new Error('未找到添加封面的入口。');
      area.click();
      const root=await until(()=>unique(panels()) || localInput(area),'未找到今日头条封面上传面板。',5000);
      if (root.matches('input')) input=root;
      else {
        panel=root;
        const tab=unique(find('.byte-tabs-header-title,[role=tab],.drawer-tab',panel).filter(n=>label(n)==='上传图片'));
        if (tab && tab.getAttribute('aria-selected')!=='true') { tab.click(); await delay(220); }
        input=await until(()=>visible(panel) && panels().length===1 && localInput(panel),
          '未识别唯一的本地封面上传框，请采集页面。',5000);
      }
    }
    if (!input.isConnected || coverNodes().length) throw new Error('封面区域发生变化，已停止上传。');
    const transfer=new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(jpeg),c=>c.charCodeAt(0))],'cover.jpg',{type:'image/jpeg'}));
    mark('upload-cover');
    input.files=transfer.files;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
    mark('check-cover-confirm');
    let confirmed=false, since=0;
    await until(()=>{
      const current=unique(panels());
      if (current && !confirmed && (!panel || current===panel)) {
        const button=unique(find('button',current).filter(n=>enabled(n) &&
          (n.matches('[data-e2e="imageUploadConfirm-btn"]') || (current===panel && n.closest('.byte-drawer-footer,.byte-modal-footer') &&
            /^(确定|确认|完成)$/.test(label(n))))));
        if (!button || find('.byte-spin-loading,.byte-upload-error,[aria-busy=true]',current).length) {
          since=0;
          return false;
        }
        since ||= Date.now();
        if (Date.now()-since<800) return false;
        confirmed=true;
        mark('confirm-cover');
        button.click();
        return false;
      }
      if (panels().length || !source()) return false;
      expected=source();
      return coverOK();
    },'未确认今日头条的新封面，请检查上传或裁剪状态。',22000);
  }

  const notices=()=>find('.byte-message,.byte-message-content,.byte-notification,[role=alert],[role=status],.publish-success')
    .filter(n=>!n.closest('[contenteditable=true],.article-content,.preview-content'));
  const preview=()=>unique(inspector.publishButtons().filter(enabled));
  const confirmations=()=>find('button,[role=button]').filter(n=>label(n)==='确认发布' &&
    !n.closest('[contenteditable=true],.article-content,.preview-content'));
  const confirmation=()=>unique(confirmations().filter(enabled));
  async function prepareSubmit(validate) {
    mark('check-publish');
    await until(()=>!panels().length && !confirmations().length && preview(),'今日头条「预览并发布」不可用，请检查发文权限和必填项。',6000);
    validate();
    return async () => {
      validate();
      const button=preview();
      if (!button || confirmations().length || panels().length) throw new Error('发布页发生变化，已停止操作。');
      mark('open-preview');
      button.click();
      const yes=await until(()=>{
        const confirm=confirmation();
        if (!confirm) return false;
        const popup=unique(dialogs());
        if (dialogs().length && (!popup || !popup.contains(confirm) ||
            popup.querySelector('input:not([type=hidden]),textarea,select,[contenteditable=true]') ||
            /请先|同意协议|确认授权|风险提示|定时发布/.test(label(popup)))) {
          throw new Error('头条需要额外确认，未点击确认发布。');
        }
        return confirm;
      },'未出现唯一的「确认发布」，请查看头条后台。',9500);
      // Some preview layouts retain the editor, others replace it. Reject
      // changes to a retained form or an explicitly different preview title.
      const fields=inspector.locate();
      if (fields.reason==='ready') validate();
      else if (fields.titles.length || fields.bodies.length) throw new Error('预览页的编辑区不完整，已停止提交。');
      const shown=find('.preview-title,.article-preview-title,[data-e2e="preview-title"]');
      if (shown.some(el=>el.innerText.trim()!==title) || confirmation()!==yes) {
        throw new Error('头条预览稿发生变化，已停止提交。');
      }
      const before=new Map(notices().map(n=>[n,label(n)]));
      mark('confirm-publish');
      yes.click();
      return until(()=>{
        const changed=notices().filter(n=>before.get(n)!==label(n));
        if (changed.some(n=>/^(?:文章|作品)?(?:发布成功|提交审核成功|已提交审核)(?:$|[！!，,。])/.test(label(n)))) {
          return {receipt:'今日头条页面已确认提交'};
        }
        if (changed.some(n=>/^(?:文章|作品)?(?:发布失败|提交失败)/.test(label(n)))) throw new Error('今日头条提示提交失败。');
      },'未收到今日头条正式发布回执。',14000);
    };
  }
  return { coverNodes,coverOK,missingMode,uploadCover,prepareSubmit };
}

const deliverArticle = createWorker({platform:'toutiao',isNewArticle,controls,createBody:createToutiaoBody,receipt,alternate:url+'?from=menu'});
module.exports = {deliverArticle,isNewArticle,receipt};
