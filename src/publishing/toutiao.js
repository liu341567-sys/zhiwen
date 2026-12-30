'use strict';

const { editors } = require('./plan');
const { createWorker } = require('./editor-worker');
const { createToutiaoBody } = require('./toutiao-body');
const { openSchedule } = require('./schedule-dialog');
const { verifyTimer } = require('./publish-receipt');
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
// Only the reviewed submission may produce a success receipt.
const receipt = {
  match(raw) {
    try {
      const u = new URL(raw);
      return u.origin===origin && /^\/mp\/agw\/article\/publish\/?$/.test(u.pathname) &&
        !u.searchParams.getAll('source').includes('29') && u.searchParams.getAll('type').every(type=>type==='article');
    } catch { return false; }
  },
  includePublishTime:true,
  acceptPost({headers,postData},at=null) {
    const type = headers?.['Content-Type'] ?? headers?.['content-type'] ?? '';
    if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(type) || !postData) return false;
    // Do not decode the article, cookies or unrelated form fields.
    let publish=false, timer=false;
    for (const [,key,value] of postData.matchAll(/(?:^|&)(save|is_app_preview|timer_status|type|source)=([^&]*)/g)) {
      if (key==='save') {
        if (publish || value!=='1') return false;
        publish=true;
      } else if (key==='timer_status') {
        if (timer || value!==(at==null?'0':'1')) return false;
        timer=true;
      } else if (key==='source') {
        if (value==='29') return false;
      } else if (key==='type' ? value!=='article' : value!=='0') return false;
    }
    return publish && (at==null || timer);
  },
  parse(raw,at=null,sent='unknown') {
    const unknown = {state:'unreadable'};
    if (typeof raw!=='string' || raw.length>256000) return unknown;
    let result;
    try { result=JSON.parse(raw); } catch { return unknown; }
    if (!result || typeof result!=='object') return unknown;
    const codes=['code','err_no','errno'].filter(key=>Object.hasOwn(result,key));
    if (!codes.length) return unknown;
    const data=result.data;
    if (codes.some(key=>![0,'0'].includes(result[key])) || result.success===false || data?.success===false ||
        /^(draft|failed|error|rejected)$/i.test(data?.status) ||
        (at==null && (data?.status==='scheduled' || [1,'1',true].includes(data?.timer_status))) ||
        [1,'1',true].includes(data?.is_draft) || /草稿|保存成功|预览|失败/.test(result.message)) return {state:'rejected'};
    const id=data?.pgc_id ?? data?.article_id;
    // Numeric identifiers may exceed Number.MAX_SAFE_INTEGER. Never display
    // a rounded ID or treat a draft_id as evidence of publication.
    if (!((typeof id==='string' && /^[1-9]\d{0,31}$/.test(id)) ||
          (typeof id==='number' && Number.isInteger(id) && id>0))) return unknown;
    const state=verifyTimer([result,data],at,sent);
    if (state==='conflict' || state==='no-time') return {state};
    return {state,receipt:at==null?'今日头条已接收稿件':'今日头条已确认定时发布'};
  }
};

