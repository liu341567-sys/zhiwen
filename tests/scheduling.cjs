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
// The three readonly inputs link to zero-height listboxes inside portals.
// A previous field's popup stays visible even while the next one is loading.
const linked = ['date','hour','minute'].map(field=>
  '<div class="cheetah-select"><div class="cheetah-select-selector" onclick="openField(this)">'+
  '<input readonly role="combobox" id="select-'+field+'" aria-controls="'+field+'_list" aria-expanded="false">'+
  '<span class="cheetah-select-selection-item">请选择</span></div></div>').join('');
function openField(handle) {
  const input=handle.querySelector('input'), field=input.id.slice(7);
  const isMinute=field==='minute', mode=window.fixture;
  if (input.getAttribute('aria-expanded')==='true') {
    if (field==='date' && mode==='select-date-open') return wrong();
    input.setAttribute('aria-expanded','false');
    document.getElementById(field+'_list').parentElement.remove();
    return;
  }
  input.setAttribute('aria-expanded','true');
  const root=document.createElement('div');
  root.className='cheetah-select-dropdown';
  root.innerHTML='<div role="listbox" id="'+field+'_list" style="height:0;overflow:hidden"></div>'+
    '<div class="rc-virtual-list-holder" style="height:110px;overflow:auto"></div>';
  document.body.append(root);
  if (field==='date' && mode.startsWith('select-date-')) {
    const portal=document.createElement('div');
    portal.id='PRIVATE_PORTAL';
    document.body.append(portal);
    portal.append(root);
    if (mode==='select-date-portal') input.setAttribute('aria-controls',portal.id);
    if (mode==='select-date-broken') input.setAttribute('aria-controls','PRIVATE_STALE');
    if (mode==='select-date-enter') {
      root.classList.add('cheetah-slide-up-appear');
      root.style.cssText='opacity:0;transform:scaleY(0)';
    }
    if (mode==='select-date-foreign') {
      input.setAttribute('aria-controls','PRIVATE_STALE');
      document.getElementById('select-hour').setAttribute('aria-controls','date_list');
      root.onclick=wrong;
    }
  }
  if (isMinute) {
    window.opens=(window.opens||0)+1;
    root.firstElementChild.innerHTML='<div role="option" onclick="wrong()">25分</div>';
    if (mode==='select-empty' || mode==='select-retry' && window.opens===1) return;
    if (mode==='select-unlinked') input.removeAttribute('aria-controls');
    if (mode==='select-delay' || mode==='select-ambiguous') {
      if (mode==='select-ambiguous') input.removeAttribute('aria-controls');
      const unrelated=document.createElement('div');
      unrelated.className='cheetah-select-dropdown';
      unrelated.innerHTML='<div class="cheetah-select-item-option" onclick="wrong()">25分</div>';
      document.body.append(unrelated);
    }
  }
  const render=(from=0,count=60,container=root.lastElementChild)=>{
    const values=field==='date' ? [window.tomorrow] : Array.from({length:isMinute?60:24},(_,i)=>i+(isMinute?'分钟':'时'));
    for (const text of values.slice(from,from+count)) {
      const option=document.createElement('div');
      option.className='cheetah-select-item-option';
      option.textContent=mode==='select-zero-delay' && text==='0分钟' ? '00分' : text;
      if (mode==='select-disabled' && text==='25分钟') option.setAttribute('aria-disabled','true');
      if (mode==='select-zero-disabled' && text==='0分钟') option.setAttribute('aria-disabled','true');
      option.onclick=()=>{
        if (option.hasAttribute('aria-disabled') || input.getAttribute('aria-expanded')==='false') return wrong();
        input.value=text;
        input.setAttribute('aria-expanded','false');
        handle.querySelector('span').textContent=option.textContent;
        if (field==='hour' && mode==='select-virtual') {
          const next=document.getElementById('select-minute');
          next.disabled=true;
          setTimeout(()=>{next.disabled=false;},600);
        }
        if (isMinute) root.remove();
        if (mode==='select-drift' && isMinute)
          setTimeout(()=>document.querySelector('#select-hour + span').textContent='0时',350);
      };
      container.append(option);
    }
  };
  if (isMinute && mode.startsWith('select-zero-')) {
    // Only eight minute rows exist. A quick second scroll cancels the
    // pending render at the top. Other builds follow the keyboard cursor.
    const holder=root.lastElementChild;
    holder.style.height='144px';
    holder.innerHTML='<div style="height:1440px;position:relative"><div style="position:absolute"></div></div>';
    const rows=holder.firstElementChild.firstElementChild;
    let active=37, pending;
    const show=start=>{
      rows.replaceChildren();
      rows.style.top=start*24+'px';
      render(start,8,rows);
      input.setAttribute('aria-activedescendant','minute_list_'+start);
      rows.firstElementChild.id='minute_list_'+start;
      rows.firstElementChild.classList.add('cheetah-select-item-option-active');
    };
    show(active);
    holder.scrollTop=active*24;
    if (mode==='select-zero-keys') {
      input.onkeydown=event=>{
        if (!['ArrowUp','ArrowDown'].includes(event.key) || document.activeElement!==input) return wrong();
        active=(active+(event.key==='ArrowUp'?59:1))%60;
        holder.scrollTop=active*24;
        show(active);
      };
    } else holder.onscroll=()=>{
      clearTimeout(pending);
      pending=setTimeout(()=>show(Math.min(52,Math.floor(holder.scrollTop/24))),260);
    };
  } else if (isMinute && mode==='select-virtual') {
    const holder=root.lastElementChild;
    holder.innerHTML='<div class="cheetah-select-item-option" style="height:240px">0分</div>';
    holder.addEventListener('scroll',()=>{holder.replaceChildren();render();},{once:true});
  } else if (isMinute && mode==='select-delay') setTimeout(render,300);
  else render();
}
const html = `<!doctype html><meta charset="utf-8">
  <div class="input-box"><textarea maxlength="64"></textarea></div>
  <div class="edui-editor"><iframe srcdoc="<body class=news-editor-pc contenteditable=true></body>"></iframe></div>
  <label class="cheetah-radio-wrapper"><input type="radio" name="mode" checked>无图</label>
  <div>创作声明
    <label class="cheetah-checkbox-wrapper"><span class="cheetah-checkbox">
      <input type="checkbox" id="ai" onchange="window.changes=(window.changes||0)+1">
    </span><span>采用AI生成内容<i>?</i></span></label>
    <label><input type="checkbox" onclick="wrong()">来源说明</label>
  </div>
  <div class="editor-component-operator">
    <button onclick="wrong()">立即发布</button><button onclick="wrong()">发 布</button>
    <button data-testid="schedule-btn" onclick="window.beforeDialog=document.getElementById('ai').checked;document.getElementById('modal').hidden=false"><span>定时发布</span></button>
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
        (combo.length?[...combo].slice(-2).map(n=>parseInt(n.textContent)):[...document.querySelectorAll('select')].map(n=>+n.value))
        .map(v=>String(v).padStart(2,'0')).join(':');
      const body={stamp,opens:window.opens,title:document.querySelector('textarea').value,body:document.querySelector('iframe').contentDocument.body.innerText};
      body.declaration=[window.beforeDialog,document.getElementById('ai').checked,window.changes||0];
      const payload=body.title==='整点任务1' ? new URLSearchParams({payload:JSON.stringify(body),
        timer_time:String(Date.parse(stamp+':00+08:00')/1000)}) : JSON.stringify(body);
      await fetch('/pcui/article/publish?callback=bjhpublish',{method:'POST',body:payload});
      if (/^整点任务[123]$/.test(body.title)) {
        location.href='/builder/content';
        return;
      }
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
    await app.evaluate(({session},{url,partitions,html,picker,standard,linked,script,target})=>{
      globalThis.posts=[];
      globalThis.variant='normal';
      globalThis.scheduleLoads=0;
      partitions.forEach((p,i)=>{
        session.fromPartition(p).protocol.handle('https',async request=>{
          const variant=globalThis.variant;
          if(request.method==='POST'){
            const raw=await request.text();
            const data=JSON.parse(raw.startsWith('payload=')?new URLSearchParams(raw).get('payload'):raw);
            globalThis.posts.push({...data,i,url:request.url});
            const ret={article_id:'test-123'};
            if (!i && variant==='normal' && data.title!=='定时丢失回执') ret.schedule_time=data.stamp;
            if (variant==='mismatch') ret.schedule_time=data.stamp.slice(0,11)+'08:05';
            if (data.title==='整点任务2') ret.timer_time=String(Date.parse(data.stamp+':00+08:00')/1000);
            if (variant==='select-zero-batch' || variant==='ambiguous') await new Promise(resolve=>setTimeout(resolve,90));
            return new Response('bjhpublish('+JSON.stringify({errno:0,ret})+');');
          }
          if (request.url.endsWith('/builder/content') && variant==='ambiguous') {
            // Matching title and matching time in different rows must not combine.
            const page='<ul><li><a>异常ambiguous</a> 已定时 '+target+' 19:13</li>'+
              '<li><a>其他文章</a> 已定时 '+target+' 19:12</li></ul>';
            return new Response(page,{headers:{'Content-Type':'text/html;charset=UTF-8'}});
          }
          if (request.url.endsWith('/builder/content') && variant==='select-zero-batch') {
            const item=globalThis.posts.at(-1);
            const page='<meta charset="utf-8"><ul hidden><li><a>'+item.title+'</a> 已定时 '+
              item.stamp.replace('T',' ')+'</li></ul><script>setTimeout(()=>document.querySelector("ul").hidden=false,1800)</script>';
            return new Response(page,{headers:{'Content-Type':'text/html;charset=UTF-8'}});
          }
          if(request.url!==url) return new Response('<p>模拟作品列表</p>');
          // Replace the first scheduled editor during initialization.
          // Exactly the three requested platform schedules must still arrive.
          if (variant==='normal' && ++globalThis.scheduleLoads===1) {
            return new Response('<script>location.reload()</script>',{headers:{'Content-Type':'text/html'}});
          }
          const controls=variant.startsWith('select-') ?
            linked+'<script>window.fixture="'+variant+'";window.tomorrow="'+target+'";'+script+'</script>' : i ? picker : standard;
          let content=html.replace('CONTROLS',controls).replace('NOTICE',
            variant==='ambiguous'?'发布成功':i || variant==='mismatch'?'定时发布成功':'成功');
          if (variant==='missing') content=content.replace('<span>定时发布</span>','没有定时权限');
          if (variant==='reset-declaration') content=content.replace('window.beforeDialog=',"document.getElementById('ai').checked=false;window.beforeDialog=");
          if (variant==='select-date-open') content=content.replace('.hidden=false"', '.hidden=false;openField(document.querySelector(\'.cheetah-select-selector\'))"');
          if (variant==='reset') content=content.replace('id="select-hour"','id="select-hour" onchange="this.value=0"');
          return new Response(content,{headers:{'Content-Type':'text/html;charset=UTF-8'}});
        });
      });
    },{url:EDITOR_URL,partitions:accounts.map(p=>partition(p.id)),html,picker,standard,linked,script:openField.toString(),target});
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
      for(let i=0;i<300+done.length*60;i++) {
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
    await page.check('#qs-baijiahao-ai');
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
    assert.match(await page.locator('#qs-head').innerText(),/AI 声明已开启/);
    assert.deepEqual(await posts(),[]);
    assert.match(await button('confirm').innerText(),/确认平台定时 3 条/);
    await press('confirm');
    await page.locator('.pv-record').first().waitFor();
    const [batch]=(await studio('batches')).batches;
    const result=await waitFor(batch.id,['scheduled','scheduled','scheduled']);
    assert.equal(batch.baijiahaoAI,true);
    for (const post of await posts()) assert.deepEqual(post.declaration,[true,true,1]);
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
      if (variant==='ambiguous') {
        const diagnostic=await studio('report',job.id);
        assert.ok(diagnostic.actions.some(a=>a.step==='verify-schedule'));
        assert.equal(diagnostic.submission.redirected,true);
        assert.equal(diagnostic.submission.api,'no-time');
        assert.doesNotMatch(JSON.stringify(diagnostic),/异常ambiguous|不应立即发布|test-123|https:|19:12/);
      }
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
    // Three cross-document receipts (form time, response time, late list
    // match), followed by five more on the hour. No replay on navigation.
    await app.evaluate(()=>{globalThis.variant='select-zero-batch';});
    const eight=Array.from({length:8},(_,i)=>'整点任务'+(i+1));
    const items=await studio('save',eight.map(title=>({kind:'article',title,body:'模拟整点排期'})));
    const timed=await studio('preview',{articles:items.map(id=>({id,revision:1})),accounts:[accounts[1].id],mode:'round',baijiahaoAI:true,
      schedule:{mode:'interval',scope:'shared',cap:0,date:target,time:'15:00',minutes:60,from:'00:00',to:'23:59'}});
    await studio('confirm',timed.id);
    const processed=await waitFor(timed.id,eight.map(()=>'scheduled'));
    assert.match(processed[0].receipt,/稿件/);
    assert.match(processed[1].receipt,/稿件/);
    assert.match(processed[2].receipt,/作品列表/);
    for (const post of (await posts()).slice(7)) assert.deepEqual(post.declaration,[true,true,1]);
    assert.deepEqual((await posts()).slice(7).map(t=>[t.title,t.stamp,t.opens]),
      eight.map((title,i)=>[title,target+'T'+(15+i)+':00',1]));
    const scenarios=[
      ['select-zero-delay','08:00',1], ['select-zero-keys','09:00',1],
      ['select-zero-disabled','10:00',1,'目标选项已禁用'], ['select-zero-middle','11:19',1],
      ['select-zero-last','23:59',1],
      ['select-date-portal','03:25',1], ['select-date-broken','04:25',1], ['select-date-enter','05:25',1],
      ['select-date-open','06:25',1], ['select-date-foreign','07:25',1,'菜单与其他控件关联'],
      ['select-delay','10:25',1], ['select-unlinked','12:25',1], ['select-retry','13:25',2], ['select-virtual','14:25',1],
      ['select-disabled','15:25',1,'目标选项已禁用'], ['select-drift','16:25',null,'提交前回读'],
      ['select-ambiguous','17:25',1,'无法确定对应的下拉菜单'], ['select-empty','18:25',3,'选项未加载完成']
    ];
    for (const [variant,clock,attempts,reason] of scenarios) {
      await app.evaluate((_,v)=>{globalThis.variant=v;},variant);
      const title='定时选项'+variant, count=(await posts()).length;
      const [id]=await studio('save',[{title,body:'测试私密正文',kind:'article'}]);
      const ticket=await studio('preview',{articles:[{id,revision:1}],accounts:[accounts[1].id],mode:'round',
        schedule:{mode:'once',scope:'account',cap:0,date:target,time:clock}});
      await studio('confirm',ticket.id);
      const [job]=await waitFor(ticket.id,[reason?'blocked':'scheduled']);
      const sent=(await posts()).slice(count);
      if (!reason) {
        assert.deepEqual(sent.map(t=>[t.title,t.stamp,t.opens]),[[title,target+'T'+clock,attempts]]);
        continue;
      }
      assert.deepEqual(sent,[]);
      const detail=await studio('report',job.id), last=detail.actions.at(-1);
      assert.equal(detail.phase,'prepare');
      assert.equal(last.field,variant.startsWith('select-date-')?'date':variant==='select-drift'?'hour':'minute');
      assert.equal(last.attempt,attempts??undefined);
      assert.ok(last.reason.includes(reason),last.reason);
      assert.ok(!detail.actions.some(a=>a.step==='confirm-schedule'));
      assert.doesNotMatch(JSON.stringify(detail),/定时选项|测试私密正文|百家号乙|https:|18:25|PRIVATE_/);
      if (variant==='select-date-foreign') {
        assert.deepEqual(last.menu,{relation:'foreign',count:1,expanded:true,options:0});
        assert.equal(detail.page.scheduleMenus.length,2);
      }
      if (variant==='select-empty') {
        assert.deepEqual(detail.actions.filter(a=>a.reason).map(a=>a.attempt),[1,2,3]);
        await press('mode','history');
        await press('pv-more',ticket.id);
        await press('report',job.id);
        assert.match(await page.locator('#qs-dialog').innerText(),/分钟 · 第 3 次选择 · 选项未加载完成/);
        assert.deepEqual(JSON.parse(await page.locator('#qs-report').inputValue()),detail);
      }
    }
    // A dialog-triggered re-render that silently resets the declaration
    // must stop before the final scheduled publish, even with the right time.
    await app.evaluate(()=>{globalThis.variant='reset-declaration';});
    const count=(await posts()).length;
    const [ai]=await studio('save',[{title:'定时重置声明',kind:'article',body:'测试声明'}]);
    const plan=await studio('preview',{articles:[{id:ai,revision:1}],accounts:[accounts[0].id],mode:'round',baijiahaoAI:true,
      schedule:{mode:'once',scope:'account',cap:0,date:target,time:'23:37'}});
    await studio('confirm',plan.id);
    const [stopped]=await waitFor(plan.id,['blocked']);
    assert.match(stopped.note,/AI 声明与计划不符/);
    assert.equal((await posts()).length,count);
    assert.ok((await posts()).every(t=>t.url.includes('/pcui/article/publish')&&t.stamp));
    assert.deepEqual(errors,[]);
    console.log('Native editor scheduling: date portals, stale links, entrance animations, exact time, delayed and overlapping lists, bounded retries, scoped confirmation, calendar, diagnostics and ambiguous receipts passed.');
  } catch (err) {
    if (page) console.error(errors,await page.locator('#qiye-studio').innerText({timeout:1000}).catch(()=>'')); throw err;
  } finally { await app.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;})
  .finally(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
