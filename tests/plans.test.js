'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {Studio}=require('../src/publishing/store');
const {Publisher}=require('../src/publishing/service');
const timing=require('../src/publishing/schedule');

const profiles=['A','B'].map(id=>({id,name:'账号'+id,platformId:'baijiahao'}));
const article=i=>({kind:'article',title:'文章'+i,body:'内容'+i});
const plan=(ids,accounts=['A'])=>({
  name:'春季计划',articles:ids.map(id=>({id,revision:1})),accounts,mode:'all'
});
function setup(t){
  const store=new Studio(':memory:'), sent=[];
  const queue=new Publisher({store,profiles:()=>profiles,deliver:async (task,ctx)=>{
    ctx.beforeSubmit();
    sent.push([task.mediaId,task.profileId]);
    return 'ok';
  }});
  t.after(()=>store.close());
  return {store,queue,sent};
}

test('Baijiahao declaration is reviewed once, strictly boolean and independent from article identity',async t=>{
  const {store,queue}=setup(t);
  const ids=store.save([article(1),article(2)]);
  const request=plan(ids,['A','B']);
  for (const invalid of [1,'true',null,{}]) {
    assert.throws(()=>queue.preview({...request,baijiahaoAI:invalid}),/AI 声明/);
  }
  const input={...request,baijiahaoAI:true};
  const ticket=queue.preview(input);
  assert.equal(ticket.baijiahaoAI,true);
  input.baijiahaoAI=false;
  assert.throws(()=>queue.confirm(ticket.id),/AI 声明/);
  assert.equal(store.batches().length,0);
  input.baijiahaoAI=true;
  const delivered=[];
  queue.deliver=async(task,ctx)=>{ctx.beforeSubmit();delivered.push(task.baijiahaoAI);return 'ok';};
  queue.confirm({id:ticket.id,baijiahaoAI:false});
  await queue.runner;
  assert.deepEqual(delivered,[true,true,true,true]);
  assert.equal(store.batches()[0].baijiahaoAI,true);
  assert.equal(store.read(ids[0]).baijiahaoAI,undefined);
  const next=queue.preview({...request,baijiahaoAI:false});
  assert.equal(next.baijiahaoAI,false);
  assert.ok(next.tasks.every(x=>x.previous && x.repeatToken));
});

test('declaration survives restart and retry, including off and pre-setting plans',t=>{
  const directory=mkdtempSync(join(tmpdir(),'qiye-declaration-'));
  const file=join(directory,'studio.sqlite');
  let store=new Studio(file);
  t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
  store.enqueue('old',store.plan(plan(store.save([article(1)])),profiles));
  store.db.exec('ALTER TABLE batches DROP COLUMN baijiahaoAI');
  store.close();
  store=new Studio(file);
  assert.equal(store.batches()[0].baijiahaoAI,null);
  store.control({action:'resume',batch:'old'});
  const old=store.next();
  assert.equal(old.baijiahaoAI,null);
  store.transition(old.id,'queued','submitted');
  for (const on of [true,false]) {
    store.enqueue(String(on),store.plan({...plan(store.save([article(String(on))])),baijiahaoAI:on},profiles));
  }
  const blocked=store.next();
  store.transition(blocked.id,'queued','blocked');
  store.close();
  store=new Studio(file);
  assert.equal(store.next(),undefined);
  store.control({batch:'true',id:blocked.id,action:'retry'});
  store.control({batch:'true',action:'resume'});
  assert.equal(store.next().baijiahaoAI,true);
  store.transition(blocked.id,'queued','submitted');
  store.control({batch:'false',action:'resume'});
  assert.equal(store.next().baijiahaoAI,false);
});

test('same-account repeat consent is per task, never substitutes for a second batch confirmation',async t=>{
  const {store,queue,sent}=setup(t);
  const ids=store.save([article(1),article(2)]);
  const first=queue.preview(plan(ids));
  queue.confirm(first.id);
  await queue.runner;
  const preview=queue.preview(plan(ids,['A','B']));
  const [a,b,c,d]=preview.tasks;
  assert.equal(a.previous.state,'submitted');
  assert.ok(a.repeatToken && c.repeatToken);
  assert.equal(b.repeatToken,undefined);
  assert.equal(d.repeatToken,undefined);
  assert.throws(()=>queue.confirm({id:preview.id,approvals:[a.repeatToken]}),/同内容/);
  assert.equal(store.batches().length,1);
  const ok={id:preview.id,approvals:[a.repeatToken,c.repeatToken]};
  queue.confirm(ok);queue.confirm(ok);
  await queue.runner;
  assert.equal(sent.length,6);
  assert.equal(store.batches().length,2);
  const summary=store.batches()[0];
  assert.deepEqual([summary.name,summary.accounts,summary.articles,summary.total],['春季计划',2,2,4]);
  const later=queue.preview(plan(ids));
  assert.throws(()=>queue.confirm({...ok,id:later.id}),/同内容/);
  assert.equal(sent.length,6);
});

