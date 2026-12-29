'use strict';

// No external account or network: every HTTPS request from every fixture
// environment is served by that partition's in-process protocol handler.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { partitionFor, ProfileStore } = require('../src/profile-store');
const { partition } = require('../src/publishing/editor-session');
const { EDITOR_URL } = require('../src/publishing/plan');
const { wordFile } = require('./word-fixture.cjs');

const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qiye-studio-'));
const profiles = new ProfileStore(directory);
const accounts = ['百家号甲', '百家号乙'].map(name => profiles.create({ name, platformId: 'baijiahao' }));
profiles.create({ name:'其他平台', platformId:'zhihu' });
const fixture = `<!doctype html><meta charset="utf-8">
  <div class="input-box"><textarea maxlength="64"></textarea></div>
  <div class="edui-editor"><iframe srcdoc="<body class=news-editor-pc contenteditable=true></body>"></iframe></div>
  <label class="cheetah-radio-wrapper"><input type="radio" name="mode">单图</label>
  <label class="cheetah-radio-wrapper"><input type="radio" name="mode">无图</label>
  <div>智能创作<label><input type="checkbox" onclick="wrong()">自动生成视频</label></div>
  <div>创作声明
    <label class="cheetah-checkbox-wrapper"><span><input type="checkbox" id="declare" onchange="window.changes=(window.changes||0)+1"></span><span>采用 AI 生成内容</span></label>
    <label><input type="checkbox" onclick="wrong()">来源说明</label>
    <label hidden><input type="checkbox" onclick="wrong()">采用AI生成内容</label>
  </div>
  <label><input type="checkbox" checked onclick="wrong()">支持用户打赏</label>
  <div class="coverUploaderView"><div class="container" onclick="document.querySelector('#cover').hidden=false">上传封面</div></div>
  <div id="cover" class="cheetah-modal" hidden>
    <div class="cheetah-tabs-tab">本地图片</div>
    <div class="choose-cover-local-upload"><input type="file"></div>
    <div class="cheetah-modal-footer"><button class="cheetah-btn-primary" onclick="selectCover()">确定</button></div>
  </div>
  <div class="editor-component-operator">
    <button onclick="wrong()">存草稿</button><button onclick="wrong()">定时发布</button>
    <button class="cheetah-btn" onclick="document.querySelector('#confirm').hidden=false">发 布</button>
  </div>
  <div role="dialog" id="confirm" hidden>是否发布？<button onclick="post()">确认发布</button></div>
  <script>
    function wrong() { fetch('/wrong', {method:'POST'}); }
    function selectCover() {
      const img = new Image();
      img.src = URL.createObjectURL(document.querySelector('input[type=file]').files[0]);
      document.querySelector('.coverUploaderView').append(img);
      document.querySelector('#cover').hidden = true;
    }
    async function post() {
      document.querySelector('#confirm').hidden = true;
      const title = document.querySelector('textarea').value;
      const body = document.querySelector('iframe').contentDocument.body.innerText;
      const data = { title, body, cookie:document.cookie, bridge:typeof window.browserAPI, cover:!!document.querySelector('img') };
      data.declaration=[document.getElementById('declare')?.checked,window.changes||0];
      await fetch('/pcui/article/publish?callback=bjhpublish',{method:'POST',body:JSON.stringify(data)});
      if (title.startsWith('待核实')) location.href='/builder/content';
      if (title.includes('页面反馈')) {
        const message = document.createElement('div');
        message.className='cheetah-message-notice'; message.textContent='发布成功'; document.body.append(message);
      }
    }
  </script>`;

