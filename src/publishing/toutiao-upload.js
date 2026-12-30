'use strict';

// Serialized only for Toutiao. The worker and the read-only page collector must
// agree about drawer boundaries, selection counts and disabled controls.
function createToutiaoUpload({find,enabled,label,dialogSelector,uniqueOuter}) {
  const marker='[data-e2e="imageUploadConfirm-btn"]';
  const uploadRoot='.upload-image-panel,.upload-image-wrapper,.mp-ic-img-drawer,[data-e2e="image-upload"]';
  const footer='.byte-drawer-footer,.byte-modal-footer,.confirm-btns,.drawer-footer';
  const panels=()=>uniqueOuter(find(dialogSelector+',.byte-drawer-wrapper,.byte-modal-wrapper,.mp-ic-img-drawer')
    .filter(n=>!n.matches('.byte-drawer-wrapper,.byte-modal-wrapper') ||
      find(dialogSelector+','+uploadRoot+','+marker+','+footer,n).length));

  function localInput(panel) {
    const local=[], inputs=[];
    for (const el of panel.querySelectorAll('input[type=file]:not(:disabled)')) {
      const owner=el.closest('button,label,[role=button],.upload-btn,.upload-handler');
      const text=owner ? label(owner) : '';
      if ((el.accept && !/image|jpeg|jpg/i.test(el.accept)) || /扫码|二维码/.test(text) ||
          el.closest('[inert],[class*="qrcode" i],[class*="scan" i],[class*="qr-code" i]') ||
          el.parentElement?.closest('[aria-hidden=true],[hidden]')) continue;
      inputs.push(el);
      if (/本地上传|上传图片/.test(text) ||
          el.closest('[class*="local" i],[data-e2e*="local" i],.upload-image-panel [data-e2e="image-upload"]')) local.push(el);
    }
    const choices=local.length ? local : inputs;
    return choices.length===1 ? choices[0] : null;
  }

  function localButton(panel) {
    const matches=find('[data-e2e="image-upload"] button,[data-e2e="image-upload"] [role=button],.upload-image-panel button,.upload-handler button',panel)
      .filter(n=>enabled(n) && /^(点击)?本地上传$/.test(label(n)));
    return matches.length===1 ? matches[0] : null;
  }

  function selection(el) {
    const text=(el.innerText || el.textContent || el.getAttribute('aria-label') || '')
      .replace(/[\s\u200b\ufeff]/g,'').replace(/（/g,'(').replace(/）/g,')').replace(/／/g,'/');
    if (!text && el.matches(marker)) return 'plain';
    const match=/^(确定|确认|完成)(?:\((\d+(?:\/\d+)?)张?\)|(\d+(?:\/\d+)?)张?)?$/.exec(text);
    if (!match) return null;
    const count=match[2] || match[3];
    return !count ? 'plain' : count==='1' || count==='1/1' ? 'single' : 'wrong-count';
  }

  function inspect(panel) {
    // A drawer can have several toolbars. Never match the main publish
    // button, a general confirmation in another modal or an image tile.
    const imagePanel=panel.matches(uploadRoot) || find(uploadRoot,panel).length>0;
    const buttons=uniqueOuter(find('button,[role=button],'+marker+',.confirm-btns .byte-btn',panel)
      .filter(el=>!el.closest('[contenteditable=true],.pic-select-image-item') &&
        (el.matches(marker) || el.closest(footer) || (imagePanel && (el.matches('.byte-btn-primary') ||
          (el.matches('button') && !el.closest('[role=tab],.byte-tabs-header,.upload-handler'))))) && selection(el)));
    const button=buttons.length===1 ? buttons[0] : null;
    const images=find('.img-wrap img,.pic-select-image-item img,.upload-image-panel .byte-upload-list-item img',panel);
    const ready=images.filter(img=>img.complete && img.naturalWidth>0);
    const busy=find('.byte-spin-loading,.byte-upload-loading,[aria-busy=true],.upload-image-panel [role=progressbar]',panel)
      .some(n=>n.getAttribute('aria-valuenow')!=='100');
    const error=find('.pic-select-image-item .size-err',panel).length ? 'size' :
      find('.byte-upload-error,.pic-select-image-item .error,.byte-upload-list-item-error',panel).length ? 'upload' : null;
    const active=!!button && enabled(button) && !button.closest('[disabled],[aria-disabled=true],.byte-btn-disabled,.byte-btn-loading') &&
      getComputedStyle(button).pointerEvents!=='none';
    // Only this fixed set of flags and counters is safe to export. Never
    // include image URLs, filenames, raw messages or DOM in a report.
    const summary={buttons:buttons.length,selection:button?selection(button):null,enabled:active,
      previews:images.length,loaded:ready.length,busy,error};
    return {buttons,button,images,summary};
  }
  return {panels,localInput,localButton,selection,inspect};
}
module.exports={createToutiaoUpload};
