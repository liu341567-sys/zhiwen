'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { partition } = require('../src/publishing/editor-session');
const { ProfileStore } = require('../src/profile-store');
const { EDITOR_URL } = require('../src/publishing/plan');
const time = require('../src/publishing/schedule');
const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(),'qiye-timed-'));
const profiles = new ProfileStore(directory);
const accounts = ['百家号甲','百家号乙'].map(name=>profiles.create({name,platformId:'baijiahao'}));
const target = time.date(Date.now()+time.day);
const options = (size,suffix)=>Array.from({length:size},(_,n)=>'<option value="'+n+'">'+n+suffix+'</option>').join('');
const picker = `<div class="cheetah-picker"><input placeholder="选择日期" readonly onclick="document.querySelector('.cheetah-picker-dropdown').hidden=false"></div>
  <div hidden class="cheetah-picker-dropdown"><table><tr><td title="${target}" onclick="document.querySelector('.cheetah-picker input').value=this.title;document.querySelector('.cheetah-picker-dropdown').hidden=true">选日</td></tr></table></div>
  <div class="cheetah-select"><div class="cheetah-select-selector" onclick="openList(this,24,'点')"><span class="cheetah-select-selection-item">0点</span></div></div>
  <div class="cheetah-select"><div class="cheetah-select-selector" onclick="openList(this,60,'分')"><span class="cheetah-select-selection-item">0分</span></div></div>`;
const html = `<!doctype html><meta charset="utf-8">
  <div class="input-box"><textarea maxlength="64"></textarea></div>
  <div class="edui-editor"><iframe srcdoc="<body class=news-editor-pc contenteditable=true></body>"></iframe></div>
  <label class="cheetah-radio-wrapper"><input type="radio" name="mode" checked>无图</label>
  <div class="editor-component-operator">
    <button onclick="wrong()">立即发布</button><button onclick="wrong()">发 布</button>
    <button data-testid="schedule-btn" onclick="document.getElementById('modal').hidden=false"><span>定时发布</span></button>
  </div>
  <div class="cheetah-modal" role="dialog" hidden id="modal">定时发文
    CONTROLS
    <button onclick="wrong()">确认</button><button id="final" onclick="commit()">定时发布</button>
  </div>
  <script>
    function wrong(){fetch('/wrong',{method:'POST',body:'{}'})}
    function openList(handle,size,unit) {
      const list=document.createElement('div');list.className='cheetah-select-dropdown';
      const holder=document.createElement('div');holder.className='rc-virtual-list-holder';holder.style.cssText='overflow:auto;height:100px';
      list.append(holder);
      for(let i=0;i<size;i++){
        const o=document.createElement('div');o.className='cheetah-select-item-option';o.textContent=i+unit;
        o.onclick=()=>{handle.firstElementChild.textContent=o.textContent;list.remove()};holder.append(o)
      }
      document.body.append(list);
    }
    async function commit(){
      const combo=document.querySelectorAll('.cheetah-select-selection-item');
      const stamp=document.querySelector('#modal input').value+'T'+
        (combo.length?[...combo].map(n=>parseInt(n.textContent)):[...document.querySelectorAll('select')].map(n=>+n.value))
        .map(v=>String(v).padStart(2,'0')).join(':');
      const body={stamp,title:document.querySelector('textarea').value,body:document.querySelector('iframe').contentDocument.body.innerText};
      await fetch('/pcui/article/publish?callback=bjhpublish',{method:'POST',body:JSON.stringify(body)});
      document.getElementById('modal').hidden=true;
      const alert=document.createElement('div');alert.setAttribute('role','alert');
      alert.textContent='NOTICE'; document.body.append(alert);
      if(alert.textContent==='发布成功') location.href='/builder/content';
    }
  </script>`;
const standard = `<input type="date"><select id="select-hour">${options(24,'点')}</select><select id="select-minute">${options(60,'分')}</select>`;

