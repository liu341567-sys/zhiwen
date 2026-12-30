'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync,rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Studio } = require('../src/publishing/store');
const { Publisher } = require('../src/publishing/service');
const { accountPlatform,editors } = require('../src/publishing/plan');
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
  for (const patch of [{accounts:['T','B']},{platform:'baijiahao'},{toutiaoAI:1},{baijiahaoAI:false},
    {schedule:{mode:'interval'}},{schedule:null}]) {
    assert.throws(()=>store.plan({...req,...patch},accounts),/同一平台|声明|立即发布/);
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
