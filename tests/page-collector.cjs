'use strict';

// Everything in this test, including editors, sessions and save paths, is
// local and disposable. Neither the userscript nor the app contacts a site.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require('playwright-core');
const { ProfileStore, partitionFor } = require('../src/profile-store');
const { EDITOR_URL } = require('../src/publishing/plan');
const { userScript, inspectorCode } = require('../src/publishing/page-scripts');

const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(),'qiye-page-'));
const account = new ProfileStore(directory).create({name:'PRIVATE_PROFILE',platformId:'baijiahao'});
const sample = `<!doctype html><meta charset="UTF-8">
  <style>body{margin:24px;width:330px} [contenteditable]{border:1px solid #ddd;min-height:32px} iframe{height:170px} </style>
  <p>PRIVATE_PROFILE · PRIVATE_DISPLAY_NAME</p>
  <div data-testid="news-title-input"><div role="textbox" data-lexical-editor="true" contenteditable="true"
    id="PRIVATE_ID" class="FeEditorApp PRIVATE_CLASS" data-extra="PRIVATE_DATA"></div></div>
  <iframe id="ueditor_0" srcdoc="<body contenteditable='true'></body>"></iframe>
  <div id="bjhNewsCover"><div id="upload" aria-label="PRIVATE_ARIA">选择封面</div></div>
  <label><input id="PRIVATE_AI" type="checkbox">采用AI生成内容</label>
  <div role="dialog" id="cover-choice" hidden>
    <div class="cheetah-upload-select"><span><input type="file" hidden></span>点击本地上传</div>
    <button id="cover-save" class="cheetah-btn-primary">确定 (1)</button>
  </div>
  <div class="editor-component-operator"><button id="timing" data-testid="schedule-btn" onclick="document.getElementById('schedule').hidden=false"><span>定时发布</span></button></div>
  <div class="cheetah-modal" role="dialog" id="schedule" hidden>定时发文
    <input id="select-date" type="date"><input type="time">
    <div class="cheetah-select-selector" onclick="document.querySelector('.cheetah-select-dropdown').hidden=false">选择小时</div>
    <button id="submit-time" onclick="window.posted=true"><span>定时发布</span></button>
    <button id="ok-time" onclick="window.posted=true">确定</button>
    <button id="close-time" onclick="document.getElementById('schedule').hidden=true">取消</button>
  </div>
  <div class="cheetah-select-dropdown" hidden><div class="cheetah-select-item-option" onclick="window.picked=true">PRIVATE_OPTION</div></div>
  <button id="submit" data-testid="publish-btn" onclick="window.posted=true">立即发布</button>
  <input type="hidden" name="token" value="PRIVATE_TOKEN">
  <input type="password" hidden value="PRIVATE_PASSWORD">
  <input placeholder="PRIVATE_HINT" data-account="PRIVATE_TOKEN">
  <div contenteditable="true" hidden>PRIVATE_HIDDEN</div>`;
const until = async fn => {
  const end = Date.now()+12000;
  do {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve=>setTimeout(resolve,100));
  } while (Date.now()<end);
  throw new Error('Timed out waiting for collector');
};

