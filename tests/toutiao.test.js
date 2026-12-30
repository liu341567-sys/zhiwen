'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync,rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Studio } = require('../src/publishing/store');
const { Publisher } = require('../src/publishing/service');
const { accountPlatform,editors } = require('../src/publishing/plan');
const timing=require('../src/publishing/schedule');
const { inspect } = require('../src/publishing/preflight');
const { isNewArticle,receipt } = require('../src/publishing/toutiao');
const { createToutiaoUpload } = require('../src/publishing/toutiao-upload');

const accounts=[
  {id:'B',name:'百家',platformId:'baijiahao'},
  {id:'T',name:'头条',platformId:'toutiao'},
  {id:'L',name:'自定义',startUrl:'https://mp.toutiao.com/profile_v4/index'}
];
const article=title=>({kind:'article',title,body:'小节\n内容',headings:[{line:0,level:2}]});
const request=(ids,targets=['T','L'])=>({mode:'round',accounts:targets,articles:ids.map(id=>({id,revision:1}))});

test('Toutiao cover confirmations accept exact actions and single selections only',()=>{
  const {selection}=createToutiaoUpload({});
  const action=innerText=>selection({innerText});
  for (const text of ['确 定','确认','完成']) assert.equal(action(text),'plain');
  for (const text of ['确定（1）','完成 ( 1 / 1 )','确定 1 张','确认（1／1）']) assert.equal(action(text),'single');
  for (const text of ['确定 (0/1)','完成(2)','确定（3张）','确定(1/3)']) assert.equal(action(text),'wrong-count');
  for (const text of ['确认发布','确认定时','确定发布 (1)','继续','本地上传','取消','保存草稿']) assert.equal(action(text),null);
});

test('Toutiao only accepts a new graphic editor on its creator host',()=>{
  const entry=editors.toutiao.url;
  assert.ok(isNewArticle(entry));
  assert.ok(isNewArticle(entry+'?from=menu'));
  for (const raw of [entry+'?pgc_id=0',entry+'?from=menu&article_id=1',entry+'#draft',
    entry+'/1',entry.replace('mp.','evil@mp.'),entry.replace('com','com.example'),editors.baijiahao.url,'invalid']) {
    assert.equal(isNewArticle(raw),false,raw);
  }
  assert.equal(accountPlatform(accounts[2]),'toutiao');
  for (const startUrl of ['https://www.toutiao.com/','https://mp.toutiao.com.evil/','http://mp.toutiao.com/'])
    assert.equal(accountPlatform({startUrl}),null);
  assert.equal(accountPlatform({...accounts[2],platformId:'douyin'}),null);
});

test('Toutiao title rules are scoped to the plan, with no truncation or fallback to immediate',t=>{
  const store=new Studio(':memory:');
  t.after(()=>store.close());
  const title='栖'.repeat(29)+'🌱';
  assert.equal(inspect(article(title),{platform:'toutiao'}).blocked,false);
  assert.deepEqual(inspect(article('单'),{platform:'toutiao'}).issues.map(i=>i.type),['title','cover']);
  const ids=store.save([article(title+'多')]);
  const req=request(ids);
  assert.throws(()=>store.plan(req,accounts),/2–30/);
  assert.equal(store.plan(request(ids,['B']),accounts).platform,'baijiahao');
  req.articles[0].edit={title};
  assert.equal(store.plan(req,accounts).platform,'toutiao');
  assert.equal(store.read(ids[0]).title,title+'多');
  for (const patch of [{platform:'baijiahao'},{toutiaoAI:1},{baijiahaoAI:false},
    {schedule:{mode:'interval'}},{schedule:null}]) {
    assert.throws(()=>store.plan({...req,...patch},accounts),/目标平台不一致|声明|排期范围/);
  }
  assert.equal(store.batches().length,0);
});

