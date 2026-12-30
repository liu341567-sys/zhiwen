'use strict';

const { ORIGIN } = require('./plan');
const timing = require('./schedule');

const timeFields = ['timer_time','schedule_time','scheduled_at','timer_publish_time','timed_publish_time'];
function sameTime(value, at) {
  if (typeof value!=='string' && typeof value!=='number') return false;
  const s=String(value).trim();
  if (/^\d{10}(\d{3})?$/.test(s)) return Number(s)*(s.length===10 ? 1000 : 1)===at;
  try { return timing.parse(s.replace(' ','T').replace(/(\d\d:\d\d):00$/,'$1'))===at; }
  catch { return false; }
}

// Only use timer fields already present in the exact publish POST's form.
// Never ask for a body, decode unrelated fields, or keep the values.
function sentTime(request,at,includePublishTime=false) {
  if (at==null || !request.postData) return 'unknown';
  const type=request.headers?.['Content-Type'] ?? request.headers?.['content-type'] ?? '';
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(type)) return 'unknown';
  let found=false;
  for (const match of request.postData.matchAll(/(?:^|&)(timer_time|schedule_time|scheduled_at|timer_publish_time|timed_publish_time|publish_time)=([^&]*)/g)) {
    if (match[1]==='publish_time' && !includePublishTime) continue;
    if (match[2].length>100) return 'different';
    try {
      if (!sameTime(decodeURIComponent(match[2].replace(/\+/g,' ')),at)) return 'different';
    } catch { return 'different'; }
    found=true;
  }
  return found?'matched':'unknown';
}

function verifyTimer(records,at,sent) {
  let state='accepted';
  if (at!==null) {
    if (sent==='different') return 'conflict';
    const values=[];
    for (const info of records) {
      if ([false,0,'0','false'].includes(info.is_scheduled) || [false,0,'0','false'].includes(info.timer_status) ||
          /^(published|immediate|publish)$/i.test(info.status)) return 'conflict';
      for (const key of timeFields) if (Object.hasOwn(info,key)) values.push(info[key]);
      if (([true,1,'1'].includes(info.timer_status) || [true,1,'1'].includes(info.is_scheduled) || info.status==='scheduled') && info.publish_time!=null)
        values.push(info.publish_time);
    }
    if (values.some(value=>!sameTime(value,at))) return 'conflict';
    if (!values.length && sent!=='matched') return 'no-time';
    state=values.length?'confirmed':'form-confirmed';
  }
  return state;
}

function inspectReceipt(raw,at=null,sent='unknown') {
  if (typeof raw!=='string' || raw.length>256000) return {state:'unreadable'};
  let result;
  try {
    const json=raw.trim().match(/^bjhpublish\s*\(([\s\S]*)\)\s*;?$/)?.[1] || raw;
    result=JSON.parse(json);
  } catch { return {state:'unreadable'}; }
  if (!result || typeof result!=='object') return {state:'unreadable'};
  const codes=['errno','code'].filter(key=>Object.hasOwn(result,key));
  if (!codes.length) return {state:'unreadable'};
  if (codes.some(key=>![0,'0'].includes(result[key]))) return {state:'rejected'};
  const records=[result,result.ret,result.data].filter(v=>v && typeof v==='object');
  if (records.some(info=>[false,0,'0','false'].includes(info.success) ||
      /^(fail(ed|ure)?|error|cancel(l)?ed|draft|rejected)$/i.test(info.status))) return {state:'rejected'};
  const state=verifyTimer(records,at,sent);
  if (state==='conflict' || state==='no-time') return {state};
  const id=result.ret?.article_id ?? result.data?.article_id;
  return {state,receipt:(typeof id==='string' || Number.isSafeInteger(id)) && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
    ? '百家号稿件 '+id : '百家号发布接口已接收'};
}

function readReceipt(raw,scheduledAt=null,conflict=()=>null) {
  const result=inspectReceipt(raw,scheduledAt);
  if (scheduledAt!=null && ['conflict','rejected'].includes(result.state)) return conflict();
  return result.receipt || null;
}