// Use Chromium's accessibility-independent test interface to click real
// controls in our closed shadow root. The page has no privileged API.
async function panel(page) {
  await page.locator('#qiye-collector-host').waitFor({state:'attached',timeout:12000});
  const client = await page.context().newCDPSession(page);
  const {root} = await client.send('DOM.getDocument',{depth:-1,pierce:true});
  const host = await client.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#qiye-collector-host'});
  const {node} = await client.send('DOM.describeNode',{nodeId:host.nodeId,depth:1,pierce:true});
  const get = async selector => (await client.send('DOM.querySelector',{nodeId:node.shadowRoots[0].nodeId,selector})).nodeId;
  async function click(id) {
    const nodeId = await get('#' + id);
    await client.send('DOM.scrollIntoViewIfNeeded',{nodeId});
    const {model:{content}} = await client.send('DOM.getBoxModel',{nodeId});
    await page.mouse.click((content[0]+content[4])/2,(content[1]+content[5])/2);
  }
  async function report() {
    const {object} = await client.send('DOM.resolveNode',{nodeId:await get('#preview')});
    const {result} = await client.send('Runtime.callFunctionOn',{objectId:object.objectId,
      functionDeclaration:'function(){ return this.value; }',returnByValue:true});
    assert.doesNotMatch(result.value,/PRIVATE_|baijiahao\.baidu|\.jpg|账户密码|https?:|cookie|credential|authToken/i);
    return JSON.parse(result.value);
  }
  return {click,report};
}
async function run() {
  const app = await _electron.launch({ chromiumSandbox: true, args: [path.join(root, 'tests/electron-launch.cjs')],
    cwd:root,env:{...process.env,QIYE_DATA_DIR:directory} });
  try {
    await app.evaluate(async ({session},{partition,url,html})=>{
      const own = session.fromPartition(partition);
      await own.cookies.set({url,name:'PRIVATE_COOKIE',value:'PRIVATE_VALUE'});
      own.protocol.handle('https',request=>new Response(request.url.startsWith(url) ? html : '<p>Login fixture</p>',
        {headers:{'Content-Type':'text/html;charset=UTF-8'}}));
    },{partition:partitionFor(account.id),url:EDITOR_URL,html:sample});
    const shell = await until(()=>app.windows().find(w=>w.url().endsWith('/renderer/index.html')));
    shell.setDefaultTimeout(12000);
    await shell.click('#publishing-navigation');
    await shell.waitForSelector('#qs-list .qs-empty');
    await shell.click('[data-do=collector]');
    await shell.click('[data-do=collect]');
    const page = await until(()=>app.windows().find(w=>w.url()===EDITOR_URL));
    assert.equal(await page.evaluate(()=>typeof window.browserAPI),'undefined');
    assert.equal(await page.evaluate(()=>document.cookie),'PRIVATE_COOKIE=PRIVATE_VALUE');
    const tools = await panel(page);
    await tools.click('record');
    await page.locator('[role=textbox]').click();
    await page.keyboard.insertText('PRIVATE_TITLE');
    await page.frameLocator('iframe').locator('body').click();
    await page.keyboard.insertText('PRIVATE_BODY');
    await page.check('#PRIVATE_AI');
    await page.locator('#upload').click();
    await page.evaluate(()=>document.getElementById('cover-choice').hidden=false);
    await page.locator('#cover-save').click();
    await tools.click('record');
    const report = await tools.report();
    assert.equal(report.source,'window');
    assert.equal(report.page.match,'ready');
    assert.ok(report.actions.some(x=>x.type==='input' && x.target.role==='title'));
    assert.ok(report.actions.some(x=>x.type==='input' && x.target.role==='body' && x.target.frame==='#ueditor_0'));
    assert.ok(report.actions.some(x=>x.type==='click' && x.target.role==='cover'));
    assert.ok(report.actions.some(x=>x.type==='change' && x.target.role==='ai-declaration'));
    assert.equal(report.page.controls.filter(c=>c.role==='ai-declaration').length,1);
    assert.doesNotMatch(JSON.stringify(report),/PRIVATE_AI|采用AI生成内容/);
    assert.ok(report.actions.some(x=>x.target.role==='cover-confirm' && x.target.selection==='single'));
    assert.deepEqual(report.initial.fields,{title:'empty',body:'empty'});
    assert.deepEqual(report.page.fields,{title:'text',body:'text'});
    assert.deepEqual(report.page.coverConfirmations,['single']);
    assert.ok(report.page.controls.find(c=>c.role==='body').selector);
    const file = path.join(directory,'page.json');
    await app.evaluate(({dialog},file)=>{
      dialog.showSaveDialog=async()=>({canceled:false,filePath:file});
    },file);
    await tools.click('save');
    await until(()=>fs.existsSync(file) && fs.statSync(file).size>20);
    assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),report);
    await page.evaluate(()=>document.getElementById('cover-choice').hidden=true);
    for(const recording of [false,true]) {
      if(recording) await tools.click('record');
      await page.click('#timing span');
      assert.ok(await page.isVisible('#schedule'));
      await page.fill('#select-date','2031-03-21');
      await page.click('.cheetah-select-selector');
      await page.click('.cheetah-select-item-option');
      assert.equal(await page.evaluate(()=>window.picked),true);
      await page.click('#submit-time span');
      if (recording) {
        const captured=await tools.report();
        assert.equal(captured.endReason,'submit-blocked');
        assert.ok(captured.actions.some(a=>a.target.role==='schedule-open'));
        assert.ok(captured.actions.some(a=>a.target.role==='schedule-option'));
        assert.ok(captured.page.scheduleControls.length>=4);
        assert.doesNotMatch(JSON.stringify(captured),/2031-03/);
      }
      await page.click('#ok-time');
      await page.click('#close-time');
      assert.equal(await page.isVisible('#schedule'),false);
    }
    await page.locator('#submit').click();
    assert.equal(await page.evaluate(()=>Boolean(window.posted)),false);
    assert.equal((await shell.evaluate(()=>window.browserAPI.studio('batches'))).batches.length,0);
    await page.close();

    // Independently install the portable script on a normal fixture tab.
    await shell.evaluate(id => window.browserAPI.openProfile(id),account.id);
    const web = await until(()=>app.windows().find(w=>w.url()===account.startUrl));
    await web.waitForLoadState();
    await shell.evaluate(url => window.browserAPI.navigate(url),EDITOR_URL+'&from=PRIVATE_QUERY');
    await web.waitForURL(/PRIVATE_QUERY/);
    await web.waitForSelector('iframe');
    await web.addScriptTag({content:userScript()});
    const standalone = await panel(web);
    await standalone.click('snapshot');
    const snapshot = await standalone.report();
    assert.equal(snapshot.source,'userscript');
    assert.equal(snapshot.page.match,'ready');
    assert.deepEqual(snapshot.actions,[]);
    await standalone.click('record');
    await web.click('#timing');
    assert.ok(await web.isVisible('#schedule'));
    await web.click('#submit-time');
    assert.equal(await web.evaluate(()=>!!window.posted),false);
    assert.equal((await standalone.report()).endReason,'submit-blocked');
    await web.click('#close-time');
    const inspect = () => web.evaluate('(' + inspectorCode + ').snapshot()');
    // Ignore matching words in unrelated content, hidden templates and popups.
    await web.evaluate(()=>{
      document.getElementById('PRIVATE_AI').closest('label').remove();
      document.body.insertAdjacentHTML('beforeend',
        '<label><input type="checkbox">来源说明</label>'+
        '<label hidden><input type="checkbox">采用AI生成内容</label>'+
        '<div role="dialog"><label><input type="checkbox">采用AI生成内容</label></div>'+
        '<div contenteditable="true"><label><input type="checkbox">采用AI生成内容</label></div>');
    });
    const readDeclarations=()=>web.evaluate('('+inspectorCode+').aiDeclarations().map(d=>[d.checked,d.disabled])');
    assert.deepEqual(await readDeclarations(),[]);
    await web.evaluate(()=>document.body.insertAdjacentHTML('beforeend',
      '<label class="cheetah-checkbox-wrapper"><input hidden type="checkbox" checked>采用 AI 生成内容</label>'+
      '<span role="checkbox" aria-checked="false" aria-disabled="true" aria-label="采用AI生成内容"></span>'+
      '<label><span role="checkbox" aria-checked="mixed"></span>采用AI生成内容</label>'));
    assert.deepEqual(await readDeclarations(),[[true,false],[false,true],[null,false]]);
    const draft = async html => {
      await web.evaluate(value=>{ document.querySelector('iframe').contentDocument.body.innerHTML=value; },html);
      return web.evaluate('(' + inspectorCode + ').fieldState(document.querySelector("iframe").contentDocument.body,"PRIVATE_BODY")');
    };
    assert.equal(await draft('<p>&nbsp;&#8203;&#65279;<br></p>'),'spacing');
    assert.equal(await draft('<div contenteditable="false" class="holderText-123">请输入正文</div><p><br></p>'),'placeholder');
    assert.equal(await draft('<p>请输入正文</p>'),'text');
    assert.equal(await draft('<span class="placeholder">PRIVATE_BODY2</span>'),'text');
    assert.equal(await draft('<div class="holderText">请输入正文</div><p>PRIVATE_BODY2</p>'),'text');
    assert.equal(await draft('<p>PRIVATE_BODY</p>'),'matches');
    assert.equal(await draft('<p>PRIVATE_BODY</p><p hidden>PRIVATE_OTHER</p>'),'text');
    assert.equal(await draft('<button contenteditable="false"><svg aria-hidden="true"></svg></button><p><br></p>'),'empty');
    for (const html of ['<img src="data:,">','<video></video>','<svg></svg>','<table></table>','<a href="/test">PRIVATE_BODY</a>']) {
      assert.equal(await draft(html),'media');
    }
    await draft('');
    await web.evaluate(()=>document.querySelector('[data-testid]').remove());
    assert.equal((await inspect()).match,'missing-title');
    await web.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<input placeholder="请输入标题">'));
    assert.equal((await inspect()).match,'ready');
    await web.evaluate(()=>{ document.querySelector('iframe').contentDocument.body.outerHTML =
      '<body><div contenteditable="true"></div></body>'; });
    assert.equal((await inspect()).match,'ready');
    await web.evaluate(()=>document.querySelector('iframe').remove());
    assert.equal((await inspect()).match,'missing-body');
    await web.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div class="ProseMirror" contenteditable="true"></div>'));
    assert.equal((await inspect()).match,'ready');
    await web.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div class="ProseMirror" contenteditable="true"></div>'));
    assert.equal((await inspect()).match,'ambiguous-body');
    await web.evaluate(()=>document.querySelector('input[type=password]').hidden=false);
    const blocked = await inspect();
    assert.equal(blocked.match,'login');
    assert.ok(!blocked.controls);
    console.log('Page collector: isolated foreground window, title + iframe input, privacy markers, submit guard, portable script and safe ambiguity passed.');
  } finally { await app.close(); }
}
run().catch(e=>{ console.error(e); process.exitCode=1; })
  .finally(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
