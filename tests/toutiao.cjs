'use strict';

// Real isolated Electron windows with local HTTPS handlers. No account,
// image, editor request or publication leaves the temporary test profile.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const { _electron }=require('playwright-core');
const { ProfileStore,partitionFor }=require('../src/profile-store');
const { partition }=require('../src/publishing/editor-session');
const { Studio }=require('../src/publishing/store');
const timing=require('../src/publishing/schedule');
const { editors }=require('../src/publishing/plan');
const root=path.resolve(__dirname, '..');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'qiye-toutiao-'));
const profiles=new ProfileStore(directory);
const bjh=profiles.create({name:'百家号测试',platformId:'baijiahao'});
const tt=['甲','乙'].map(name=>profiles.create({name:'头条号'+name,platformId:'toutiao'}));
const store=new Studio(path.join(directory,'studio-v2.sqlite'));
const articles=['春日游记','夏日游记'].map(title=>({kind:'article',title,body:'一段旅程\nPRIVATE_BODY <示例>',headings:[{line:0,level:2}]}));
store.save(articles);
store.close();

const date=timing.date(Date.now()+2*timing.day);
const at=timing.parse(date+'T14:00');
const baijiahao=`<!doctype html><meta charset="utf-8">
<div class="input-box"><textarea maxlength="64"></textarea></div>
<div class="edui-editor"><iframe srcdoc="<body class=news-editor-pc contenteditable=true></body>"></iframe></div>
<label class="cheetah-radio-wrapper"><input type="radio" name="mode">无图</label>
<label class="cheetah-checkbox-wrapper"><input type="checkbox" id="declare">采用 AI 生成内容</label>
<div class="editor-component-operator">
  <button onclick="document.querySelector('.cheetah-modal').hidden=false">定时发布</button>
  <button onclick="fetch('/wrong',{method:'POST'})">发布</button>
</div>
<div class="cheetah-modal" hidden>定时发布<input type="datetime-local"><button onclick="send()">定时发布</button></div>
<script>
  function send(){
    const time=document.querySelector('[type=datetime-local]').value;
    fetch('/pcui/article/publish',{method:'POST',body:new URLSearchParams({timer_time:time,save:1,
      test:JSON.stringify({ai:document.getElementById('declare').checked,time})})});
  }
</script>`;

