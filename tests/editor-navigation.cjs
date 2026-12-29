'use strict';

// Reproduce the original loadURL ERR_ABORTED with real Chromium documents.
// Everything, including redirects and the publish endpoint, stays in memory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { ProfileStore } = require('../src/profile-store');
const { partition } = require('../src/publishing/editor-session');
const { EDITOR_URL } = require('../src/publishing/plan');

const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(),'qiye-load-'));
const profile = new ProfileStore(directory).create({ name:'PRIVATE_PROFILE', platformId:'baijiahao' });
const editor = `<div class="article-title"><textarea></textarea></div>
  <div class="article-editor" contenteditable="true"></div>
  <button data-testid="publish-btn" onclick="post()">发布</button>`;
const script = `<script>
  async function post() {
    const title=document.querySelector('textarea').value;
    const body=document.querySelector('.article-editor').innerText;
    await fetch('/pcui/article/publish',{method:'POST',body:JSON.stringify({title,body})});
    document.body.insertAdjacentHTML('beforeend','<div role="alert">发布成功</div>');
  }
</script>`;

async function run() {
  const app = await _electron.launch({ chromiumSandbox: true, args: [path.join(root, 'tests/electron-launch.cjs')],
    cwd:root, env:{...process.env,QIYE_DATA_DIR:directory} });
  try {
    await app.evaluate(({session,app},{worker,url,editor,script})=>{
      const temp=session.fromPartition(worker,{cache:false});
      app.on('web-contents-created',(_e,wc)=>{
        if (wc.session === temp) {
          globalThis.scenario.windows++;
          wc.on('did-fail-load',(_e,code,_message,_url,main)=>{
            if (main && code===-3) globalThis.scenario.aborts++;
          });
        }
      });
      const html=(text,status=200)=>new Response('<!doctype html><meta charset="utf-8"><body>'+text,
        {status,headers:{'Content-Type':'text/html;charset=UTF-8'}});
      temp.protocol.handle('https',async req=>{
        const test=globalThis.scenario;
        const name=test.name;
        if (req.method==='POST') {
          test.posts.push(JSON.parse(await req.text()));
          return new Response('{"errno":0,"ret":{"article_id":"mock"}}');
        }
        if (req.url.endsWith('/slow')) {
          await new Promise(resolve=>setTimeout(resolve,750));
          return html('');
        }
        if (!req.url.startsWith(url)) return html('unrelated');
        const n=++test.opens;
        if (name==='reset' && n===1) return html('<img src="/slow"><script>location.reload()</script>');
        if (name==='replace' && n===1) return html('<img src="/slow"><script>location.replace(location.href+"&from=PRIVATE_TOKEN")</script>');
        if (name==='late' && n===1) return html('<script>setTimeout(()=>location.reload(),350)</script>');
        if (['reset','replace','late'].includes(name)) {
          return html(script+'<script>setTimeout(()=>document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(editor)+'),650)</script>');
        }
        if ((name==='gateway' && n===1) || name==='unavailable') return html('temporarily offline',503);
        if (name==='denied') return html(editor+script,403);
        if (name==='auth') return Response.redirect('https://login.invalid/?id=PRIVATE_TOKEN',302);
        if (name==='draft') return html('<script>location.replace(location.href+"&article_id=PRIVATE_DRAFT")</script>'+editor);
        if (name==='loop') return html('<script>location.reload()</script>');
        if (name==='redirect' && n===1) return Response.redirect(url+'&from=PRIVATE_TOKEN',302);
        if (name==='redirect') return html('<div class="pass-login-pop">登录</div>');
        if (name==='during-write') return html(editor+script+'<script>document.querySelector("textarea").oninput=()=>location.reload()</script>');
        if (name==='cancel') return html('waiting for editor');
        return html(editor+script);
      });
    },{worker:partition(profile.id),url:EDITOR_URL,editor,script});
    let page;
    for (let i=0;i<200&&!page;i++) {
      page=app.windows().find(p=>p.url().endsWith('/renderer/index.html'));
      if (!page) await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.ok(page);
    await page.waitForSelector('#publishing-navigation');
    const studio=(cmd,input)=>page.evaluate(([cmd,input])=>window.browserAPI.studio(cmd,input),[cmd,input]);
    const current=()=>app.evaluate(()=>globalThis.scenario);
    async function check(name,state,opens,windows) {
      await app.evaluate((_,name)=>{globalThis.scenario={name,opens:0,windows:0,aborts:0,posts:[]};},name);
      const article={title:'测试-'+name,body:'PRIVATE_BODY',kind:'article'};
      const [id]=await studio('save',[article]);
      const {id:batch}=await studio('preview',{articles:[{id,revision:1}],accounts:[profile.id],mode:'round'});
      await studio('confirm',batch);
      let job;
      for (let i=0;i<160;i++) {
        [job]=(await studio('jobs',{batch})).rows;
        if (!['preparing','queued','submitting'].includes(job.state)) break;
        if (name==='cancel' && (await current()).opens) await studio('control',{batch,action:'cancel'});
        await page.waitForTimeout(100);
      }
      const result=await current();
      assert.equal(job.state,state,JSON.stringify({name,job,result}));
      assert.equal(result.windows,windows,name);
      if (opens!==null) assert.equal(result.opens,opens,name);
      assert.deepEqual(result.posts,state==='submitted'?[{title:article.title,body:article.body}]:[],name);
      if (name==='reset' || name==='replace') assert.ok(result.aborts>0,name);
      if (state==='blocked') {
        const report=await studio('report',job.id);
        assert.doesNotMatch(JSON.stringify(report),/PRIVATE_|https?:|article_id=/);
        assert.equal(report.editorAttempt,windows);
        if (name==='unavailable') {
          await page.click('#publishing-navigation');
          await page.click('[data-do="mode"][data-id="history"]');
          await page.click('[data-do="pv-more"][data-id="'+batch+'"]');
          await page.click('[data-do="report"]');
          const dialog = await page.locator('#qs-dialog').innerText();
          assert.match(dialog,/首次加载失败/);
          assert.match(dialog,/HTTP 503/);
          assert.doesNotMatch(dialog,/旧稿|未识别文章标题框/);
          await page.locator('#qs-dialog [data-do="dismiss"]').last().click();
        }
        await studio('control',{batch,id:job.id,action:'skip'});
        return report;
      }
    }
    for (const name of ['reset','replace','late']) await check(name,'submitted',2,1);
    await check('gateway','submitted',2,2);
    const failure=await check('unavailable','blocked',2,2);
    assert.equal(failure.reopenReason,'load');
    assert.equal(failure.previousNavigation.httpStatus,503);
    assert.equal(failure.navigation.httpStatus,503);
    assert.deepEqual(failure.actions,[]);
    assert.equal((await check('denied','blocked',1,1)).navigation.httpStatus,403);
    for (const name of ['auth','draft']) {
      const blocked=await check(name,'blocked',1,1);
      assert.equal(blocked.navigation.outcome,'not-editor');
      assert.equal(blocked.phase,'navigation');
    }
    const login=await check('redirect','blocked',2,1);
    assert.equal(login.page.match,'login');
    assert.equal(login.navigation.redirects,1);
    assert.equal((await check('loop','blocked',null,1)).navigation.outcome,'loop');
    const during=await check('during-write','blocked',null,1);
    assert.equal(during.phase,'prepare');
    assert.equal(during.navigation.interruptedWhilePreparing,true);
    assert.equal(during.navigation.outcome,'ready');
    assert.ok(during.navigation.editorReadyMs>=during.navigation.loadMs+850);
    await check('cancel','cancelled',1,1);
    console.log('Editor navigation: Chromium reloads, delayed editors, one retry, guarded redirects, cancellation and no write replay passed.');
  } finally { await app.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;})
  .finally(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
