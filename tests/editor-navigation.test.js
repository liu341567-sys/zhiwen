'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { EDITOR_URL } = require('../src/publishing/plan');
const { waitForEditor, retryable } = require('../src/publishing/editor-navigation');

function setup(t, probe) {
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const wc = new EventEmitter();
  const controller = new AbortController();
  const navigation = {};
  const start = () => wc.emit('did-start-navigation',{url:EDITOR_URL,isMainFrame:true,isSameDocument:false});
  const commit = () => {
    wc.emit('did-navigate',{},EDITOR_URL,200);
    wc.emit('did-finish-load');
  };
  wc.getURL = () => EDITOR_URL;
  wc.isLoadingMainFrame = () => false;
  wc.loadURL = () => {
    start();
    return Promise.reject(Object.assign(new Error('PRIVATE_URL'),{errno:-3,code:'ERR_ABORTED'}));
  };
  const result = waitForEditor(wc,EDITOR_URL,probe,controller.signal,navigation);
  t.after(()=>assert.deepEqual(wc.eventNames(),[]));
  return {wc,start,commit,navigation,result,controller};
}

test('an aborted load with a plausible URL never authorizes writing by itself', async t=>{
  const {wc,result,navigation} = setup(t,()=>assert.fail('must wait for a main frame commit'));
  await Promise.resolve();
  wc.emit('did-finish-load');
  wc.emit('did-fail-load',{},-101,'private','private',false);
  t.mock.timers.tick(35000);
  await assert.rejects(result,/加载超时/);
  assert.equal(navigation.lastNetError,-3);
  assert.equal(navigation.editorReadyMs,null);
  assert.ok(retryable(navigation));
  assert.doesNotMatch(JSON.stringify(navigation),/private/i);
});

test('a stale ready probe cannot release a replacement document or restart the deadline', async t=>{
  const first=Promise.withResolvers();
  const {start,commit,result,navigation}=setup(t,()=>first.promise);
  commit();
  t.mock.timers.tick(20000);
  start();
  first.resolve({reason:'ready'});
  await Promise.resolve();
  t.mock.timers.tick(5000);
  await assert.rejects(result,/加载超时/);
  assert.equal(navigation.reloads,1);
  assert.equal(navigation.editorReadyMs,null);
});

test('an unsafe in-page change or abort terminates a pending editor probe', async t=>{
  for (const action of ['cancel','draft']) {
    await t.test(action,async t=>{
      const {wc,controller,commit,result,navigation}=setup(t,()=>new Promise(()=>{}));
      commit();
      if (action==='cancel') controller.abort();
      else wc.emit('did-navigate-in-page',{},EDITOR_URL+'&article_id=PRIVATE',true);
      await assert.rejects(result,/执行已中断|未进入新建文章页/);
      assert.equal(retryable(navigation),false);
      assert.doesNotMatch(JSON.stringify(navigation),/PRIVATE/);
    });
  }
});

test('only transient navigation failures qualify for another clean window',()=>{
  for(const code of [-7,-21,-100,-101,-118,-324]) assert.ok(retryable({outcome:'network',lastNetError:code}));
  for(const code of [-3,-2,-20,-105,-202]) assert.equal(retryable({outcome:'network',lastNetError:code}),false);
  for(const outcome of ['ready','not-editor','login','loop','missing-fields','cancelled','unavailable']) {
    assert.equal(retryable({outcome,lastNetError:-101,httpStatus:503}),false);
  }
  for(const status of [401,403,429,500,502,503,504]) {
    assert.equal(retryable({outcome:'http',httpStatus:status}),[502,503,504].includes(status));
  }
});