const editor=`<!doctype html><meta charset="utf-8">
<style>.ProseMirror,.article-cover-add {min-height:35px} img{width:40px}</style>
<div class="article-title"><textarea placeholder="请输入文章标题（2～30个字）"></textarea></div>
<div contenteditable="true" class="ProseMirror"><p><br></p></div>
<input type="file" id="bodyUpload">
<div class="article-cover">
 <label class="byte-radio"><input type="radio" name="mode" checked>单图</label>
 <label class="byte-radio"><input type="radio" name="mode">无封面</label>
 <div class="article-cover-images"><div class="article-cover-add">添加封面</div></div>
</div>
<label class="byte-checkbox"><input type="checkbox" id="origin">声明首发</label>
<label class="byte-checkbox"><input type="checkbox" id="quote" hidden>引用AI</label>
<button class="publish-btn" id="schedule">定时发布</button>
<button class="publish-btn" id="preview">预览并发布</button>
<div role="status">发布成功</div>
<script>
  const field=document.querySelector('textarea'),body=document.querySelector('.ProseMirror');
  const add=document.querySelector('.article-cover-add'),quote=document.getElementById('quote');
  const endpoint='/mp/agw/article/publish?source=mp&type=article';
  const send=values=>fetch(endpoint,{method:'POST',body:new URLSearchParams(values)});
  let pastes=0,cover='',src='';
  if (window.test==='strict') document.body.insertAdjacentHTML('afterbegin',
    '<div class="syl-editor-toolbar"><div class="syl-toolbar-tool header static">'+
    '<button class="syl-toolbar-button">标题</button></div></div>');
  if (window.test==='existing') body.textContent='PRIVATE_OLDER';
  if (window.test==='login') document.body.insertAdjacentHTML('beforeend','<input type="password">');
  if (window.test==='locked') quote.disabled=true;
  if (window.test==='label') quote.parentElement.onclick=e=>{e.preventDefault();quote.checked=!quote.checked;};
  if (window.test==='uncheck') quote.checked=true;
  if (window.test==='late') quote.onchange=()=>{body.lastElementChild.textContent+='改';};
  body.onpaste=e=>{
    e.preventDefault();
    pastes++;
    body.innerHTML=e.clipboardData.getData('text/html');
    if (window.test==='flatten') body.innerHTML=body.innerHTML.replaceAll('h2>','p>');
    if (window.test==='strict') body.innerHTML=body.innerHTML.replaceAll(/h[2-6]>/g,'p>');
    if (window.test==='native') {
      // Asynchronous normalization removes blank spacer blocks and uses one
      // section style. During the transaction only plain text is visible.
      const html=body.innerHTML.replaceAll('<p><br></p>','')
        .replaceAll(/<h[1-6]>/g,'<h1 class="pgc-h-forward-slash"><span>')
        .replaceAll(/<[/]h[1-6]>/g,'</span></h1>');
      body.textContent=body.textContent;
      setTimeout(()=>{body.innerHTML='<div>'+html+'</div>';},720);
    }
    if (window.test==='mutated') body.lastElementChild.textContent+='改';
    if (window.test==='missing'||window.test==='plainloss') body.lastElementChild.remove();
    if (window.test==='level') body.innerHTML=body.innerHTML.replaceAll('h2>','h5>');
    if (window.test==='moved') body.innerHTML=body.innerHTML.replaceAll('p>','h1>').replaceAll('h2>','p>');
    if (window.test==='media') body.insertAdjacentHTML('beforeend','<img alt="PRIVATE_EXTRA">');
  };
  add.onclick=()=>{
    const drawer=document.createElement('div');
    if (window.test.startsWith('cover-')) {
      // The action bar can be a sibling of the inner drawer. A local upload
      // button and a QR input coexist, along with unrelated page actions.
      drawer.className='byte-drawer-wrapper';
      drawer.innerHTML='<div class="byte-drawer mp-ic-img-drawer">'+
        '<div class="byte-tabs-header-title">上传图片</div><div class="upload-image-panel">'+
        '<button>扫码上传<input type="file" hidden></button>'+
        '<div data-e2e="image-upload"><button>本地上传</button><input type="file" hidden accept="image/*"></div>'+
        '<div class="pic-select-image-item"><div class="img-wrap"></div></div></div></div>'+
        '<div class="confirm-btns"><button>取消</button>'+
        (window.test==='cover-role'?'<div role="button" aria-disabled="true">完成</div>':'<button disabled>确定（0/1）</button>')+'</div>';
      document.body.append(drawer);
      const action=drawer.querySelector('.confirm-btns');
      const ok=action.lastElementChild;
      const unexpected=()=>send({save:1,unexpected:1});
      action.firstElementChild.onclick=unexpected;
      drawer.querySelector('input').onchange=unexpected;
      const local=drawer.querySelector('[data-e2e="image-upload"] input');
      let uploads=0, clicks=0, active=false;
      // The drawer ignores a synthetic change or a file set before activation.
      ok.hidden=true;
      drawer.querySelector('[data-e2e="image-upload"] button').onclick=()=>{
        if (active) return unexpected();
        active=true;
        if (window.test==='cover-wrong-input') drawer.querySelector('input').click();
        else if (window.test!=='cover-resident') local.click();
      };
      local.onchange=e=>{
        if(!active || !e.isTrusted) return;
        ok.hidden=false;
        if (++uploads!==1) return unexpected();
        const file=local.files[0];
        cover=file.type;src=URL.createObjectURL(file);
        const tile=drawer.querySelector('.pic-select-image-item');
        if (window.test==='cover-error') {
          tile.innerHTML='<span class="size-err">PRIVATE_IMAGE_NAME.jpg</span>';
          return;
        }
        const img=new Image();
        img.onload=()=>{
          ok.disabled=false;
          ok.setAttribute('aria-disabled','false');
          if (window.test!=='cover-role') ok.textContent='确定（1/1）';
          if (window.test==='cover-select') {
            ok.disabled=true;
            ok.textContent='确定（0/1）';
            img.onclick=()=>{
              img.onclick=unexpected;
              ok.disabled=false;
              ok.textContent='确定（1/1）';
            };
          }
          if (window.test==='cover-ambiguous') {
            const extra=ok.cloneNode(true);
            extra.onclick=unexpected;
            action.append(extra);
          }
          tile.setAttribute('aria-busy','true');
          setTimeout(()=>tile.removeAttribute('aria-busy'),900);
        };
        img.onclick=unexpected;
        tile.querySelector('.img-wrap').append(img);
        img.src=src;
      };
      ok.onclick=()=>{
        if (++clicks!==1 || !src || drawer.querySelector('[aria-busy=true]')) return unexpected();
        if (window.test!=='cover-missing') {
          const img=new Image();img.src=src;add.replaceWith(img);
        }
        drawer.remove();
      };
      return;
    }
    drawer.className='byte-drawer';
    drawer.innerHTML='<span class="byte-tabs-header-title">上传图片</span>'+
      '<input hidden type="file" class="local-file"><input hidden type="file" class="scan">'+
      '<div class="byte-drawer-footer"><button disabled>确定</button></div>';
    document.body.append(drawer);
    const ok=drawer.querySelector('button');
    drawer.querySelector('.local-file').onchange=e=>{
      const file=e.target.files[0];
      cover=file.type;src=URL.createObjectURL(file); ok.disabled=false;
    };
    ok.onclick=()=>{
      const img=new Image();img.src=src;add.replaceWith(img);drawer.remove();
    };
  };
  document.getElementById('schedule').onclick=()=>{
    if (!window.test.startsWith('timer')) return send({save:1,unexpected:1});
    const modal=document.createElement('div');
    const inline=window.test!=='timer-direct';
    modal.className=inline?'editor-footer':'byte-modal';
    document.getElementById('preview').hidden=true;
    modal.innerHTML='定时发布<div class="common-timing-picker"><span class="publish-time"></span></div>'+
      '<button class="byte-btn-primary">'+(window.test==='timer-direct'?'定时发布':'预览并定时发布')+'</button>';
    document.body.append(modal);
    const values=['${+date.slice(5,7)}月${+date.slice(8)}日','14','00'];
    const selected=[];
    ['day','hour','minute'].forEach((field,i)=>{
      const control=document.createElement('div');
      control.className='byte-select '+field+'-select';
      control.innerHTML='<span class="byte-select-view">请选择</span>';
      modal.querySelector('.common-timing-picker').append(control);
      const view=control.firstElementChild;
      view.onclick=()=>{
        const menu=document.createElement('div');
        menu.className='byte-select-popup';
        menu.innerHTML='<div class="byte-select-popup-inner"><div class="byte-select-option">无效</div>'+
          '<div class="byte-select-option">'+values[i]+'</div></div>';
        document.body.append(menu);
        menu.querySelector('.byte-select-option').onclick=()=>send({save:1,unexpected:1});
        menu.firstElementChild.lastElementChild.onclick=()=>{
          view.innerText=values[i]; selected.push(values[i]); menu.remove();
          if (i===2) modal.querySelector('.publish-time').innerText='将于 ${date} '+
            (window.test==='timer-wrong'?'14:01':'14:00')+' 发布';
        };
      };
    });
    const submit=()=>send({save:1,timer_status:1,timer_time:${at/1000},type:'article',
      test:JSON.stringify({selected,ai:quote.checked,cover,time:'${date}T14:00'})});
    modal.querySelector('button').onclick=()=>{
      if (window.test==='timer-direct') return submit();
      modal.querySelector('button').remove();
      document.body.insertAdjacentHTML('beforeend','<button>返回编辑</button><button id="confirm">确认发布</button>');
      document.getElementById('confirm').onclick=submit;
    };
  };
  document.getElementById('preview').onclick=async()=>{
    await send({save:0,is_app_preview:1});
    const confirm=document.createElement('button');
    confirm.className='publish-btn';confirm.innerText='确认发布';document.body.append(confirm);
    confirm.onclick=async()=>{
      const current={title:field.value,body:body.textContent,heading:body.firstElementChild.tagName,
        levels:[...body.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(el=>el.tagName),
        cover,pastes,ai:quote.checked,first:document.getElementById('origin').checked,
        noCover:document.querySelectorAll('.byte-radio input')[1].checked,
        cookie:document.cookie,prior:localStorage.getItem('prior')};
      localStorage.setItem('prior','should disappear');
      await send({save:1,timer_status:0,type:'article',test:JSON.stringify(current)});
      if (window.test==='lost') location.replace('/profile_v4/graphic/articles');
    };
  };
</script>`;