test('only additional copies require a decision within one plan, removing one account keeps the original positions',async t=>{
  const {store,queue,sent}=setup(t);
  const ids=store.save([article(1),article(1),article(2)]);
  const request=plan(ids,['A','B']);
  const preview=queue.preview(request);
  assert.equal(preview.tasks.filter(x=>x.repeatToken).length,2);
  const scoped=queue.preview({...request,removed:[ids[1]+'@A',ids[2]+'@A',ids[2]+'@B']});
  assert.equal(scoped.removed.length,3);
  assert.equal(scoped.tasks.length,3);
  const copy=scoped.tasks.find(x=>x.repeatToken);
  assert.equal(copy.profileId,'B');
  assert.equal(copy.sameBatch,ids[0]+'@B');
  assert.throws(()=>queue.confirm(scoped.id),/重复分配/);
  queue.confirm({id:scoped.id,approvals:[copy.repeatToken]});
  await queue.runner;
  assert.deepEqual(sent,[[ids[0],'A'],[ids[0],'B'],[ids[1],'B']]);
  assert.equal(store.list().length,3);
  const empty=queue.preview({...request,removed:preview.tasks.map(t=>t.key)});
  assert.equal(empty.tasks.length,0);
  assert.throws(()=>queue.confirm(empty.id),/没有待提交/);
});

test('a newly created match invalidates stale user consent, and permission cannot bypass an expired schedule',t=>{
  const {store,queue}=setup(t);
  const ids=store.save([article(1)]);
  const original=plan(ids);
  const preview=queue.preview(original);
  store.enqueue('racing',store.plan(original,profiles));
  assert.throws(()=>queue.confirm(preview.id),/同内容/);
  const issue=queue.preview({...original,schedule:{mode:'once',scope:'account',cap:0,date:timing.date(Date.now()),time:'00:00'}});
  const [task]=issue.tasks;
  assert.ok(task.repeatToken&&task.issue);
  assert.throws(()=>queue.confirm({id:issue.id,approvals:[task.repeatToken]}),/不足 1 小时/);
  assert.equal(store.batches().length,1);
});

test('legacy duplicate index migrates without deleting any job and approved repeats survive restart',t=>{
  const directory=mkdtempSync(join(tmpdir(),'qiye-repeat-'));
  const file=join(directory,'studio.sqlite');
  let store=new Studio(file);
  t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
  const ids=store.save([article(10)]);
  const request=plan(ids);
  store.enqueue('first',store.plan(request,profiles));
  store.transition(store.next().id,'queued','submitted');
  store.db.exec(`DROP INDEX job_history;
    CREATE UNIQUE INDEX once_per_account ON jobs(profileId,fingerprint) WHERE state<>'cancelled';
    ALTER TABLE batches DROP COLUMN name;`);
  store.close();store=new Studio(file);
  const [match]=store.plan(request,profiles,true).tasks;
  store.enqueue('second',store.plan(request,profiles,false,[match.repeatToken]));
  store.close();store=new Studio(file);
  assert.equal(store.batches().length,2);
  assert.equal(store.batches()[1].firstTitle,article(10).title);
  assert.equal(store.batches()[1].sent,1);
  assert.equal(store.batches()[0].paused,1);
  assert.equal(store.next(),undefined);
  assert.equal(store.list().length,1);
});

test('removal keeps its scheduled slot until explicit compaction, including manual locks and separate accounts',()=>{
  const now=timing.parse('2027-12-01T09:00');
  const rule={mode:'interval',date:'2027-12-01',time:'12:00',scope:'account',minutes:60,cap:0,from:'09:00',to:'22:00',
    pins:{'3':'2027-12-01T15:45'}};
  const tasks=timing.assign(['A','A','A','A','A','B'].map((profileId,i)=>({mediaId:String(i),profileId,removed:i===1})),rule,'round',[],now);
  const active=tasks.filter(x=>!x.removed), omitted=tasks.filter(x=>x.removed);
  assert.equal(timing.format(active[1].scheduledAt),'2027-12-01T14:00');
  const changes=timing.compact(active,omitted,rule,[],now);
  assert.deepEqual(changes,{'2':'2027-12-01T13:00','4':'2027-12-01T14:00'});
  timing.assign(tasks,{...rule,pins:{...rule.pins,...changes}},'round',[],now);
  assert.ok(active.every(t=>!t.issue));
  assert.deepEqual(timing.compact(active,omitted,rule,[],now),{});
  assert.equal(timing.format(active[2].scheduledAt),'2027-12-01T15:45');
});

test('postponement respects windows, reservations, locked rows and daily limits, leaving unresolved dates visible',()=>{
  const now=timing.parse('2027-12-01T11:30');
  const rule={mode:'interval',date:'2027-12-01',time:'12:00',scope:'account',minutes:60,cap:4,from:'09:00',to:'15:00',
    pins:{'2':'2027-12-01T14:30'}};
  const reserved=[{profileId:'A',scheduledAt:timing.parse('2027-12-01T15:00'),scheduleCap:3}];
  const rows=timing.assign([0,1,2].map(i=>({mediaId:String(i),profileId:'A'})),rule,'round',reserved,now);
  assert.match(rows[0].issue,/不足/);
  const shifted=timing.postpone(rows,rule,reserved,now);
  assert.deepEqual(shifted,{'0':'2027-12-02T09:00'});
  timing.assign(rows,{...rule,pins:{...rule.pins,...shifted}},'round',reserved,now);
  assert.ok(rows.every(t=>!t.issue));
  assert.equal(timing.format(rows[2].scheduledAt),'2027-12-01T14:30');
});