// Runs in an isolated world. Only inspect the article cover region and its
// own upload panel. Body images, QR uploads and unrelated dialogs are off limits.
function controls(inspector,{jpeg,title,target},{until,mark,unique,delay,check,openSchedule,selectCover}) {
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
  const {panels,localInput,localButton,inspect} = inspector.upload;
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
    let input=localInput(area), panel, trigger;
    if (!input) {
      if (!area.matches('.article-cover-add')) throw new Error('未找到添加封面的入口。');
      area.click();
      const root=await until(()=>panels().length ? unique(panels()) : localInput(area),'未找到今日头条封面上传面板。',5000);
      if (root.matches('input')) input=root;
      else {
        panel=root;
        const tab=unique(find('.byte-tabs-header-title,[role=tab],.drawer-tab',panel).filter(n=>label(n)==='上传图片'));
        if (tab && tab.getAttribute('aria-selected')!=='true') { tab.click(); await delay(220); }
        await until(()=>visible(panel) && unique(panels())===panel && (localButton(panel) || localInput(panel)),
          '未识别唯一的本地封面上传框，请采集页面。',5000);
        trigger=localButton(panel);
        input=localInput(panel);
      }
    }
    if (!(trigger || input)?.isConnected || coverNodes().length || (panel ? unique(panels())!==panel : panels().length)) {
      throw new Error('封面区域发生变化，已停止上传。');
    }
    const imageURL=n=>n.currentSrc || n.src;
    const before=panel && inspect(panel);
    const prior=new Set(before?.images.map(imageURL) || []);
    const scope=panel || area;
    mark('upload-cover',{entry:trigger?'local-button':'file-input'});
    const method=await selectCover(token=>{
      const eligible=()=>scope.isConnected && !coverNodes().length &&
        (panel ? unique(panels())===panel : !panels().length);
      if (!eligible() || (trigger && trigger!==localButton(panel))) return null;
      globalThis.qiyeCoverReady=method=>{
        if (!eligible()) return false;
        const current=localInput(scope);
        if (method==='probe') return !!current;
        // A drawer can create a detached input solely for the native picker.
        // If it has a resident local input, require that exact node instead.
        if (method==='chooser' && !current && !input && !scope.querySelector('input[type=file]')) return !!trigger;
        if (!current || (method==='input' && current!==input)) return false;
        input=current;
        input.setAttribute('data-qiye-cover',token);
        return 'marked';
      };
      if (trigger) trigger.click();
      return trigger?'button':'input';
    });
    delete globalThis.qiyeCoverReady;
    input?.removeAttribute('data-qiye-cover');
    if (!method) {
      mark('upload-cover',{reason:'file-input'});
      throw new Error('未能将封面交给头条本地上传控件，已停止。');
    }
    mark('check-cover-confirm',{method});
    let selectedImage=false, waitingSince=0, confirmed=false, since=0, candidate, preview, reason='missing';
    function failure(code) {
      mark(confirmed?'check-cover-result':'check-cover-confirm',{reason:code});
      const message={
        size:'封面尺寸不符合要求', upload:'封面上传失败', busy:'封面仍在上传或处理',
        empty:'本地图片已交给上传控件，未检测到预览或确认操作',quantity:'未确认只选中一张封面', disabled:'封面确认按钮不可用', missing:'未识别封面确认按钮',
        ambiguous:'封面弹窗或确认按钮不唯一', changed:'封面弹窗已变化', stale:'未检测到本次上传的新图',
        pending:'封面确认后弹窗未关闭', result:'未检测到已应用的单图封面'
      };
      return '今日头条'+message[code]+'，未提交文章。';
    }
    await until(()=>{
      const open=panels();
      if (!open.length) {
        reason='result';
        since=0;
        const applied=source();
        if (!applied || prior.has(applied)) return false;
        expected=applied;
        return coverOK();
      }
      if (confirmed) { reason='pending'; return false; }
      const current=unique(open);
      if (!current || dialogs().length>1) { since=0; reason='ambiguous'; return false; }
      const {button,images,summary}=inspect(current);
      // Keep the click bound to the drawer that received the file. A direct
      // inline upload may open its own modal with an explicit image action.
      if (panel ? current!==panel : !button?.matches('[data-e2e="imageUploadConfirm-btn"]')) {
        since=0; reason='changed'; return false;
      }
      if (summary.error) throw new Error(failure(summary.error));
      const next=images.length===1 && imageURL(images[0]);
      // Some uploaders require selecting the new tile. Only act on one
      // freshly loaded, explicitly unselected image. Never toggle it twice.
      const tile=next && images[0].closest('.pic-select-image-item,.img-wrap');
      const zero=button && /^(确定|确认|完成)[(（]0(?:[／/]1)?张?[)）]$/.test(label(button));
      if (!selectedImage && tile && !prior.has(next) && !summary.busy && summary.loaded===1 &&
          summary.buttons<=1 && (zero || (!summary.enabled && tile.closest('[aria-selected=false],[aria-checked=false]')))) {
        if (preview!==next || !waitingSince) { preview=next; waitingSince=Date.now(); }
        if (Date.now()-waitingSince>=1000) {
          mark('select-cover');
          selectedImage=true;
          images[0].click();
        }
        since=0; reason='quantity';
        return false;
      }
      waitingSince=0;
      if (summary.busy || summary.loaded!==summary.previews) reason='busy';
      else if (summary.buttons>1) reason='ambiguous';
      else if (summary.previews>1 || summary.selection==='wrong-count') reason='quantity';
      else if (!button) reason=summary.previews?'missing':'empty';
      else if (!summary.enabled) reason='disabled';
      else if (next && prior.has(next)) reason='stale';
      else if (!next && before?.summary.enabled && before.summary.selection===summary.selection) reason='stale';
      else {
        // The drawer can replace its thumbnail and button while processing.
        // Require the same enabled action and image for a stable interval.
        if (!since || candidate!==button || preview!==next) {
          reason='busy'; since=Date.now(); candidate=button; preview=next;
        }
        if (Date.now()-since<800) return false;
        confirmed=true;
        reason='pending';
        mark('confirm-cover');
        button.click();
        return false;
      }
      since=0;
      return false;
    },()=>failure(reason),22000);
  }

  const notices=()=>find('.byte-message,.byte-message-content,.byte-notification,[role=alert],[role=status],.publish-success')
    .filter(n=>!n.closest('[contenteditable=true],.article-content,.preview-content'));
  const preview=()=>unique(inspector.publishButtons().filter(enabled));
  const confirmations=()=>find('button,[role=button]').filter(n=>label(n)==='确认发布' &&
    !n.closest('[contenteditable=true],.article-content,.preview-content'));
  async function confirmPreview(button,validate,timeMatches) {
    const timed=!!timeMatches;
    const controls=()=>find('button,[role=button]').filter(n=>!n.closest('[contenteditable=true],.article-content,.preview-content'));
    const previous=new Map(controls().map(n=>[n,label(n)]));
    const inline=timed && unique(dialogs().filter(n=>n.matches('.common-timing-picker')));
    const confirmation=()=>unique(controls().filter(n=>enabled(n) && previous.get(n)!==label(n) &&
      (label(n)==='确认发布' || (timed && /^(确认)?定时发布$/.test(label(n))))));
    mark('open-preview');
    button.click();
    const yes=await until(()=>{
      const confirm=confirmation();
      if (!confirm) return false;
      const open=dialogs().filter(d=>d!==inline);
      const popup=unique(open);
      if (open.length && (!popup || !popup.contains(confirm) ||
          popup.querySelector('input:not([type=hidden]),textarea,select,[contenteditable=true]') ||
          /请先|同意协议|确认授权|风险提示/.test(label(popup)) || (!timed && /定时发布/.test(label(popup))))) {
        throw new Error('头条需要额外确认，未点击确认发布。');
      }
      if (timed && !popup && !find('button,[role=button],span,a').some(n=>
          !n.closest('[contenteditable=true],.article-content,.preview-content') && /^(返回编辑|关闭预览)$/.test(label(n)))) return false;
      return confirm;
    },'未出现唯一的预览确认按钮，请查看头条后台。',9500);
    const fields=inspector.locate();
    if (fields.reason==='ready') validate();
    else if (fields.titles.length || fields.bodies.length) throw new Error('预览页的编辑区不完整，已停止提交。');
    const shown=find('.preview-title,.article-preview-title,[data-e2e="preview-title"]');
    if (shown.some(el=>el.innerText.trim()!==title) || confirmation()!==yes) {
      throw new Error('头条预览稿发生变化，已停止提交。');
    }
    if (timed && (find('.publish-time,.preview-time,.timer-time').some(n=>!timeMatches(n)) ||
        controls().some(n=>previous.get(n)!==label(n) && /^(确认)?立即发布$/.test(label(n))))) {
      throw new Error('头条预览中的定时信息与计划不符，未确认发布。');
    }
    const before=new Map(notices().map(n=>[n,label(n)]));
    mark(timed?'confirm-schedule':'confirm-publish');
    yes.click();
    return before;
  }
  async function prepareSubmit(validate) {
    if (target) return openSchedule(inspector,target,{until,check,mark,delay,unique,notices,validate,confirmPreview});
    mark('check-publish');
    await until(()=>!panels().length && !confirmations().length && preview(),'今日头条「预览并发布」不可用，请检查发文权限和必填项。',6000);
    validate();
    return async () => {
      validate();
      const button=preview();
      if (!button || confirmations().length || panels().length) throw new Error('发布页发生变化，已停止操作。');
      const before=await confirmPreview(button,validate);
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

const deliverArticle = createWorker({platform:'toutiao',isNewArticle,controls,openSchedule,createBody:createToutiaoBody,receipt,alternate:url+'?from=menu'});
module.exports = {deliverArticle,isNewArticle,receipt};