function isPublish(raw) {
  try {
    const url=new URL(raw);
    return url.origin===ORIGIN && url.pathname==='/pcui/article/publish' &&
      url.searchParams.getAll('type').every(type=>type==='news');
  } catch { return false; }
}

// The request and response must share a Chromium request id in this hidden
// window after the durable submitting marker. A redirect is never a receipt.
async function watchReceipt(wc,scheduledAt, { match=isPublish, acceptPost=()=>true, parse=inspectReceipt, includePublishTime=false }={}) {
  const dev=wc.debugger;
  const requests=new Map();
  const summary={api:'none',form:'unknown'};
  let armed=false, resolve;
  const received=new Promise(r=>{resolve=r;});
  function finish(result) {
    if (!armed) return;
    summary.api=result.state;
    if (result.receipt) resolve({receipt:result.receipt});
    else if (['conflict','rejected'].includes(result.state)) resolve({conflict:true});
  }
  function accept(item,raw) {
    if (!armed || !item.ok || item.done) return;
    const result=parse(raw,scheduledAt,item.sent);
    if (result.state==='unreadable') return; // Possibly a partial JSONP frame.
    item.done=true;
    item.parts=[];
    finish(result);
  }
  // A success redirect may discard the editor before loadingFinished. Subscribe
  // at request start. Chromium returns the prefix separately from later chunks.
  function append(item,encoded,prefix=false) {
    if (!armed || item.done || item.oversize) return;
    if (encoded) {
      const part=Buffer.from(encoded,'base64');
      item.size+=part.length;
      if (item.size>256000) { item.oversize=true; item.parts=[]; return; }
      if (prefix) item.parts.unshift(part);
      else item.parts.push(part);
    }
    if (prefix) item.ready=true;
    if (item.ok && item.ready && item.size) accept(item,Buffer.concat(item.parts).toString('utf8'));
  }
  function listener(_event,method,data) {
    if (!armed) return;
    const id=data.requestId;
    if (method==='Network.requestWillBeSent') {
      if (requests.has(id)) requests.get(id).done=true;
      requests.delete(id);
      if (data.request.method!=='POST' || !match(data.request.url) || !acceptPost(data.request,scheduledAt)) return;
      const sent=sentTime(data.request,scheduledAt,includePublishTime);
      summary.form=sent;
      summary.api='pending';
      if (sent==='different') return finish({state:'conflict'});
      const item={sent,ok:false,parts:[],size:0};
      requests.set(id,item);
      dev.sendCommand('Network.streamResourceContent',{requestId:id})
        .then(({bufferedData})=>append(item,bufferedData,true))
        .catch(()=>{}); // Completed responses still use getResponseBody below.
      return;
    }
    const item=requests.get(id);
    if (!item || item.done) return;
    if (method==='Network.responseReceived') {
      item.ok=match(data.response.url) && data.response.status===200;
      summary.api=item.ok?'reading':'http';
      if (item.ok) append(item);
    } else if (method==='Network.dataReceived' && data.data) {
      append(item,data.data);
    } else if (method==='Network.loadingFailed') {
      item.done=true;
      requests.delete(id);
      summary.api='interrupted';
    } else if (method==='Network.loadingFinished' && item.ok) {
      dev.sendCommand('Network.getResponseBody',{requestId:id}).then(({body,base64Encoded})=>{
        accept(item,base64Encoded ? Buffer.from(body,'base64').toString('utf8') : body);
      }).catch(()=>{}).finally(()=>{ if (!item.done && armed) summary.api='unreadable'; });
    }
  }
  try {
    dev.attach();
    dev.on('message',listener);
    // Keep the response readable even if Chromium changes renderer on success.
    await dev.sendCommand('Network.enable',{enableDurableMessages:true,maxTotalBufferSize:4194304,
      maxResourceBufferSize:524288}).catch(()=>dev.sendCommand('Network.enable'));
  } catch { summary.api='unavailable'; }
  return {received,summary,arm(){armed=true;},close(){
    armed=false;
    dev.removeListener('message',listener);
    if (!wc.isDestroyed() && dev.isAttached()) dev.detach();
  }};
}

module.exports={readReceipt,watchReceipt,inspectReceipt,sentTime,verifyTimer};