// Load a real editor from the pinned test-only dependency. Read its model
// when submitting, since DOM text alone can be discarded by reconciliation.
const lexical = fs.readFileSync(path.join(root,'node_modules/lexical/Lexical.prod.mjs')).toString('base64');
const modern = `<!doctype html><meta charset="utf-8">
  <style>body{padding:24px;width:420px} [contenteditable]{padding:8px;border:1px solid #ddd;min-height:30px} iframe{width:100%;height:200px}</style>
  <input type="search" placeholder="不要记录搜索内容">
  <div data-testid="news-title-input" class="secret-title-876543">
    <div class="FeEditorApp" contenteditable="true" data-lexical-editor="true" role="textbox"><p><br></p></div>
  </div>
  <iframe id="ueditor_0" srcdoc="<body class='news-editor-pc' contenteditable='true'><div class='holderText' contenteditable='false'>请输入正文</div><p><br></p></body>"></iframe>
  <div id="bjhNewsCover">
    <label class="cheetah-radio-wrapper"><input type="radio" name="mode" checked>单图</label>
    <label class="cheetah-radio-wrapper"><input type="radio" name="mode">三图</label>
    <div onclick="document.getElementById('upload').hidden=false">选择封面</div></div>
  <div id="upload" role="dialog" hidden>
    <div role="tabpanel" id="dynamic-panel-local_main">
      <div class="cheetah-upload-select">点击本地上传<span><input hidden type="file" oninput="this.seen=true" onchange="if(this.seen) picture(this)"></span></div>
      <div class="secret-imgItem"><img src="data:,"></div>
      <div class="demo-coverItem"></div><button class="cheetah-btn-primary" onclick="cover()">确定 （1）</button>
    </div>
  </div>
  <input id="declare" type="checkbox" checked onchange="window.changes=(window.changes||0)+1">
  <label for="declare">采用AI生成内容</label>
  <button class="cheetah-btn-primary" onclick="post()">发布</button>
  <script type="module">
    import {createEditor,$getRoot,$getSelection,CONTROLLED_TEXT_INSERTION_COMMAND,COMMAND_PRIORITY_EDITOR}
      from 'data:text/javascript;base64,${lexical}';
    const editor = createEditor({namespace:'FixtureTitle',onError:err=>{throw err}});
    editor.registerCommand(CONTROLLED_TEXT_INSERTION_COMMAND,event=>{
      const selection = $getSelection();
      if (!selection) return false;
      selection.insertText(typeof event==='string' ? event : event.data);
      return true;
    },COMMAND_PRIORITY_EDITOR);
    editor.setRootElement(document.querySelector('[data-lexical-editor]'));
    window.lexicalTitle = () => editor.getEditorState().read(()=>$getRoot().getTextContent());
  </script>
  <script>
    window.addEventListener('load',()=>{
      const body = document.getElementById('ueditor_0').contentDocument.body;
      body.addEventListener('focus',()=>body.querySelector('.holderText')?.remove());
    });
    function picture(el) {
      const item = document.createElement('div');
      item.className = 'demo-imgItem demo-selectedItem';
      const img = new Image();
      img.src = URL.createObjectURL(el.files[0]);
      item.append(img);
      el.parentElement.after(item);
      document.querySelector('.demo-coverItem').append(img.cloneNode());
    }
    function cover() {
      const img = document.querySelector('.demo-coverItem img');
      img.className = 'demo-coverImg';
      document.getElementById('bjhNewsCover').append(img);
      document.getElementById('upload').hidden=true;
    }
    async function post() {
      const body = document.querySelector('iframe').contentDocument.body.innerText;
      const blocks = Array.from(document.querySelector('iframe').contentDocument.body.children,n=>[n.tagName,n.textContent]);
      const data = {title:window.lexicalTitle(),body,blocks,cookie:document.cookie,bridge:typeof window.browserAPI,cover:!!document.querySelector('.demo-coverImg')};
      data.declaration=[document.getElementById('declare').checked,window.changes||0];
      await fetch('/pcui/article/publish?callback=bjhpublish',{method:'POST',body:JSON.stringify(data)});
      document.body.insertAdjacentHTML('beforeend','<div role="alert">发布成功</div>');
    }
  </script>`;