async function run() {
  const app = await _electron.launch({ chromiumSandbox: true, args: [path.join(root, 'tests/electron-launch.cjs')],
    cwd:root,env:{...process.env,QIYE_DATA_DIR:directory} });
  const errors=[];
  let page;
  try {
    await app.evaluate(({session},{url,partitions,html,picker,standard})=>{
      globalThis.posts=[];
      globalThis.variant='normal';
      globalThis.scheduleLoads=0;
      partitions.forEach((p,i)=>{
        session.fromPartition(p).protocol.handle('https',async request=>{
          const variant=globalThis.variant;
          if(request.method==='POST'){
            const data=JSON.parse(await request.text());
            globalThis.posts.push({...data,i,url:request.url});
            const ret={article_id:'test-123'};
            if (!i && variant==='normal' && data.title!=='定时丢失回执') ret.schedule_time=data.stamp;
            if (variant==='mismatch') ret.schedule_time=data.stamp.slice(0,11)+'08:05';
            return new Response('bjhpublish('+JSON.stringify({errno:0,ret})+');');
          }
          if(request.url!==url) return new Response('<p>模拟作品列表</p>');
          // Replace the first scheduled editor during initialization.
          // Exactly the three requested platform schedules must still arrive.
          if (variant==='normal' && ++globalThis.scheduleLoads===1) {
            return new Response('<script>location.reload()</script>',{headers:{'Content-Type':'text/html'}});
          }
          let content=html.replace('CONTROLS',i ? picker : standard).replace('NOTICE',
            variant==='ambiguous'?'发布成功':i || variant==='mismatch'?'定时发布成功':'成功');
          if (variant==='missing') content=content.replace('<span>定时发布</span>','没有定时权限');
          if (variant==='reset') content=content.replace('id="select-hour"','id="select-hour" onchange="this.value=0"');
          return new Response(content,{headers:{'Content-Type':'text/html;charset=UTF-8'}});
        });
      });
    },{url:EDITOR_URL,partitions:accounts.map(p=>partition(p.id)),html,picker,standard});
    for(let i=0;i<200&&!page;i++){
      page=app.windows().find(p=>p.url().endsWith('/renderer/index.html'));
      if(!page) await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.ok(page);
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(12000);
    const studio=(name,input)=>page.evaluate(([cmd,body])=>window.browserAPI.studio(cmd,body),[name,input]);
    const posts=()=>app.evaluate(()=>globalThis.posts);
    const button=(key,id)=>page.locator('[data-do="'+key+'"]'+(id?'[data-id="'+id+'"]':'')).first();
    const press=(...args)=>button(...args).click();
    const checkWidth=async()=>{
      const spill=await page.evaluate(()=>Math.max(...['#qiye-studio','#qs-nav','#qs-head','#qs-filters','#qs-list','#qs-foot']
        .map(id=>document.querySelector(id)).filter(Boolean).map(node=>node.scrollWidth-node.clientWidth)));
      assert.ok(spill<=2,'Horizontal overflow '+spill);
    };
    const waitFor=async (id,done)=>{
      for(let i=0;i<300;i++) {
        const result=(await studio('jobs',{batch:id})).rows;
        if (result.every(t=>['scheduled','verify','blocked','published'].includes(t.state))) {
          assert.deepEqual(result.map(t=>t.state),done,result.map(t=>t.note).join(';'));
          return result;
        }
        await page.waitForTimeout(200);
      }
      throw new Error('Queue did not settle');
    };
    await studio('save',['清晨步道','午间花园','傍晚河畔'.repeat(16)].map(title=>({title,body:'排期正文',kind:'article'})));
    await page.click('#publishing-navigation');
    await page.check('#qs-page');
    await press('accounts');
    await page.check('#qs-page');
    await press('information');
    await press('timeline');
    await press('sc-mode','interval');
    await press('sc-scope','shared');
    await page.fill('#sc-amount','2');
    await page.fill('#sc-cap','1');
    await page.locator('#qs-sc-estimate .sc-error').waitFor();
    await page.fill('#sc-cap','0');
    await checkWidth();
    await press('sc-mode','daily');
    await press('sc-scope','account');
    await app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/renderer/index.html'));
      win.setSize(900,600);
    });
    await page.waitForFunction(()=>innerWidth<=900);
    await checkWidth();
    await press('sc-template');
    await page.fill('#sc-name','早中晚');
    await press('sc-store');
    await page.locator('#qs-dialog').waitFor({state:'hidden'});
    await press('sc-mode','once');
    await page.selectOption('#sc-template','0');
    await page.locator('#sc-slot2').waitFor();
    await press('review');
    await page.locator('[data-tick]').first().check();
    await press('sc-shift');
    await page.selectOption('#sc-duration','1');
    await page.fill('#sc-delta','25');
    await press('sc-apply-shift');
    await page.locator('#qs-dialog').waitFor({state:'hidden'});
    await press('sc-edit');
    await page.fill('#sc-edit-time',target+'T11:35');
    await press('sc-apply-time');
    await page.locator('#qs-dialog').waitFor({state:'hidden'});
    await press('sc-replan');
    await press('review');
    await checkWidth();
    assert.equal(await page.getByText('已锁定',{exact:true}).count(),2);
    assert.deepEqual(await posts(),[]);
    assert.match(await button('confirm').innerText(),/确认平台定时 3 条/);
    await press('confirm');
    await page.locator('.pv-record').first().waitFor();
    const [batch]=(await studio('batches')).batches;
    const result=await waitFor(batch.id,['scheduled','scheduled','scheduled']);
    assert.equal(await app.evaluate(()=>globalThis.scheduleLoads),4);
    assert.deepEqual(result.map(t=>time.format(t.scheduledAt)),['09:25','11:35','14:00'].map(v=>target+'T'+v));
    assert.deepEqual((await posts()).map(t=>[t.i,t.title,t.stamp]),result.map(t=>[accounts.findIndex(p=>p.id===t.profileId),t.title,time.format(t.scheduledAt)]));
    await press('mode','calendar');
    await press('cal-view','list');
    if (target.slice(0,7)!==time.date(Date.now()).slice(0,7)) await press('cal-period','1');
    await page.locator('#qs-cal-list .qs-entry').first().waitFor();
    assert.equal(await page.locator('#qs-cal-list .qs-entry').count(),3);
    await page.fill('#qs-query','清晨步道');
    await page.waitForFunction(()=>document.querySelectorAll('#qs-cal-list .qs-entry').length===1);
    await page.fill('#qs-query','');
    await page.waitForFunction(()=>document.querySelectorAll('#qs-cal-list .qs-entry').length===3);
    await press('cal-view','week');
    await page.locator('.sc-cell').first().waitFor();
    await press('cal-view','month');
    await page.locator('[data-do=cal-date][data-id="'+target+'"]').waitFor();
    await press('cal-date',target);
    await checkWidth();
    await press('sync-result');
    await press('published');
    await page.getByText('已发布',{exact:true}).waitFor();
    for (const [i,variant] of ['missing','reset','mismatch','ambiguous'].entries()) {
      await app.evaluate((_,v)=>{globalThis.variant=v;},variant);
      const [id]=await studio('save',[{title:'异常'+variant,body:'不应立即发布',kind:'article'}]);
      const ticket=await studio('preview',{articles:[{id,revision:1}],accounts:[accounts[0].id],mode:'round',
        schedule:{mode:'once',scope:'account',cap:0,date:target,time:(16+i)+':12'}});
      await studio('confirm',ticket.id);
      const [job]=await waitFor(ticket.id,[i>1?'verify':'blocked']);
      if (variant!=='ambiguous') await studio('control',{batch:ticket.id,id:job.id,action:i>1?'discard':'skip'});
    }
    // The preceding uncertain job must not block later plans. In this one,
    // lose the first timed receipt and still get exactly one click per article.
    await app.evaluate(()=>{globalThis.variant='normal';});
    const titles=['定时丢失回执','定时继续提交'];
    const ids=await studio('save',titles.map(title=>({title,body:'连续定时测试',kind:'article'})));
    const next=await studio('preview',{articles:ids.map(id=>({id,revision:1})),accounts:[accounts[0].id],mode:'round',
      schedule:{mode:'interval',scope:'shared',cap:0,date:target,time:'20:15',minutes:60,from:'00:00',to:'23:59'}});
    await studio('confirm',next.id);
    await waitFor(next.id,['verify','scheduled']);
    assert.equal((await posts()).length,7);
    assert.deepEqual((await posts()).slice(5).map(t=>[t.title,t.stamp]),titles.map((title,i)=>[title,target+'T'+(20+i)+':15']));
    await press('mode','history');
    await press('pv-more',next.id);
    await press('delete-history');
    await press('confirm-delete-history');
    await page.locator('.pv-record').first().waitFor();
    assert.ok(!(await studio('batches')).batches.some(b=>b.id===next.id));
    assert.equal((await posts()).length,7);
    assert.ok((await posts()).every(t=>t.url.includes('/pcui/article/publish')&&t.stamp));
    assert.deepEqual(errors,[]);
    console.log('Native editor scheduling: exact time, scoped confirmation, calendar, guarded failures and ambiguous receipts passed.');
  } catch (err) {
    if (page) console.error(errors,await page.locator('#qiye-studio').innerText({timeout:1000}).catch(()=>'')); throw err;
  } finally { await app.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;})
  .finally(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
