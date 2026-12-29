'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync,rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const timing = require('../src/publishing/schedule');
const { readReceipt } = require('../src/publishing/baijiahao');
const { Studio } = require('../src/publishing/store');
const { Publisher } = require('../src/publishing/service');

const {parse,format,date,day,hour,minute} = timing;
const now=parse('2027-12-30T12:00');
const rule={mode:'interval',scope:'account',cap:0,date:'2027-12-31',time:'17:30',from:'09:00',to:'20:00',minutes:150};
const daily={...rule,mode:'daily',days:1,times:['18:30','09:20'],weekdays:[1,2,3,4,5],skip:[]};
function plan(ids,config=rule,reserved=[],spread='round') {
  const tasks=ids.split('').map((profileId,i)=>({profileId,mediaId:String(i)}));
  return timing.assign(tasks,config,spread,reserved,now);
}
const stamps=tasks=>tasks.map(t=>format(t.scheduledAt));

test('Beijing timestamps round trip across year boundaries independent of local time',()=>{
  assert.equal(format(Date.parse('2027-12-31T16:00Z')),'2028-01-01T00:00');
  assert.equal(parse('2028-02-29T09:05'),Date.parse('2028-02-29T01:05Z'));
  for (const bad of ['2029-02-29T09:05','2028-02-29T24:00','2028-01-01 10:30',null]) {
    assert.throws(()=>parse(bad));
  }
  for (const delta of [hour,7*day]) assert.equal(timing.problem(now+delta,now),'');
  for (const delta of [hour-1,0,7*day+minute,Infinity]) assert.throws(()=>timing.validate(now+delta,now));
});

test('interval schedules roll forward through a closed window per account or across all accounts',()=>{
  const series=['2027-12-31T17:30','2027-12-31T20:00','2028-01-01T09:00','2028-01-01T11:30'];
  assert.deepEqual(stamps(plan('ABAA',{...rule,scope:'shared'})),series);
  assert.deepEqual(stamps(plan('ABAA')),[series[0],...series.slice(0,3)]);
  assert.deepEqual(stamps(plan('AA',{...rule,time:'19:00',minutes:480})),['2027-12-31T19:00','2028-01-01T09:00']);
  assert.throws(()=>plan('A',{...rule,minutes:0}),/间隔/);
  assert.throws(()=>plan('A',{...rule,to:'17:00'}),/时段/);
  assert.equal(plan('A',{mode:'now'})[0].scheduledAt,undefined);
});

test('daily slots are ordered and finite, apply skipped dates, weekdays and multi-day stride',()=>{
  assert.deepEqual(stamps(plan('AAAA',{...daily,skip:['2028-01-03']})),[
    '2027-12-31T09:20','2027-12-31T18:30','2028-01-04T09:20','2028-01-04T18:30']);
  assert.deepEqual(stamps(plan('AAA',{...daily,days:2,times:['10:00']})),[
    '2027-12-31T10:00','2028-01-04T10:00','2028-01-06T10:00']);
  assert.match(plan('AAA',{...daily,days:2,times:['13:00']})[2].issue,/7 天/);
  assert.throws(()=>plan('A',{...daily,days:7,weekdays:[6]}),/无法落在/);
  assert.throws(()=>plan('A',{...daily,times:['12:00','12:00']}),/重复/);
  assert.throws(()=>plan('A',{...daily,weekdays:[]}),/星期/);
});

test('manually locked times survive regeneration and remain scoped to article and account',()=>{
  const stamp='2028-01-02T16:48';
  const tasks=plan('AAA',{...rule,pins:{'1':stamp}});
  assert.deepEqual(stamps(tasks),['2027-12-31T17:30',stamp,'2028-01-01T09:00']);
  const pairs=timing.assign(['A','B'].map(profileId=>({mediaId:'1',profileId})),
    {...rule,pins:{'1@B':stamp}},'all',[],now);
  assert.deepEqual(pairs.map(t=>t.locked),[false,true]);
  assert.equal(stamps(pairs)[1],stamp);
});

test('simultaneous scheduling requires explicit opt-in and never overrides another batch or daily cap',()=>{
  const once={...rule,mode:'once'};
  assert.deepEqual(plan('ABA',once).map(t=>!!t.issue),[true,false,true]);
  const together={...once,together:true};
  assert.ok(plan('ABA',together).every(t=>!t.issue));
  assert.match(plan('AA',{...together,cap:1})[1].issue,/上限/);
  const reserved=plan('A',{...rule,cap:1});
  assert.match(plan('A',together,reserved)[0].issue,/已有任务/);
  for (const task of plan('AA',once,reserved)) {
    assert.match(task.issue,/已有任务/);
    assert.match(task.issue,/同账号时间重复/);
    assert.match(task.issue,/超过账号当日上限/);
  }
  assert.match(plan('A',{...together,time:'17:35'},reserved)[0].issue,/上限/);
  assert.equal(plan('B',together,reserved)[0].issue,'');
});

