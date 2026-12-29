'use strict';

// Offline review of a historical match plus an expired time. No page can
// reach Baijiahao, even if an assertion about the queue fails.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const { _electron }=require('playwright-core');
const { ProfileStore }=require('../src/profile-store');
const { Studio }=require('../src/publishing/store');
const time=require('../src/publishing/schedule');
const { partition }=require('../src/publishing/editor-session');
const root=path.resolve(__dirname, '..');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'qiye-plan-'));
const profiles=new ProfileStore(directory);
const accounts=['甲','乙'].map(name=>profiles.create({name:'百家号'+name,platformId:'baijiahao'}));
const store=new Studio(path.join(directory,'studio-v2.sqlite'));
const titles=['春天的第一封信','回到城市的街角','湖畔的周末',...Array.from({length:15},(_,i)=>'旅行笔记 · 第'+(i+1)+'期')];
const ids=store.save(titles.map((title,i)=>({title,body:'专栏正文 '+i,kind:'article',folder:i<3?'周刊':'旅行'})));
store.enqueue('old',store.plan({articles:[{id:ids[0],revision:1}],accounts:[accounts[0].id],mode:'round'},accounts));
store.transition(store.next().id,'queued','submitted');
store.close();

async function run(){
  const app=await _electron.launch({chromiumSandbox: true,args: [path.join(root,'tests/electron-launch.cjs')],
    cwd:root,env:{...process.env,QIYE_DATA_DIR:directory}});
  let page;
  const errors=[];
  try {
    await app.evaluate(({session},partitions)=>{
      for(const key of partitions) session.fromPartition(key,{cache:false}).protocol.handle('https',()=>
        new Response('<div class="pass-login-pop">模拟登录页</div>',{headers:{'Content-Type':'text/html'}}));
    },accounts.map(a=>partition(a.id)));
    for(let n=0;n<200&&!page;n++){
      page=app.windows().find(p=>p.url().endsWith('/renderer/index.html'));
      if(!page) await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.ok(page);
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(8000);
    const button=(key,id)=>page.locator('[data-do="'+key+'"]'+(id!=null?'[data-id="'+id+'"]':'')).first();
    const idle=()=>page.locator('#qiye-studio:not([aria-busy])').waitFor();
    const press=async(...args)=>{await button(...args).click();await idle();};
    const width=async()=>{
      const spill=await page.evaluate(()=>Math.max(...['#qiye-studio','#qs-nav','#qs-head','#qs-filters','#qs-list','#qs-foot','#qs-dialog']
        .map(id=>document.querySelector(id)).filter(Boolean).map(node=>node.scrollWidth-node.clientWidth)));
      assert.ok(spill<=2,'Horizontal overflow '+spill);
    };
    const rows=()=>page.locator('.rv-row');
    const row=i=>page.locator('[data-task="'+ids[i]+'@'+accounts[0].id+'"]');
    const count=()=>button('confirm').innerText();
    await page.click('#publishing-navigation');
    await press('mode','send');
    assert.equal(await page.locator('[data-pick]').count(),0);
    await page.fill('#qs-plan-name','春季内容计划');
    await press('pv-open');
    await page.locator('[data-material]').first().check();
    await press('pv-page',1);
    await page.locator('[data-material]').last().check();
    await press('pv-apply');
    assert.equal(await page.locator('#qs-list .qs-entry').count(),2);
    await press('pv-open');
    await press('pv-clear');
    await press('dismiss');
    assert.equal(await page.locator('#qs-list .qs-entry').count(),2);
    await press('pv-open');
    await page.selectOption('#qs-pick-folder','周刊');
    assert.equal(await page.locator('[data-material]').count(),3);
    await page.selectOption('#qs-pick-folder','');
    await press('pv-clear'); await press('pv-all'); await press('pv-apply');
    await press('accounts');
    await page.locator('[data-pick]').first().check();
    await press('information');
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),press('cover-default')]);
    await chooser.setFiles(path.join(root,'src/assets/qiye.png'));
    await page.locator('.cv-picture').waitFor();
    await press('timeline'); await press('sc-mode','interval');
    const first=time.format(Date.now()+time.minute*25);
    await page.fill('#sc-from','00:00');await page.fill('#sc-to','23:59');
    await page.fill('#sc-date',first.slice(0,10));await page.fill('#sc-time',first.slice(11));
    await press('review');
    await row(0).waitFor();
    assert.match(await row(0).innerText(),/重复任务/);
    assert.match(await row(0).innerText(),/不足 1 小时/);
    assert.ok(await button('confirm').isDisabled());
    await width();
    await press('rv-record');await press('dismiss');
    await press('rv-allow-one');
    assert.ok(await button('confirm').isDisabled());
    await press('back');
    assert.equal(await page.inputValue('#sc-time'),first.slice(11));
    await press('review');
    assert.match(await row(0).innerText(),/已允许重复/);
    const third=await row(2).locator('.sc-clock').innerText();
    await press('rv-remove',ids[1]+'@'+accounts[0].id);
    assert.match(await count(),/17 条/);
    assert.equal(await row(2).locator('.sc-clock').innerText(),third);
    await press('sc-fill');
    assert.notEqual(await row(2).locator('.sc-clock').innerText(),third);
    await press('sc-unlock-all');
    assert.equal(await row(2).locator('.sc-clock').innerText(),third);
    await press('to-step','0');
    assert.equal(await page.inputValue('#qs-plan-name'),'春季内容计划');
    await press('accounts');await press('information');await press('timeline');await press('review');
    assert.match(await count(),/17 条/);
    assert.match(await row(0).innerText(),/已允许重复/);
    await press('rv-filter','removed');assert.equal(await rows().count(),1);
    await press('rv-restore');
    await press('sc-postpone');
    assert.ok(await button('confirm').isEnabled());
    await press('rv-reset');
    await press('rv-only');
    assert.match(await count(),/17 条/);
    await press('rv-undo');
    await press('rv-skip');
    assert.match(await count(),/17 条/);
    await press('rv-undo');assert.match(await count(),/18 条/);
    await press('sc-pick');
    await press('rv-remove-selected');
    assert.match(await count(),/ 0 条/);
    await press('back');await press('review');
    await press('rv-restore-all');
    await press('back');await press('sc-mode','now');await press('review');
    await app.evaluate(({BrowserWindow})=>{
      BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/renderer/index.html')).setSize(900,600);
    });
    await page.waitForFunction(()=>innerWidth<=900);
    await width();
    assert.match(await count(),/18 条/);
    await press('rv-options',ids[0]+'@'+accounts[0].id);
    await press('rv-edit');
    await page.fill('#qs-title-input','修改标题以取消重复');
    await press('save');
    assert.equal(await button('rv-record').count(),0);
    await press('rv-options',ids[0]+'@'+accounts[0].id);
    await press('rv-edit');await press('inherit');
    await button('rv-record').waitFor();
    await row(1).locator('[data-tick]').check();
    await press('next');
    await page.locator('[data-tick]').first().check();
    await press('rv-remove-selected');
    assert.match(await count(),/16 条/);
    await press('previous');
    await press('rv-filter','repeat');
    assert.equal(await rows().count(),1);
    await press('confirm');
    await page.locator('#qs-dialog[open]').waitFor();
    assert.match(await button('rv-accept').innerText(),/16 条/);
    await press('rv-accept');
    await page.locator('.pv-record').nth(1).waitFor();
    assert.equal(await page.locator('.pv-record').count(),2);
    assert.match(await page.locator('.pv-record').first().innerText(),/春季内容计划/);
    assert.match(await page.locator('.pv-record').first().innerText(),/16 篇文章/);
    await width();
    await press('pv-more');
    await button('plans').waitFor();
    await width();
    assert.match(await page.locator('#qs-list').innerText(),/春天的第一封信/);
    assert.doesNotMatch(await page.locator('#qs-list').innerText(),/回到城市的街角/);
    await press('plans');
    await page.locator('.pv-record').nth(1).waitFor();
    await page.fill('#qs-query','春季内容');
    await page.locator('.pv-record').nth(1).waitFor({state:'detached'});
    assert.equal(await page.locator('.pv-record').count(),1);
    await press('mode','library');
    assert.equal((await page.evaluate(()=>window.browserAPI.studio('list'))).length,18);
    assert.deepEqual(errors,[]);
    console.log('Plan picker, scoped repeat consent, expiry, backward navigation, cross-page removal, undo and plan history passed.');
  } catch(err) {
    if(page) console.error(errors,(await page.locator('#qiye-studio').innerText({timeout:1000}).catch(()=>'' )).slice(-580));
    throw err;
  } finally {await app.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;})
  .finally(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
