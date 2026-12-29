'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {parse} = require('../src/publishing/schedule');
const {ORIGIN} = require('../src/publishing/plan');
const {sentTime,inspectReceipt,watchReceipt} = require('../src/publishing/publish-receipt');

const at=parse('2028-01-01T12:00');
const url=ORIGIN+'/pcui/article/publish?type=news&callback=bjhpublish';
const form={method:'POST',url,headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'},
  postData:'article_id=PRIVATE&timer_time='+at/1000+'&content=PRIVATE'};
const ok='bjhpublish({"errno":0,"ret":{"article_id":"abc"}});';

test('only an exact time on this publish form can supply a missing response time',()=>{
  assert.equal(sentTime(form,at),'matched');
  assert.equal(sentTime({...form,postData:'timer_time=2028-01-01+12%3A00%3A00'},at),'matched');
  assert.equal(sentTime(form,at+60000),'different');
  for (const postData of ['content=timer_time%3D'+at/1000,'title=timer_time='+at/1000,'publish_time='+at]) {
    assert.equal(sentTime({...form,postData},at),'unknown');
  }
  for (const postData of ['timer_time=%bad','timer_time=0',form.postData+'&timer_time=1','timer_time=']) {
    assert.equal(sentTime({...form,postData},at),'different');
  }
  assert.equal(sentTime({...form,headers:{'content-type':'text/plain'}},at),'unknown');
  assert.equal(inspectReceipt(ok,at).state,'no-time');
  assert.equal(inspectReceipt(ok,at,'matched').state,'form-confirmed');
});

test('a response with timer_time can confirm a schedule, conflicting fields or failures always win',()=>{
  for (const value of [at,at/1000,String(at/1000),'2028-01-01 12:00:00']) {
    assert.equal(inspectReceipt(JSON.stringify({errno:'0',ret:{timer_time:value}}),at).state,'confirmed');
  }
  for (const message of [
    {errno:0,code:1},{errno:0,ret:{timer_time:0}},{errno:0,ret:{timer_time:at},data:{schedule_time:at+60000}},
    {errno:0,ret:{timer_time:at,success:false}},{errno:0,data:{status:'draft'}},{code:0,is_scheduled:false},
    {errno:0,ret:{timer_time:'broken'}},{errno:0,ret:{status:'published'}},{errno:null},{errno:false},
    {},{ret:{timer_time:at}}
  ]) assert.ok(!inspectReceipt(JSON.stringify(message),at,'matched').receipt);
  assert.ok(!inspectReceipt('bjhpublish({"errno":0});alert(1)',at,'matched').receipt);
  assert.ok(!inspectReceipt(ok,at,'different').receipt);
});

function worker(prefix,body=ok) {
  const dev=new EventEmitter();
  let calls=0;
  dev.attach=()=>{};
  dev.isAttached=()=>true;
  dev.detach=()=>{};
  dev.sendCommand=async name=>{
    if (name==='Network.enable') return {};
    calls++;
    if (name==='Network.streamResourceContent' && prefix!==null)
      return {bufferedData:Buffer.from(prefix).toString('base64')};
    if (name==='Network.getResponseBody') return {body};
    throw new Error('not available');
  };
  const send=(event,details={},requestId='mock')=>dev.emit('message',{},'Network.'+event,{requestId,...details});
  return {wc:{debugger:dev,isDestroyed:()=>false},send,calls:()=>calls};
}

test('a redirect without loadingFinished keeps a split, same-request JSONP receipt and no sensitive fields',async()=>{
  const {wc,send,calls}=worker(ok.slice(0,15));
  const stream=await watchReceipt(wc,at);
  send('requestWillBeSent',{request:form});
  stream.arm();
  for (const wrong of [{...form,method:'GET'},{...form,url:ORIGIN+'/pcui/article/save'},
    {...form,url:url.replace('news','video')},{...form,url:'https://example.com/pcui/article/publish'}])
    send('requestWillBeSent',{request:wrong});
  assert.equal(calls(),0);
  send('requestWillBeSent',{request:form});
  send('responseReceived',{response:{url,status:200}});
  send('dataReceived',{data:Buffer.from(ok.slice(15)).toString('base64')},'other');
  await Promise.resolve();
  assert.equal(stream.summary.api,'reading');
  send('dataReceived',{data:Buffer.from(ok.slice(15)).toString('base64')});
  assert.match((await stream.received).receipt,/abc/);
  assert.deepEqual(stream.summary,{form:'matched',api:'form-confirmed'});
  stream.close();
  assert.equal(wc.debugger.listenerCount('message'),0);
});

test('without streaming support the completed response still works and HTTP 200 alone never counts',async()=>{
  const {wc,send}=worker(null);
  const observer=await watchReceipt(wc,at);
  observer.arm();
  send('requestWillBeSent',{request:form});
  send('responseReceived',{response:{url,status:200}});
  await Promise.resolve();
  assert.equal(observer.summary.api,'reading');
  send('loadingFinished');
  assert.match((await observer.received).receipt,/abc/);
  observer.close();
});