test('an immediate, contradictory, malformed or mismatched receipt cannot prove scheduling',()=>{
  const target=parse('2028-01-01T12:00');
  const response=ret=>readReceipt('bjhpublish('+JSON.stringify({errno:0,ret:{article_id:'abc',...ret}})+');',target);
  for (const bad of [{},{publish_time:target},{schedule_time:target+minute},{schedule_time:'bad'},
    {schedule_time:target,scheduled_at:target+minute},{status:'failed',schedule_time:target},
    {is_scheduled:'0',schedule_time:target}]) assert.equal(response(bad),null);
  assert.equal(readReceipt('{"errno":1,"ret":{"schedule_time":'+target+'}}',target),null);
  for (const good of [{scheduled_at:target},{timer_publish_time:target/1000},{schedule_time:'2028-01-01 12:00:00'},
    {status:'scheduled',publish_time:target}]) assert.match(response(good),/abc/);
});

const profiles=['A','B'].map(id=>({id,name:id,platformId:'baijiahao'}));
const tomorrow=date(Date.now()+day);
const once={...rule,mode:'once',date:tomorrow};
const input=(store,title,schedule=once,accounts=['A'])=>({
  articles:store.save([{kind:'article',title,body:'测试正文'}]).map(id=>({id,revision:1})),accounts,mode:'round',schedule
});
function setup(t,deliver) {
  const store=new Studio(':memory:');
  t.after(()=>store.close());
  const queue=new Publisher({store,profiles:()=>profiles,deliver});
  return {store,queue};
}
const success=(task,{beforeSubmit})=>{
  beforeSubmit();
  return {scheduledAt:task.scheduledAt,message:'平台定时回执'};
};

test('preview cannot enqueue invalid dates or a new collision that appeared before confirmation',t=>{
  const {store,queue}=setup(t,success);
  const wrong=queue.preview(input(store,'超期',{...once,date:date(Date.now()+9*day)}));
  assert.match(wrong.tasks[0].issue,/7 天/);
  assert.throws(()=>queue.confirm(wrong.id),/7 天/);
  const ticket=queue.preview(input(store,'待确认'));
  const other=input(store,'另一批',{...once,cap:1});
  store.enqueue('other',store.plan(other,profiles));
  assert.throws(()=>queue.confirm(ticket.id),/冲突/);
  assert.equal(store.submitted(ticket.id),false);
  const second=queue.preview(input(store,'冲突',{...once,time:'21:00'}));
  assert.match(second.tasks[0].issue,/上限/);
  assert.throws(()=>queue.confirm(second.id),/上限/);
  assert.ok(!queue.runner);
});

test('once confirmed a batch requests platform scheduling immediately in time order, without timer or auto-publish',async t=>{
  const sent=[];
  const {store,queue}=setup(t,(task,ctx)=>{sent.push(task.title); return success(task,ctx);});
  const group=input(store,'晚间');
  const add=input(store,'早间');
  group.articles.push(...add.articles);
  group.schedule={...once,pins:{[add.articles[0].id]:tomorrow+'T09:00'}};
  const {id}=queue.preview(group);
  assert.deepEqual(sent,[]);
  queue.confirm(id);
  queue.confirm(id);
  await queue.runner;
  assert.deepEqual(sent,['早间','晚间']);
  const [a,b]=store.jobs({batch:id}).rows;
  assert.equal(a.state,'scheduled');
  assert.equal(store.next(),undefined);
  assert.equal(store.batches()[0].scheduled,2);
  assert.equal(store.inUse('A'),false);
  store.control({action:'cancel',batch:id});
  const window={start:a.scheduledAt,end:b.scheduledAt+minute};
  assert.deepEqual(store.calendar(window).map(j=>j.title),['早间','晚间']);
  assert.throws(()=>store.calendar({start:0,end:44*day}),/范围/);
  assert.throws(()=>store.control({action:'retime',batch:id,id:a.id,expected:a.scheduledAt,time:tomorrow+'T20:00'}),/仅可/);
  store.control({action:'published',batch:id,id:a.id});
  store.control({action:'withdrawn',batch:id,id:b.id});
  assert.deepEqual(store.calendar(window).map(j=>j.state),['published']);
  assert.equal(store.reservations().length,1);
  assert.equal(store.batches()[0].cancelled,1);
});