test('A reviewed Toutiao declaration stays bound to its accounts through round robin, restart and history',t=>{
  const dir=mkdtempSync(join(tmpdir(),'qiye-tt-'));
  const file=join(dir,'store.sqlite');
  let store=new Studio(file);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const ids=store.save([article('第一篇'),article('第二篇'),article('第三篇')]);
  const base=request(ids);
  store.enqueue('legacy',store.plan(request(ids,['B']),accounts));
  store.db.exec('ALTER TABLE batches DROP COLUMN platform; ALTER TABLE batches DROP COLUMN toutiaoAI');
  store.close();
  store=new Studio(file);
  assert.equal(store.batches()[0].platform,'baijiahao');
  const queue=new Publisher({store,profiles:()=>accounts});
  queue.kick=()=>{};
  const input={...base,toutiaoAI:true,platform:'toutiao'};
  const preview=queue.preview(input);
  assert.equal(preview.toutiaoAI,true);
  assert.equal(preview.baijiahaoAI,null);
  assert.deepEqual(preview.tasks.map(t=>t.profileId),['T','L','T']);
  input.toutiaoAI=false;
  assert.throws(()=>queue.confirm(preview.id),/AI 声明/);
  input.toutiaoAI=true;
  queue.confirm({id:preview.id,toutiaoAI:false});
  // Simulate the schema shipped before per-job platforms.
  store.db.exec('ALTER TABLE jobs DROP COLUMN platform');
  store.close();
  store=new Studio(file);
  const current=store.batches().find(b=>b.id===preview.id);
  assert.equal(current.platform,'toutiao');
  assert.equal(current.toutiaoAI,true);
  assert.equal(current.timed,0);
  store.control({action:'resume',batch:current.id});
  const first=store.next();
  assert.equal(first.platform,'toutiao');
  assert.equal(first.toutiaoAI,true);
  assert.equal(first.baijiahaoAI,null);
  assert.deepEqual(first.headings,[{line:0,level:2}]);
  assert.equal(store.read(ids[0]).toutiaoAI,undefined);
  const every=store.plan({...base,mode:'all'},accounts,true);
  assert.equal(every.tasks.length,6);
  assert.equal(every.toutiaoAI,false);
});

test('Mixed plans allocate by platform, global rotation or every account and persist the exact platforms and declarations',t=>{
  const dir=mkdtempSync(join(tmpdir(),'qiye-mixed-'));
  const file=join(dir,'store.sqlite');
  let store=new Studio(file);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const ids=store.save([article('早春'),article('夏日'),article('深秋')]);
  const base={...request(ids,['B','T','L']),baijiahaoAI:true,toutiaoAI:false};
  const byMode=(mode,extra={})=>store.plan({...base,mode,...extra},accounts);
  assert.deepEqual(byMode('round').tasks.map(j=>j.profileId),['B','T','L']);
  assert.deepEqual(byMode('all').tasks.map(j=>j.profileId),['B','T','L','B','T','L','B','T','L']);
  const slot=ids[0]+'@toutiao';
  assert.throws(()=>byMode('platform',{overrides:{[slot]:'B'}}),/不符/);
  const override=byMode('platform',{overrides:{[slot]:'L'},removed:[ids[1]+'@B']});
  assert.deepEqual(override.tasks.map(j=>j.profileId),['B','L','L','B','T']);
  const [long]=store.save([article('题'.repeat(35))]);
  const content=request([long,ids[0]],['B','T']);
  assert.equal(store.plan(content,accounts).tasks.length,2);
  assert.throws(()=>store.plan({...content,mode:'platform'},accounts),/今日头条.*2–30/);
  const filtered=request([long],['T','B']);
  filtered.articles[0].position=1;
  assert.equal(store.plan(filtered,accounts).tasks[0].profileId,'B');
  filtered.articles[0].position=-1;
  assert.throws(()=>store.plan(filtered,accounts),/文章顺序/);
  const date=timing.date(Date.now()+2*timing.day);
  const schedule={date,mode:'interval',time:'12:00',minutes:60,scope:'account',cap:0,from:'09:00',to:'20:00',
    pins:{[slot]:date+'T11:00'}};
  const publisher=new Publisher({store,profiles:()=>accounts});
  publisher.kick=()=>{};
  const preview=publisher.preview({...base,mode:'platform',schedule});
  assert.equal(preview.platform,'mixed');
  assert.deepEqual(preview.tasks.map(j=>j.profileId),['B','T','B','L','B','T']);
  assert.equal(new Set(preview.tasks.map(j=>j.timeKey)).size,6);
  assert.equal(preview.tasks[1].scheduledAt,timing.parse(date+'T11:00'));
  assert.equal(preview.tasks[0].scheduledAt,timing.parse(date+'T12:00'));
  publisher.confirm(preview.id);
  store.close();
  store=new Studio(file);
  assert.equal(store.batches()[0].platform,'mixed');
  assert.equal(store.batches()[0].total,6);
  assert.equal(store.jobs({batch:preview.id,search:'头条号'}).total,3);
  assert.equal(store.jobs({batch:preview.id,search:'百家号'}).total,3);
  store.control({batch:preview.id,action:'resume'});
  for (let i=0;i<6;i++) {
    const task=store.next();
    const b=task.profileId==='B';
    assert.equal(task.platform,b?'baijiahao':'toutiao');
    assert.equal(task.baijiahaoAI,b?true:null);
    assert.equal(task.toutiaoAI,b?null:false);
    assert.equal(task.scheduledAt,preview.tasks.find(j=>j.mediaId===task.mediaId&&j.profileId===task.profileId).scheduledAt);
    store.transition(task.id,'queued','preparing');
    store.transition(task.id,'preparing','submitting');
    store.transition(task.id,'submitting','scheduled');
  }
  assert.equal(store.next(),undefined);
});