async function run(){
  const app=await _electron.launch({chromiumSandbox: true,args: [path.join(root,'tests/electron-launch.cjs')],
    cwd:root,env:{...process.env,QIYE_DATA_DIR:directory}});
  let page;
  const errors=[];
  try {
    await app.evaluate(async ({session},{entry,editor,partitions,baijiahao,bjhEntry})=>{
      globalThis.scenario={name:'normal',posts:[],previews:0,collectorPosts:0};
      for(const [i,{account,worker}] of partitions.entries()) {
        const own=session.fromPartition(account);
        await own.cookies.set({url:i===2?bjhEntry:entry,name:'PRIVATE_TT',value:'PRIVATE_'+i});
        for(const s of [own,session.fromPartition(worker,{cache:false})]) {
          s.protocol.handle('https',async req=>{
            const test=globalThis.scenario;
            if (req.method==='POST') {
              if (s===own) test.collectorPosts++;
              const params=new URLSearchParams(await req.text());
              if (i===2) {
                test.posts.push({i,...JSON.parse(params.get('test')||'{}')});
                return Response.json({errno:0,ret:{article_id:'54321',timer_time:params.get('timer_time')}});
              }
              if (params.get('save')==='1') {
                test.posts.push({i,...JSON.parse(params.get('test')||'{}')});
                if (test.name==='lost') return Response.json({code:0,data:{draft_id:'123'}});
              } else test.previews++;
              return Response.json({code:0,data:{pgc_id:'12345678901234567890'}});
            }
            const html=req.url.startsWith(bjhEntry) ? baijiahao : req.url.startsWith(entry) ? editor.replace('<script>','<script>window.test='+JSON.stringify(test.name)+';') : '内容管理';
            return new Response(html,{headers:{'Content-Type':'text/html;charset=UTF-8'}});
          });
        }
      }
    },{editor,baijiahao,bjhEntry:editors.baijiahao.url,entry:editors.toutiao.url,partitions:[...tt,bjh].map(a=>({account:partitionFor(a.id),worker:partition(a.id)}))});
    for(let n=0;n<200&&!page;n++){
      page=app.windows().find(p=>p.url().endsWith('/renderer/index.html'));
      if(!page) await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.ok(page);
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(12000);
    const studio=(cmd,input)=>page.evaluate(([cmd,input])=>window.browserAPI.studio(cmd,input),[cmd,input]);
    const current=()=>app.evaluate(()=>globalThis.scenario);
    const button=(key,id)=>page.locator('[data-do="'+key+'"]'+(id!=null?'[data-id="'+id+'"]':'')).first();
    const idle=()=>page.locator('#qiye-studio:not([aria-busy])').waitFor();
    const press=async(...args)=>{await button(...args).click();await idle();};
    async function finished(batch) {
      for(let n=0;n<400;n++){
        const {rows}=await studio('jobs',{batch});
        if (rows.length && rows.every(j=>!['queued','preparing','submitting'].includes(j.state))) return rows;
        await page.waitForTimeout(120);
      }
      throw new Error('Toutiao queue timed out');
    }
    await page.click('#publishing-navigation');
    await press('mode','send');
    await press('pv-open');await press('pv-all');await press('pv-apply');
    await press('accounts');
    assert.equal(await page.locator('[data-pick]').count(),1);
    await page.locator('[data-pick]').first().check();
    await press('platform','toutiao');
    assert.ok(await button('information').isEnabled());
    assert.equal(await page.locator('[data-pick]').count(),2);
    assert.equal(await page.locator('[data-pick="'+bjh.id+'"]').count(),0);
    await page.check('#qs-page');
    await idle();
    assert.equal(await page.inputValue('#qs-spread'),'platform');
    await page.check('#qs-only');
    assert.equal(await page.locator('[data-pick]:checked').count(),3);
    await page.uncheck('#qs-only');
    await press('information');
    assert.match(await page.locator('#qs-head').innerText(),/2–30/);
    assert.match(await page.locator('#qs-head').innerText(),/头条可能统一小标题样式/);
    await press('tune');
    await page.fill('#qs-title-input','长'.repeat(31));
    assert.match(await page.locator('#qs-title-count').innerText(),/31 \/ 30.*调整/);
    await press('dismiss');
    await page.check('#qs-toutiao-ai');
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),press('cover-default')]);
    await chooser.setFiles(path.join(root,'src/assets/qiye.png'));
    await page.locator('.cv-picture').waitFor();
    assert.equal(await page.isChecked('#qs-baijiahao-ai'),false);
    assert.match(await page.locator('#qs-head').innerText(),/2–64/);
    await press('timeline');
    await press('sc-mode','interval');
    await press('review');
    const rowsCount=async n=>assert.equal(await page.locator('.rv-row').count(),n);
    await rowsCount(4);
    await press('assign');
    assert.equal(await page.locator('#qs-options button').count(),2);
    await press('dismiss');
    for (const [choice,n] of [['all',6],['round',2],['platform',4]]) {
      await page.selectOption('#qs-spread',choice);
      await idle();
      await rowsCount(n);
    }
    await press('back');
    await press('sc-mode','now');
    await press('back');await press('back');
    await press('platform','baijiahao');
    await page.uncheck('#qs-page');
    await press('platform','toutiao');
    await page.check('#qs-page');
    await press('information');
    await page.locator('.cv-picture').waitFor();
    assert.equal(await page.isChecked('#qs-toutiao-ai'),true);
    await page.check('#qs-toutiao-ai');
    await press('timeline');await press('review');
    assert.equal(await page.locator('.rv-row').count(),2);
    assert.match(await page.locator('#qs-steps').innerText(),/排期/);
    assert.match(await page.locator('#qs-head').innerText(),/今日头条.*AI 声明已开启/s);
    await press('back');await press('back');
    assert.ok(await page.isChecked('#qs-toutiao-ai'));
    await press('timeline');await press('review');
    await press('confirm');
    const [plan]=(await studio('batches')).batches;
    const rows=await finished(plan.id);
    assert.equal(plan.platform,'toutiao');
    assert.deepEqual(rows.map(j=>j.state),['submitted','submitted'],JSON.stringify(rows));
    const state=await current();
    assert.equal(state.previews,2);
    assert.equal(state.posts.length,2);
    assert.equal(new Set(state.posts.map(p=>p.i)).size,2);
    for(const [i,post] of state.posts.entries()) {
      assert.equal(post.cookie,'PRIVATE_TT=PRIVATE_'+post.i);
      assert.equal(post.title,rows[i].title);
      assert.equal(post.body,'一段旅程PRIVATE_BODY <示例>');
      assert.equal(post.heading,'H2');
      assert.equal(post.pastes,1);
      assert.equal(post.ai,true);
      assert.equal(post.first,false);
      assert.equal(post.cover,'image/jpeg');
      assert.equal(post.noCover,false);
      assert.equal(post.prior,null);
    }

    assert.match(await page.locator('.pv-record').first().innerText(),/今日头条/);
    const cover=await studio('cover',new Uint8Array(fs.readFileSync(path.join(root,'src/assets/qiye.png'))));
    for (const scenario of ['timer','timer-wrong','timer-direct']) {
      await app.evaluate((_,key)=>{globalThis.scenario.name=key;},scenario);
      const mixed=scenario==='timer', mismatch=scenario==='timer-wrong';
      const [id]=await studio('save',[{kind:'article',body:'正文',title:'定时测试'+scenario,cover:mixed?'':cover}]);
      const schedule={mode:'once',scope:'account',time:'14:00',date,cap:0};
      const before=await current();
      const {id:batch}=await studio('preview',{articles:[{id,revision:1}],accounts:mixed?[bjh.id,tt[0].id]:[tt[1].id],
        mode:'platform',schedule,...(mixed?{baijiahaoAI:true}:{}),toutiaoAI:false});
      await studio('confirm',batch);
      const tasks=await finished(batch),after=await current();
      assert.deepEqual(tasks.map(j=>j.state),mismatch?['blocked']:mixed?['scheduled','scheduled']:['scheduled'],JSON.stringify(tasks));
      assert.deepEqual(tasks.map(j=>j.platform),mixed?['baijiahao','toutiao']:['toutiao']);
      assert.equal(after.previews,before.previews);
      const sent=after.posts.slice(before.posts.length);
      assert.equal(sent.length,mismatch?0:tasks.length);
      if (mismatch) {
        const report=await studio('report',tasks[0].id);
        assert.equal(report.actions.at(-1).step,'verify-schedule');
        assert.equal(report.page.scheduleCount,0);
        assert.deepEqual(report.page.schedulePicker,{inline:true,preview:1,day:1,hour:1,minute:1,summary:1});
        await studio('control',{action:'skip',batch,id:tasks[0].id});
      }
      for (const post of sent) {
        assert.equal(post.time,date+'T14:00');
        assert.equal(post.ai,post.i===2);
        if (post.i!==2) {
          assert.equal(post.selected.join(' '),+date.slice(5,7)+'月'+ +date.slice(8)+'日 14 00');
          if (!mixed) assert.equal(post.cover,'image/jpeg');
        }
      }
    }
    const sections={kind:'article',body:'第一个小标题\nPRIVATE_A\n\n第二个小标题\nPRIVATE_B\n末节\nPRIVATE_C',
      headings:[{line:0,level:2},{line:3,level:3},{line:5,level:6}]};
    const mismatches={flatten:'missing-heading',moved:'missing-heading',mutated:'text',missing:'count',
      level:'level',media:'media',plainloss:'count',late:'text'};
    for (const [name,expected] of [['existing','blocked'],['login','blocked'],['locked','blocked'],
      ...Object.keys(mismatches).map(key=>[key,'blocked']),['native','submitted'],['strict','submitted'],
      ['lost','verify'],['uncheck','submitted'],['label','submitted'],['plain','submitted']]) {
      await app.evaluate((_,value)=>{globalThis.scenario.name=value;},name);
      const content=['native','strict'].includes(name) ? sections :
        name.startsWith('plain') ? {kind:'article',body:'普通段落\n\nPRIVATE_BODY'} : articles[0];
      const [id]=await studio('save',[{...content,title:'PRIVATE_'+name}]);
      const {id:batch}=await studio('preview',{articles:[{id,revision:1}],accounts:[tt[0].id],mode:'round',toutiaoAI:name!=='uncheck'});
      const before=await current();
      await studio('confirm',batch);
      const [job]=await finished(batch);
      assert.equal(job.state,expected,JSON.stringify({name,job}));
      const {posts:after,previews}=await current();
      assert.equal(after.length,before.posts.length+(expected==='blocked'?0:1),name);
      assert.equal(previews,before.previews+(expected==='blocked'?0:1),name);
      if (expected!=='submitted') {
        const report=await studio('report',job.id);
        assert.equal(report.platform,'toutiao');
        assert.doesNotMatch(JSON.stringify(report),/PRIVATE_|https?:|pgc_id|PRIVATE_TT/);
        if (mismatches[name]) {
          const action=report.actions.at(-1);
          assert.equal(report.phase,'prepare');
          assert.equal(action.step,name==='plainloss'?'check-body':'check-headings');
          assert.equal(action.reason,mismatches[name]);
          if (name==='mutated') assert.equal(action.block,2);
          if (name==='missing') assert.equal(action.actualBlocks,1);
          if (name==='moved') assert.equal(action.actualHeadings,action.expectedHeadings);
        }
      }
      if (content===sections) {
        assert.equal(after.at(-1).pastes,1);
        assert.deepEqual(after.at(-1).levels,['H1','H1','H1']);
        assert.equal(after.at(-1).body,sections.body.replaceAll('\n',''));
        assert.deepEqual((await studio('read',id)).headings,sections.headings);
      }
      if (name==='flatten') {
        // Retry the same blocked job on a native one-style editor. A single
        // preview and post must suffice without re-importing the source.
        await press('pv-more',batch);
        await press('report',job.id);
        assert.match(await page.locator('#qs-dialog').innerText(),/第 1 个非空段落.*小标题变成了普通段落/);
        await press('dismiss');
        await app.evaluate(()=>{globalThis.scenario.name='native';});
        await press('retry',job.id);
        const [retried]=await finished(batch);
        assert.equal(retried.id,job.id);
        assert.equal(retried.state,'submitted');
        const retryState=await current();
        assert.equal(retryState.previews,previews+1);
        assert.equal(retryState.posts.length,after.length+1);
        assert.deepEqual(retryState.posts.at(-1).levels,['H1']);
        await press('plans');
      }
      if (name==='plain') assert.equal(after.at(-1).heading,'P');
      if (name==='label') assert.equal(after.at(-1).ai,true);
      if (name==='uncheck') {
        assert.equal(after.at(-1).ai,false);
        assert.equal(after.at(-1).noCover,true);
        assert.equal(after.at(-1).prior,null);
      }
    }
    for (const [test,reason] of [['count'],['role'],['select'],['resident'],['wrong-input','file-input'],['error','size'],['ambiguous','ambiguous'],['missing','result']]) {
      await app.evaluate((_,key)=>{globalThis.scenario.name='cover-'+key;},test);
      const [id]=await studio('save',[{...articles[0],title:'封面测试'+test,cover}]);
      const {id:batch}=await studio('preview',{articles:[{id,revision:1}],accounts:[tt[0].id],mode:'round',toutiaoAI:true});
      const before=await current();
      await studio('confirm',batch);
      const [job]=await finished(batch), after=await current();
      assert.equal(job.state,reason?'blocked':'submitted',JSON.stringify({test,job}));
      assert.equal(after.posts.length-before.posts.length,reason?0:1);
      assert.equal(after.previews-before.previews,reason?0:1);
      if (!reason) {
        assert.equal(after.posts.at(-1).cover,'image/jpeg');
        assert.equal(after.posts.at(-1).ai,true);
        continue;
      }
      const report=await studio('report',job.id);
      assert.equal(report.phase,'prepare');
      assert.equal(report.actions.at(-1).reason,reason);
      assert.equal(report.actions.filter(x=>x.step==='confirm-cover').length,test==='missing'?1:0);
      assert.doesNotMatch(JSON.stringify(report),/PRIVATE_|https?:|blob:|\.jpg/);
      if (test==='ambiguous') assert.equal(report.page.coverUpload.buttons,2);
      if (test==='error') {
        assert.equal(report.page.coverUpload.error,'size');
        await press('pv-more',batch);
        await press('report',job.id);
        assert.match(await page.locator('#qs-dialog').innerText(),/封面尺寸不符合要求/);
        await press('dismiss');
        await app.evaluate(()=>{globalThis.scenario.name='cover-count';});
        await press('retry',job.id);
        const [retry]=await finished(batch);
        assert.equal(retry.state,'submitted');
        assert.equal(retry.id,job.id);
        assert.equal((await current()).posts.length,after.posts.length+1);
        await press('plans');
      }
    }
    await app.evaluate(()=>{ globalThis.scenario.name='timer'; });
    await press('collector');
    await page.fill('#qs-collector-search','今日头条');
    assert.equal(await page.locator('[data-do=collect]').count(),2);
    await press('collect',tt[0].id);
    let collector;
    for (let i=0;i<150&&!collector;i++) {
      collector=app.windows().find(w=>w.url()===editors.toutiao.url);
      if (!collector) await page.waitForTimeout(60);
    }
    assert.ok(collector);
    await collector.locator('#qiye-collector-host').waitFor({state:'attached',timeout:12000});
    assert.equal(await collector.evaluate(()=>typeof window.browserAPI),'undefined');
    await collector.click('#preview');
    assert.equal(await collector.locator('button').filter({hasText:'确认发布'}).count(),0);
    await collector.click('#schedule');
    await collector.click('.common-timing-picker .hour-select .byte-select-view');
    await collector.locator('.byte-select-option').last().click();
    assert.equal(await collector.locator('.hour-select').innerText(),'14');
    await collector.click('.editor-footer button');
    assert.equal(await collector.locator('#confirm').count(),0);
    await collector.evaluate(()=>fetch('/mp/agw/article/publish',{method:'POST',body:'save=1'}).catch(()=>null));
    assert.equal((await current()).collectorPosts,0);
    await collector.close();
    assert.deepEqual(errors,[]);
    console.log('Toutiao: mixed accounts, platform timers, batch submit, isolated accounts, single cover actions, upload guards, retry, headings, AI, draft guard, uncertain receipt and collector passed.');
  } catch(err) {
    if(page) console.error(errors,(await page.locator('#qiye-studio').innerText({timeout:1000}).catch(()=>'' )).slice(-580));
    throw err;
  } finally {await app.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;})
  .finally(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