async function run() {
  const app = await _electron.launch({ chromiumSandbox: true, args: [path.join(root, 'tests/electron-launch.cjs')],
    cwd: root, env: { ...process.env, QIYE_DATA_DIR:directory } });
  let page;
  const errors = [];
  try {
    await app.evaluate(async ({ session, BrowserWindow }, { partitions, workers, url, html, modern }) => {
      globalThis.posts = [];
      globalThis.entries = [];
      globalThis.scenarios = ['classic','modern'];
      for (const [i, key] of partitions.entries()) {
        const own = session.fromPartition(key);
        await own.cookies.set({ url, name:'fixture', value:'account' + i });
        const worker = session.fromPartition(workers[i],{cache:false});
        if (worker===own || worker.isPersistent()) throw new Error('worker storage not isolated');
        own.protocol.handle('https',()=>new Response('<title>账号</title>'));
        if(i===0) {
          // An open account with an unsaved local draft must be unaffected.
          const win=new BrowserWindow({show:false,webPreferences:{session:own,sandbox:true}});
          await win.loadURL(url);
          await win.webContents.executeJavaScript("localStorage.lastArticle='keep'; sessionStorage.lastArticle='keep'; true");
          globalThis.accountWindow=win;
        }
        worker.protocol.handle('https', async request => {
          if (request.method === 'POST') {
            const entry = { i, url:request.url, ...JSON.parse(await request.text() || '{}') };
            globalThis.posts.push(entry);
            if (entry.title?.startsWith('待核实') || entry.title?.includes('页面反馈')) return new Response('{}');
            return new Response('bjhpublish({"errno":0,"ret":{"article_id":"' + globalThis.posts.length + '"}});');
          }
          const alternate = request.url === url + '&is_from_cms=1';
          if (request.url !== url && !alternate) return new Response('<title>环境</title>');
          globalThis.entries.push([i,alternate]);
          const scenario = globalThis.scenarios[i] === 'recoverable' ? (alternate ? 'modern' : 'draft') : globalThis.scenarios[i];
          let content = ['modern','flatten'].includes(scenario) ? modern : html;
          if (scenario==='declarations') {
            const variant=globalThis.declarations.shift();
            if (variant==='missing') content=content.replace('采用 AI 生成内容','自动生成播客');
            if (variant==='duplicate') content=content.replace('<label hidden>','<label>');
            if (variant==='disabled') content=content.replace('id="declare"','id="declare" disabled');
            if (variant==='revert') content=content.replace('window.changes=',"setTimeout(()=>this.checked=false,80);window.changes=");
            if (variant==='replace') content=content.replace('window.changes=',"this.replaceWith(this.cloneNode(true));window.changes=");
          }
          if (scenario === 'flatten') content = content.replace("body.addEventListener('focus'", `body.addEventListener('input',()=>{
            const h=body.querySelector('h1');
            if (h) { const p=body.ownerDocument.createElement('p'); p.textContent=h.textContent; h.replaceWith(p); }
          }); body.addEventListener('focus'`);
          // Simulate the platform restoring the previous local cover on
          // every load. No local state should survive, even on the second entry.
          content += `<script>
            if (localStorage.lastArticle || sessionStorage.lastArticle || document.cookie.includes('scratch=')) document.body.innerHTML='<textarea>错误恢复</textarea>';
            localStorage.lastArticle=sessionStorage.lastArticle='draft';
            addEventListener('pagehide',()=>{document.cookie='scratch=x; path=/';});
          </script>`;
          if (scenario === 'old-cover') content=content.replace('上传封面</div>', '上传封面<img width="60" height="60" src="data:image/gif;base64,R0lGODlhAQABAIAAAAUEBA=="></div>');
          if (scenario === 'draft') {
            content = content.replace('</textarea>', '他人草稿</textarea>').replace('<script>', '<script>document.addEventListener("input",wrong);');
          }
          if (scenario === 'matching') {
            globalThis.scenarios[i] = 'classic';
            content = content.replace('</textarea>', '其他文章</textarea>').replace('true></body>', 'true>发布成功</body>')
              .replace('<script>', '<script>document.addEventListener("input",e=>{if(e.target.matches("textarea"))wrong()});');
          }
          if (scenario === 'login') content = '<div class="pass-login-pop">请登录</div>';
          if (scenario === 'missing-title') content = '<iframe id="ueditor_0" srcdoc="<body contenteditable=true></body>"></iframe>';
          if (scenario === 'media') content = content.replace('true></body>', 'true><img src=data:,></body>');
          if (scenario === 'late') {
            content = content.replace('<script>', `<script>
              document.querySelector('textarea').oninput=()=>setTimeout(()=>{
                document.querySelector('iframe').contentDocument.body.textContent = 'PRIVATE_RESTORED_TEXT';
              },30);`);
          }
          return new Response(content,{ headers:{ 'Content-Type': 'text/html;charset=UTF-8' } });
        });
      }
    }, { workers:profiles.getState().profiles.map(p=>partition(p.id)), partitions:[...accounts, profiles.getState().profiles[2]].map(p => partitionFor(p.id)), url:EDITOR_URL, html:fixture, modern });
    for (let n=0; n<200 && !page; n++) {
      page = app.windows().find(p => p.url().endsWith('/renderer/index.html'));
      if (!page) await new Promise(resolve => setTimeout(resolve,50));
    }
    assert.ok(page);
    page.setDefaultTimeout(12000);
    page.on('pageerror',err => errors.push(err.message));
    const studio = (name,args) => page.evaluate(([name,args]) => window.browserAPI.studio(name,args),[name,args]);
    const button = key => page.locator('#qiye-studio [data-do="' + key + '"]').first();
    const press = key => button(key).click();
    const go = key => page.locator('#' + key + '-navigation').click();
    const selectFile = async (key, file) => {
      const chooser = page.waitForEvent('filechooser');
      await press(key);
      await (await chooser).setFiles(file);
    };
    const posts = () => app.evaluate(() => globalThis.posts);
    const waitForCounts = async (sent, blocked, uncertain) => {
      const deadline = Date.now() + 45000;
      do {
        const [b] = (await studio('batches')).batches;
        if (b && b.sent === sent && b.blocked === blocked && b.uncertain === uncertain) return;
        if (b && (b.blocked > blocked || b.uncertain > uncertain)) break;
        await new Promise(resolve => setTimeout(resolve,150));
      } while (Date.now() < deadline);
      throw new Error('Unexpected batch progress');
    };
    await go('publishing');
    await page.locator('#qs-list .qs-empty').waitFor();
    const files = ['第一篇测试','第二篇页面反馈','第三篇测试'].map((title,i) => {
      const file = path.join(directory, i + '.md');
      fs.writeFileSync(file,'# ' + title + '\n\n正文 <b>文字</b> & 测试\n\n第二段。\n话题：栖页');
      return file;
    });
    await selectFile('import', files);
    await page.waitForFunction(() => document.querySelectorAll('[data-pick]').length === 3);
    await page.check('#qs-page');
    await press('move');
    await page.locator('#qs-move-folder').fill('专栏');
    await press('move-files');
    await page.locator('#qs-folder-filter option[value="专栏"]').waitFor({state:'attached'});
    await press('accounts');
    await page.waitForFunction(() => document.querySelectorAll('[data-pick]').length === 2);
    await page.check('#qs-page');
    await press('information');
    assert.equal(await page.isChecked('#qs-baijiahao-ai'),false);
    await page.check('#qs-baijiahao-ai');
    await page.check('#qs-topics');
    await selectFile('cover-default', path.join(root,'src/assets/qiye.png'));
    await page.locator('#qs-head img.qs-cover-view').waitFor();
    await press('timeline');
    await press('back');
    assert.equal(await page.isChecked('#qs-baijiahao-ai'),true);
    await press('timeline');
    await press('review');
    assert.match(await page.locator('#qs-head').innerText(),/AI 声明已开启/);
    await page.locator('#qs-spread').selectOption('all');
    await page.waitForFunction(() => document.querySelectorAll('#qs-list .qs-entry').length === 6);
    await page.locator('#qs-spread').selectOption('round');
    await page.waitForFunction(() => document.querySelectorAll('#qs-list .qs-entry').length === 3);
    await press('assign');
    await page.locator('#qs-find').fill('百家号乙');
    await press('choose');
    await page.waitForFunction(() => document.querySelector('#qs-list .qs-entry').textContent.includes('百家号乙'));
    await press('assign');
    await press('restore-assignment');
    await page.waitForFunction(() => document.querySelector('#qs-list .qs-entry').textContent.includes('百家号甲'));
    await press('inspect');
    assert.ok((await page.locator('#qs-dialog').innerText()).includes('#栖页#'));
    await page.locator('#qs-dialog [data-do="dismiss"]').last().click();
    assert.equal((await posts()).length,0);
    assert.equal((await studio('batches')).batches.length,0);
    await press('confirm');
    await go('home');
    await waitForCounts(3,0,0);
    const actual = await posts();
    const preserved=await app.evaluate(async()=>{
      const win=globalThis.accountWindow;
      const state=await win.webContents.executeJavaScript('[localStorage.lastArticle,sessionStorage.lastArticle,document.cookie]');
      win.destroy();
      return state;
    });
    assert.deepEqual(preserved,['keep','keep','fixture=account0']);
    assert.deepEqual(actual.map(p => p.i),[0,1,0]);
    assert.deepEqual(actual.map(p=>p.declaration),[[true,1],[true,0],[true,1]]);
    assert.deepEqual(actual.map(p => p.title),['第一篇测试','第二篇页面反馈','第三篇测试']);
    for (const entry of actual) {
      assert.ok(entry.url.endsWith('/pcui/article/publish?callback=bjhpublish'));
      assert.equal(entry.cookie,'fixture=account' + entry.i);
      assert.equal(entry.bridge,'undefined');
      assert.equal(entry.cover,true);
      assert.equal(entry.body,'正文 <b>文字</b> & 测试\n\n第二段。\n\n#栖页#');
    }
    await go('publishing');
    await page.getByText('全部已提交').waitFor();
    const first = (await studio('batches')).batches[0];
    assert.equal(first.baijiahaoAI,true);
    assert.ok((await studio('jobs',{batch:first.id})).rows.every(row=>row.hasCover===1));
    await studio('confirm',first.id);
    assert.equal((await posts()).length,3);

    await app.evaluate(() => { globalThis.scenarios = ['draft','login']; });
    const ids = await studio('save',['其他文章','待核实文章','排队文章'].map(title => ({title,kind:'article',body:'发布成功'})));
    const ticket = await studio('preview',{ articles:ids.map(id => ({id,revision:1})),accounts:accounts.map(p => p.id),mode:'round' });
    await studio('confirm',ticket.id);
    await waitForCounts(0,3,0);
    assert.equal((await posts()).length,3);
    await assert.rejects(page.evaluate(id => window.browserAPI.deleteProfile(id),accounts[0].id),/发布任务/);
    const jobs = (await studio('jobs',{batch:ticket.id})).rows;
    assert.ok(jobs[0].note.includes('已有稿件'));
    assert.ok(jobs[1].note.includes('登录'));
    assert.equal(jobs[0].hasReport,1);
    assert.equal(jobs[0].hasCover,0);
    const draftReport = await studio('report',jobs[0].id);
    assert.equal(draftReport.page.match,'ready');
    assert.equal(draftReport.actions[0].step,'locate-editor');
    assert.equal(draftReport.actions.at(-1).step,'existing-draft');
    assert.equal(draftReport.draft.title,'text');
    assert.equal(draftReport.editorAttempt,2);
    assert.equal((await studio('report',jobs[1].id)).editorAttempt,1);
    assert.equal(draftReport.draft.body,'empty');
    assert.equal((await studio('report',jobs[1].id)).page.match,'login');
    assert.doesNotMatch(JSON.stringify(draftReport),/其他文章|他人草稿|账号甲|发布成功|fixture=|profileId|https:/);
    await page.locator('[data-do="pv-more"][data-id="'+ticket.id+'"]').click();
    await press('report');
    assert.match(await page.locator('#qs-dialog').innerText(),/已有稿件保护/);
    assert.deepEqual(JSON.parse(await page.locator('#qs-report').inputValue()),draftReport);
    const output = path.join(directory, 'task.json');
    await app.evaluate(({dialog},file)=>{
      dialog.showSaveDialog=async()=>({canceled:false,filePath:file});
    },output);
    await press('export-report');
    await page.waitForFunction(()=>document.querySelector('#qs-dialog[open]')===null);
    assert.deepEqual(JSON.parse(fs.readFileSync(output,'utf8')),draftReport);
    await app.evaluate(() => { globalThis.scenarios = ['matching']; });
    for (const x of jobs) await studio('control',{action:'retry',id:x.id,batch:ticket.id});
    await waitForCounts(2,0,1);
    assert.deepEqual((await posts()).slice(3).map(x => x.i),[0,1,0]);
    await assert.rejects(studio('control',{action:'retry',id:jobs[1].id,batch:ticket.id}),/状态/);
    assert.equal((await posts()).length,6);
    await page.locator('[data-do=mode][data-id=library]').click();
    await page.locator('[data-do=kind][data-id=photos]').click();
    await selectFile('import',path.join(root,'src/assets/qiye.png'));
    await page.locator('#qs-body').fill('图片说明');
    await press('save');
    await page.locator('[data-do=kind][data-id=video]').click();
    const video = path.join(directory,'示例.mp4');
    fs.writeFileSync(video,'fixture-metadata-only');
    await selectFile('import',video);
    await page.getByText('示例',{exact:true}).waitFor();
    assert.deepEqual((await studio('list')).map(x=>x.kind).sort(),[...Array(6).fill('article'),'photos','video']);
    // A narrow desktop viewport with enough content for multiple pages.
    await app.evaluate(({BrowserWindow}) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/renderer/index.html'));
      win.setSize(900,600);
    });
    await studio('save',Array.from({length:42},(_,i) => ({kind:'article',title:'专访第' + (i+1) + '期',body:'测试正文。'})));
    await go('settings');
    await go('publishing');
    await page.locator('[data-do=kind][data-id=article]').click();
    await page.locator('#qs-query').fill('专访');
    await page.locator('[data-pick]').first().check();
    await press('next');
    await page.locator('[data-pick]').first().check();
    await page.check('#qs-only');
    assert.equal(await page.locator('[data-pick]').count(),2);
    await page.uncheck('#qs-only');
    await press('all');
    await press('accounts');
    await page.locator('[data-pick]').first().check();
    await press('information');
    await press('timeline');
    await press('review');
    assert.ok((await button('confirm').innerText()).includes('42 条'));
    const geometry = await page.locator('#publishing-view').evaluate(el => ({
      overflow:el.scrollWidth - el.clientWidth, bottom:el.querySelector('[data-do=confirm]').getBoundingClientRect().bottom, height:window.innerHeight
    }));
    assert.ok(geometry.overflow <= 1 && geometry.bottom <= geometry.height, JSON.stringify(geometry));
    await selectFile('cover-default',path.join(root,'src/assets/qiye.png'));
    await button('cover-default').waitFor({state:'detached'});
    assert.match(await page.locator('#qs-list').innerText(),/单图/);
    assert.equal((await posts()).length,6);
    // Reproduce the user's missing editor failure through the production
    // timeout. No form operation or submit should have taken place.
    await app.evaluate(() => { globalThis.scenarios = ['missing-title']; });
    const [absent] = await studio('save',[{title:'未识别标题',kind:'article',body:'不应出现在诊断中'}]);
    const missing = await studio('preview',{articles:[{id:absent,revision:1}],accounts:[accounts[0].id],mode:'round'});
    await studio('confirm',missing.id);
    await waitForCounts(0,1,0);
    const [failure] = (await studio('jobs',{batch:missing.id})).rows;
    assert.match(failure.note,/未识别文章标题框/);
    const report = await studio('report',failure.id);
    assert.equal(report.page.match,'missing-title');
    assert.equal(report.page.bodyCount,1);
    assert.deepEqual(report.actions.map(x=>x.step),['locate-editor']);
    assert.doesNotMatch(JSON.stringify(report),/不应出现在诊断中/);
    await studio('control',{action:'skip',id:failure.id,batch:missing.id});
    for (const scenario of ['late','media','old-cover','modern']) {
      await app.evaluate((_,scenario)=>{globalThis.scenarios=[scenario];},scenario);
      const [media] = await studio('save',[{title:'检查'+scenario,kind:'article',body:'PRIVATE_REVIEWED_BODY'}]);
      const task = await studio('preview',{articles:[{id:media,revision:1}],accounts:[accounts[0].id],mode:'round'});
      await studio('confirm',task.id);
      await waitForCounts(0,1,0);
      const [blocked] = (await studio('jobs',{batch:task.id})).rows;
      const diagnostic = await studio('report',blocked.id);
      assert.equal(diagnostic.editorAttempt,['media','old-cover'].includes(scenario) ? 2 : 1);
      assert.equal(!!blocked.needsCover,scenario === 'modern');
      assert.equal(diagnostic.isolatedEditor,true);
      assert.equal(diagnostic.draft.cover,scenario==='old-cover');
      assert.equal(diagnostic.draft.body,{late:'text',media:'media','old-cover':'empty',modern:'placeholder'}[scenario]);
      assert.equal(diagnostic.actions.at(-1).step,scenario==='modern' ? 'cover-required' : 'existing-draft');
      assert.ok(!diagnostic.actions.some(x=>x.step==='fill-body'));
      assert.equal(diagnostic.suppliedCover,false);
      assert.doesNotMatch(JSON.stringify(diagnostic),/PRIVATE_|https:|账号甲/);
      await studio('control',{action:'skip',id:blocked.id,batch:task.id});
    }
    assert.equal((await posts()).length,6);
    // Repair the original batch from history. The account first restores
    // an unrelated draft, then returns a clean editor on the CMS entry.
    const pair = await studio('save',['补图甲','补图乙'].map(title=>({kind:'article',title,body:'原任务正文'})));
    const repair = await studio('preview',{articles:pair.map(id=>({id,revision:1})),accounts:[accounts[0].id],mode:'round'});
    await studio('confirm',repair.id);
    await waitForCounts(0,2,0);
    await studio('control',{batch:repair.id,action:'pause'});
    await page.locator('[data-do=mode][data-id=history]').click();
    await page.locator('[data-do="pv-more"][data-id="'+repair.id+'"]').click();
    await press('repair');
    assert.ok(await button('apply-cover').isDisabled());
    assert.ok(!await page.isChecked('#qs-repair-all'));
    await selectFile('cover-repair',[path.join(root,'src/assets/qiye.png'),path.join(root,'src/assets/platforms/baijiahao.png')]);
    await page.locator('#qs-repair-cover .cv-picture img').nth(1).waitFor();
    await page.check('#qs-repair-all');
    const repairPictures = await page.locator('#qs-repair-cover .cv-preview img').evaluateAll(nodes=>nodes.map(n=>n.dataset.thumb));
    assert.equal(new Set(repairPictures).size,2);
    await press('apply-cover');
    await page.locator('#qs-dialog').waitFor({state:'hidden'});
    const fixed = (await studio('jobs',{batch:repair.id})).rows;
    assert.ok(fixed.every(j=>j.hasCover && j.state==='queued'));
    assert.equal((await posts()).length,6);
    await app.evaluate(() => { globalThis.scenarios = ['recoverable']; globalThis.entries = []; });
    await press('resume');
    await waitForCounts(2,0,0);
    assert.deepEqual(await app.evaluate(()=>globalThis.entries),[[0,false],[0,true],[0,false],[0,true]]);
    assert.deepEqual((await posts()).slice(6).map(p=>[p.title,p.body,p.cover,p.cookie]),
      ['补图甲','补图乙'].map(title=>[title,'原任务正文',true,'fixture=account0']));
    await page.locator('[data-do=mode][data-id=library]').click();
    await button('import').waitFor();
    if (await button('clear').count()) await press('clear');
    await app.evaluate(()=>{globalThis.scenarios=['modern'];});
    const docx = path.join(directory,'文章.docx');
    fs.writeFileSync(docx,await wordFile());
    await selectFile('import',docx);
    await page.locator('#qs-list').getByText('分级标题示例',{exact:true}).waitFor();
    const [word] = await studio('list');
    assert.equal(word.headingCount,6);
    await page.locator('[data-do=edit][data-id="'+word.id+'"]').click();
    await press('preview-body');
    assert.equal(await page.locator('#qs-preview h6').innerText(),'第六层');
    await press('preview-body');
    await page.locator('#qs-body').evaluate(el=>el.setSelectionRange(el.value.indexOf('第二节'),el.value.indexOf('第二节')));
    await page.locator('[data-do=heading][data-id="4"]').click();
    await press('save');
    await page.locator('#qs-dialog').waitFor({state:'hidden'});
    assert.deepEqual((await studio('read',word.id)).headings.map(h=>h.level),[1,4,3,4,5,6]);
    await page.locator('[data-pick="'+word.id+'"]').check();
    await press('accounts');
    await page.locator('[data-pick="'+accounts[0].id+'"]').check();
    await press('information');
    await selectFile('cover-default',path.join(root,'src/assets/qiye.png'));
    await page.locator('#qs-head img.qs-cover-view').waitFor();
    await page.locator('[data-do=tune][data-id="'+word.id+'"]').click();
    await page.locator('#qs-body').evaluate(el=>el.setSelectionRange(el.value.indexOf('第二节'),el.value.indexOf('第二节')));
    await page.locator('[data-do=heading][data-id="2"]').click();
    await press('save');
    await press('timeline');
    await press('review');
    await press('inspect');
    assert.equal(await page.locator('#qs-dialog .qs-body h2').innerText(),'第二节');
    await press('dismiss');
    await press('confirm');
    await waitForCounts(1,0,0);
    const [published] = (await posts()).slice(8);
    assert.deepEqual(published.declaration,[false,1]);
    assert.equal(published.title,'分级标题示例');
    assert.deepEqual(published.blocks,[['H1','第一章'],['P','正文 <标签> & 符号'],['H2','第二节'],['P',''],
      ['H3','第三层'],['H4','第四层'],['H5','第五层'],['H6','第六层'],['P','最后一段。']]);
    const original = await studio('read',word.id);
    assert.equal(original.headings[1].level,4);
    await app.evaluate(()=>{globalThis.scenarios=['flatten'];});
    const changed = await studio('preview',{articles:[{id:word.id,revision:original.revision,edit:{title:'平台移除层级'}}],
      accounts:[accounts[0].id],mode:'round',fallbackCover:await studio('cover',new Uint8Array(fs.readFileSync(path.join(root,'src/assets/qiye.png'))))});
    await studio('confirm',changed.id);
    await waitForCounts(0,1,0);
    const [stopped] = (await studio('jobs',{batch:changed.id})).rows;
    assert.match(stopped.note,/标题层级/);
    assert.equal((await studio('report',stopped.id)).actions.at(-1).step,'check-headings');
    assert.equal((await posts()).length,9);

    // Same account, no further user action and no second click on lost receipts.
    await app.evaluate(()=>{globalThis.scenarios=['classic'];});
    const sequence=['待核实首篇','中间文章照常提交','待核实末篇'];
    const trio=await studio('save',sequence.map(title=>({title,body:'连续发布测试',kind:'article'})));
    const auto=await studio('preview',{name:'整批执行测试',articles:trio.map(id=>({id,revision:1})),
      accounts:[accounts[0].id],mode:'round'});
    await studio('confirm',auto.id);
    await waitForCounts(1,0,2);
    assert.deepEqual((await posts()).slice(9).map(p=>p.title),sequence);
    await page.locator('[data-do=mode][data-id=history]').click();
    const record=page.locator('.pv-record').filter({hasText:'整批执行测试'});
    await record.getByText(/结果未知 2/).waitFor();
    assert.match(await record.innerText(),/已处理 3 \/ 3/);
    assert.doesNotMatch(await record.innerText(),/待核实/);
    assert.ok(await page.locator('#qs-outstanding').isHidden());
    await record.locator('[data-do=pv-more]').click();
    await press('delete-history');
    await page.locator('#qs-dialog [data-do=dismiss]').last().click();
    assert.equal((await studio('jobs',{batch:auto.id})).total,3);
    await press('plans');
    await record.locator('[data-do=delete-history]').click();
    await press('confirm-delete-history');
    await record.waitFor({state:'detached'});
    assert.equal((await studio('jobs',{batch:auto.id})).total,0);
    assert.equal((await studio('list')).filter(x=>trio.includes(x.id)).length,3);
    assert.equal((await posts()).length,12);
    // An enabled declaration is mandatory on each article. No retry toggles,
    // no other checkbox clicks, and the last good article must still run.
    const cases=['missing','duplicate','disabled','revert','replace'];
    await app.evaluate((_,cases)=>{globalThis.scenarios=['declarations'];globalThis.declarations=cases;},cases);
    const declarations=await studio('save',cases.map(c=>({title:'声明测试'+c,body:'保密稿件',kind:'article'})));
    const settings=await studio('preview',{articles:declarations.map(id=>({id,revision:1})),
      accounts:[accounts[0].id],mode:'round',baijiahaoAI:true});
    await studio('confirm',settings.id);
    await waitForCounts(1,4,0);
    const recent=(await studio('jobs',{batch:settings.id})).rows;
    assert.deepEqual(recent.map(x=>x.state),['blocked','blocked','blocked','blocked','submitted']);
    for (const job of recent.slice(0,4)) {
      assert.match(job.note,/AI/);
      const report=await studio('report',job.id);
      assert.equal(report.phase,'prepare');
      assert.match(report.actions.at(-1).step,/^(set|verify)-ai-declaration$/);
      assert.doesNotMatch(JSON.stringify(report),/声明测试|保密稿件|fixture=|支持用户打赏/);
    }
    assert.deepEqual((await posts()).slice(12).map(p=>[p.title,p.declaration]),[['声明测试replace',[true,1]]]);
    assert.deepEqual(errors,[]);
    console.log('Studio: batch publishing, session isolation, ambiguous receipts, draft recovery and paused cover repair passed.');
  } catch (err) {
    if (page) {
      console.error(errors, await page.locator('#qiye-studio').innerText({timeout:1000}).catch(()=>''));
      console.error(await page.evaluate(async () => {
        const {batches}=await window.browserAPI.studio('batches');
        return batches[0] && await window.browserAPI.studio('jobs',{batch:batches[0].id});
      }).catch(e => e.message));
    }
    throw err;
  } finally {
    await app.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(directory, {recursive:true, force:true,maxRetries:5,retryDelay:200}));
