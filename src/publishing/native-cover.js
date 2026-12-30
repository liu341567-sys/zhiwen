'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Runs in the isolated world. Suspend the original writer at the file step;
// resuming it must not fill, upload or submit the article a second time.
function startWithCover(prepare,...args) {
  let notify;
  const requested=new Promise(resolve=>{notify=resolve;});
  const result=prepare(...args,activate=>new Promise(resolve=>{
    globalThis.qiyeChooseCover=activate;
    globalThis.qiyeFinishCover=mode=>{
      delete globalThis.qiyeChooseCover;
      delete globalThis.qiyeFinishCover;
      resolve(mode);
      return result;
    };
    notify({needsCoverFile:true});
  }));
  return Promise.race([result,requested]);
}

// Only the hidden publishing window can receive the reviewed JPEG. Its page
// cannot specify a path or access the bridge. Do not attach to an account tab.
async function chooseCover(wc,url,bytes,signal,cleanup) {
  const dev=wc.debugger;
  const token=randomUUID();
  const guard=()=>{
    signal.throwIfAborted();
    if (wc.isDestroyed() || wc.getURL()!==url || wc.isLoadingMainFrame()) throw new Error('上传封面时页面已变化。');
  };
  const run=(code,gesture=false)=>wc.executeJavaScriptInIsolatedWorld(1002,[{code}],gesture);
  const events=[];
  const onEvent=(_,method,event)=>{if (method==='Page.fileChooserOpened') events.push(event);};
  let mode,attached=false;
  try {
    guard();
    dev.attach();
    attached=true;
    dev.on('message',onEvent);
    await dev.sendCommand('Page.enable');
    const {frameTree}=await dev.sendCommand('Page.getFrameTree');
    await dev.sendCommand('Page.setInterceptFileChooserDialog',{enabled:true});
    guard();
    const trigger=await run('globalThis.qiyeChooseCover("'+token+'")',true);
    if (!trigger) return null;
    if (trigger==='button') {
      for (let i=0;i<60 && !events.length;i++) {
        await new Promise(resolve=>setTimeout(resolve,60));
        guard();
        if (i>=19 && i%5===0 && await run('globalThis.qiyeCoverReady("probe")')) break;
      }
    }
    guard();
    let node;
    if (events.length) {
      const [event]=events;
      if (trigger!=='button' || events.length!==1 || !event.backendNodeId || event.frameId!==frameTree.frame.id) return null;
      node={backendNodeId:event.backendNodeId};
      mode='chooser';
    } else {
      // Some drawers bind a permanent file input without opening a picker.
      // The isolated writer marks only its own freshly verified local input.
      if (!await run('globalThis.qiyeCoverReady()')) return null;
      const {root}=await dev.sendCommand('DOM.getDocument',{depth:0});
      const {nodeIds}=await dev.sendCommand('DOM.querySelectorAll',{nodeId:root.nodeId,
        selector:'input[type=file][data-qiye-cover="'+token+'"]'});
      if (nodeIds.length!==1 || events.length) return null;
      node={nodeId:nodeIds[0]};
      mode='input';
    }
    const ready=await run('globalThis.qiyeCoverReady('+JSON.stringify(mode)+')');
    if (!ready || events.length!==(mode==='chooser'?1:0)) return null;
    const {node:info}=await dev.sendCommand('DOM.describeNode',node);
    const attrs=info.attributes || [];
    const attributes=new Map();
    for (let i=0;i<attrs.length;i+=2) attributes.set(attrs[i],attrs[i+1]);
    if (info.localName!=='input' || attributes.get('type')?.toLowerCase()!=='file' || attributes.has('disabled') ||
        attributes.has('webkitdirectory') || (attributes.get('accept') && !/image|jpeg|jpg/i.test(attributes.get('accept')))) return null;
    if (ready==='marked' && attributes.get('data-qiye-cover')!==token) return null;
    guard();
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qiye-cover-'));
    cleanup.push(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
    const file=path.join(dir,'cover.jpg');
    fs.writeFileSync(file,bytes,{mode:0o600,flag:'wx'});
    await dev.sendCommand('DOM.setFileInputFiles',{...node,files:[file]});
    return mode;
  } catch {
    // Never return an exception containing the temporary path to the UI.
    return null;
  } finally {
    dev.removeListener('message',onEvent);
    if (attached && !wc.isDestroyed() && dev.isAttached()) dev.detach();
  }
}
module.exports={startWithCover,chooseCover};