test('Toutiao schedule needs the correct time on the final publish request or response',()=>{
  const at=timing.parse('2027-02-03T14:00');
  const now=at-90*timing.minute;
  assert.equal(timing.problem(at,now,'baijiahao'),'');
  assert.match(timing.problem(at,now,'toutiao'),/2 小时/);
  const tasks=[1,2].map(k=>({timeKey:String(k),scheduledAt:at+k*timing.hour,platform:'toutiao',profileId:'T'}));
  assert.deepEqual(timing.compact(tasks,[{scheduledAt:at,platform:'baijiahao',profileId:'B'}],
    {scope:'shared'},[],now),{});
  const headers={'content-type':'application/x-www-form-urlencoded'};
  const accept=postData=>receipt.acceptPost({headers,postData},at);
  assert.ok(accept('type=article&save=1&timer_status=1&timer_time='+at/1000));
  for (const value of ['save=0&timer_status=1','save=1','save=1&timer_status=0','save=1&timer_status=1&is_app_preview=1',
    'save=1&timer_status=1&source=29','save=1&timer_status=1&timer_status=1']) assert.equal(accept(value),false);
  const parse=(data,sent)=>receipt.parse(JSON.stringify({code:0,data:{article_id:'42',...data}}),at,sent);
  assert.equal(parse({}).state,'no-time');
  assert.equal(parse({},'matched').state,'form-confirmed');
  assert.equal(parse({timer_time:at/1000}).state,'confirmed');
  for (const data of [{timer_time:at+60000},{status:'published'},{timer_status:0},{is_draft:true},{is_scheduled:false}])
    assert.ok(!parse(data,'matched').receipt);
  assert.ok(!parse({timer_time:at},'different').receipt);
});

test('Only an immediate published article can supply the Toutiao receipt, never a preview or autosave',()=>{
  const url='https://mp.toutiao.com/mp/agw/article/publish?source=mp&type=article';
  assert.equal(receipt.match(url),true);
  assert.equal(receipt.match(url.replace('type=article','type=video')),false);
  assert.equal(receipt.match(url.replace('mp.toutiao.com','mp.toutiao.com.example')),false);
  const headers={'Content-Type':'application/x-www-form-urlencoded;charset=utf-8'};
  const accept=postData=>receipt.acceptPost({headers,postData});
  assert.equal(accept('type=article&content=abc&save=1&timer_status=0'),true);
  for(const value of ['save=0','save=0&save=1','save=1&is_app_preview=1','timer_status=1&save=1',
    'type=video&save=1','title=save=1','body=foo%26save%3D1','',undefined]) assert.equal(accept(value),false);
  const parse=body=>receipt.parse(JSON.stringify(body));
  const result={code:0,err_no:0,data:{pgc_id:'12345678901234567890'}};
  assert.equal(parse(result).state,'accepted');
  assert.equal(parse(result).receipt.includes(result.data.pgc_id),false);
  for(const patch of [{code:7},{err_no:9},{data:{draft_id:'33'}},{data:{pgc_id:'0'}},{data:{pgc_id:'4',status:'draft'}},
    {message:'保存成功'},{success:false},{data:{article_id:8,is_draft:true}}]) assert.ok(!parse({...result,...patch}).receipt);
  assert.ok(!receipt.parse('<html>').receipt);
});