test('ambiguous or wrong-time acknowledgement after the click is never retried',async t=>{
  let clicks=0;
  const {store,queue}=setup(t,(job,ctx)=>{
    ctx.beforeSubmit();
    return ++clicks===1 ? '已提交' : {scheduledAt:job.scheduledAt+minute,message:'定时成功'};
  });
  for (const [i,action] of ['acknowledge','discard'].entries()) {
    const {id:batch}=queue.preview(input(store,'核实'+i,{...once,time:(15+i)+':25'}));
    queue.confirm(batch);
    await queue.runner;
    const [job]=store.jobs({batch}).rows;
    assert.equal(job.state,'verify');
    assert.throws(()=>queue.control({action:'retry',batch,id:job.id}),/变化/);
    assert.equal(clicks,i+1);
    queue.control({action,batch,id:job.id});
    await queue.runner;
    assert.equal(store.jobs({batch}).rows[0].state,i===0?'scheduled':'cancelled');
  }
  assert.equal(clicks,2);
});

test('paused or blocked work can be retimed safely, with revalidation on resume and retry',async t=>{
  let calls=0;
  const {store,queue}=setup(t,(task,ctx)=>{
    if(++calls===1) throw new Error('定时弹窗消失');
    return success(task,ctx);
  });
  const batch='pending';
  store.enqueue(batch,store.plan(input(store,'改期'),profiles));
  const [job]=store.jobs({batch}).rows;
  const change={batch,id:job.id,action:'retime',expected:job.scheduledAt,time:tomorrow+'T20:20'};
  assert.throws(()=>store.control(change),/暂停/);
  store.control({batch,action:'pause'});
  assert.throws(()=>store.control({...change,time:'2000-01-01T10:00'}),/不足/);
  store.control(change);
  assert.throws(()=>store.control(change),/仅可/);
  queue.control({batch,action:'resume'});
  await queue.runner;
  assert.equal(store.jobs({batch}).rows[0].state,'blocked');
  store.control({...change,expected:parse(change.time),time:tomorrow+'T15:10'});
  assert.equal(store.next(),undefined);
  queue.control({batch,id:job.id,action:'retry'});
  await queue.runner;
  const [updated]=store.jobs({batch}).rows;
  assert.deepEqual([updated.state,format(updated.scheduledAt)],['scheduled',tomorrow+'T15:10']);
});

test('a job whose slot expires during preparation never reaches the platform confirmation',async t=>{
  const clock=Date.now();
  t.mock.method(Date,'now',()=>clock);
  let clicks=0;
  const {store,queue}=setup(t,(task,ctx)=>{
    Date.now.mock.mockImplementation(()=>task.scheduledAt-hour+1);
    ctx.beforeSubmit();
    clicks++;
  });
  const {id:batch}=queue.preview(input(store,'已过期'));
  queue.confirm(batch);
  await queue.runner;
  const [job]=store.jobs({batch}).rows;
  assert.equal(job.state,'blocked');
  assert.equal(clicks,0);
  assert.throws(()=>store.control({id:job.id,batch,action:'retry'}),/不足/);
});

test('legacy jobs survive migration and restarting never promotes a scheduled task or replays a click',t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'qiye-slots-'));
  const file=path.join(dir,'studio.sqlite');
  let store=new Studio(file);
  t.after(()=>{store.close();rmSync(dir,{force:true,recursive:true});});
  store.enqueue('old',store.plan(input(store,'旧稿',{mode:'now'}),profiles));
  store.db.exec("UPDATE jobs SET state='submitted'; DROP INDEX calendar_times; ALTER TABLE jobs DROP COLUMN scheduledAt; ALTER TABLE jobs DROP COLUMN scheduleCap;");
  store.close();
  store=new Studio(file);
  assert.equal(store.jobs({batch:'old'}).rows[0].scheduledAt,null);
  assert.equal(store.batches()[0].sent,1);
  for(const [batch,state] of [['first','scheduled'],['second','submitting']]) {
    const data=input(store,batch,{...once,time:batch==='first'?'11:00':'22:00'});
    store.enqueue(batch,store.plan(data,profiles));
    store.transition(store.next().id,'queued',state);
  }
  store.close();
  store=new Studio(file);
  t.mock.method(Date,'now',()=>parse(tomorrow+'T23:00'));
  assert.equal(store.jobs({batch:'first'}).rows[0].state,'scheduled');
  assert.equal(store.jobs({batch:'second'}).rows[0].state,'verify');
  assert.equal(store.next(),undefined);
});
