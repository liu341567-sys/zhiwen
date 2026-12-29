'use strict';

const assert=require('node:assert/strict');
const { test }=require('node:test');
const { Studio }=require('../src/publishing/store');
const { Publisher }=require('../src/publishing/service');
const { inspect,allocate,suffix }=require('../src/publishing/preflight');
const { date,day }=require('../src/publishing/schedule');

const profiles=['甲','乙'].map(id=>({id,name:id,platformId:'baijiahao'}));
const article=(n)=>({kind:'article',title:'示例'+n,body:'文章的内容',topics:['栖页','文字']});
const media=(s,n)=>s.save(Array.from({length:n},(_,i)=>article(i)));
const input=(ids)=>({articles:ids.map(id=>({id,revision:1})),accounts:['甲','乙'],mode:'all'});
function setup(t) {
  const store=new Studio(':memory:');
  t.after(()=>store.close());
  return store;
}
test('Baijiahao checks the inclusive 2–64 range and counts supplementary characters once', t=>{
  const store=setup(t);
  for (const n of [1,2,30,31,64,65]) {
    const title='字'.repeat(n);
    const [id]=store.save([{...article(1),title}]);
    const plan=()=>store.plan(input([id]),profiles);
    if (n<2||n>64) assert.throws(plan,/2–64/);
    else assert.equal(plan().drafts.get(id).title,title);
    assert.equal(store.read(id).title,title);
  }
  const title='𠮷'.repeat(64);
  assert.equal(inspect({...article(0),title}).blocked,false);
  assert.equal(inspect({...article(0),title:'𠮷'}).blocked,true);
});

test('separate findings do not mask one another and optional covers can be distinguished',t=>{
  const store=setup(t);
  const invalid={...article(1),body:'文'.repeat(39998),title:'题'.repeat(65)};
  const check=inspect(invalid,{addTopics:true});
  assert.deepEqual(check.issues.map(i=>i.type),['title','body','cover']);
  assert.equal(check.issues[2].warning,true);
  const [id]=store.save([invalid]);
  const [meta]=store.list();
  assert.deepEqual(inspect(meta,{addTopics:true}),check);
  assert.equal(check.size,invalid.body.length+suffix(invalid.body,invalid.topics).length);
  assert.throws(()=>store.plan({...input([id]),addTopics:true},profiles),/2–64.*40,000.*缺少封面/);
  assert.equal(inspect({...invalid,title:'正常标题'}).blocked,false);
  assert.equal(inspect({...invalid,title:'正常标题'},{required:true}).blocked,true);
  assert.equal(inspect({...invalid,title:'正常标题',cover:'gone',coverMissing:true}).blocked,true);
  assert.equal(inspect({...invalid,body:'',coverMissing:true}).issues.length,3);
  for (const body of ['#文字#🏔','文字\n#栖页#\n#文字#','#栖页#']) {
    const [next]=store.save([{...article(3),body}]);
    const full=inspect(store.read(next),{addTopics:true});
    assert.deepEqual(inspect(store.list().find(x=>x.id===next),{addTopics:true}),full);
  }
});

test('assignment follows article order and does not consume a slot for an individual picture',()=>{
  const items=[{}, {cover:'own'}, {}, {}, {}];
  const map=mode=>allocate(items,mode,['a','b']).map(x=>x.cover);
  assert.deepEqual(map('uniform'),['a','own','a','a','a']);
  assert.deepEqual(map('sequence'),['a','own','b','','']);
  assert.deepEqual(map('cycle'),['a','own','b','a','b']);
  assert.throws(()=>map('unknown'),/分配/);
  assert.equal(items[0].cover,undefined);
});

test('the assigned image follows a frozen article through retiming, account expansion and a retry',async t=>{
  const store=setup(t);
  const pictures=['a','b','c'].map(s=>store.putCover(Buffer.from(s)));
  const ids=media(store,3);
  const articles=input(ids).articles.map((x,i)=>({...x,batchCover:pictures[i]}));
  const sent=[];
  const publisher=new Publisher({store,profiles:()=>profiles,deliver:async (task,ctx)=>{
    sent.push([task.title,ctx.cover.toString()]);
    if(sent.length===1) throw new Error('未提交');
    ctx.beforeSubmit();
    return {scheduledAt:task.scheduledAt,message:'已定时'};
  }});
  const next=date(Date.now()+day);
  const options={...input(ids),articles,schedule:{date:next,mode:'once',scope:'account',cap:0,time:'19:00',together:true,
    pins:{[ids[2]+'@甲']:next+'T12:00'}}};
  const ticket=publisher.preview(options);
  assert.deepEqual(ticket.tasks.map(t=>t.coverId),pictures.flatMap(id=>[id,id]));
  publisher.confirm(ticket.id);
  await publisher.runner;
  assert.equal(sent[0][0],'示例2');
  const [failed]=store.jobs({batch:ticket.id}).rows;
  assert.ok(store.list().every(x=>x.cover===''));
  store.remove(ids);
  publisher.control({batch:ticket.id,id:failed.id,action:'retry'});
  await publisher.runner;
  assert.equal(sent.length,7);
  assert.ok(sent.every(([title,cover])=>cover==='abc'[+title.slice(-1)]));
});

test('repair applies pictures by original article order once per article, including across accounts',t=>{
  const store=setup(t), ids=media(store,3);
  const request=input(ids);
  const next=date(Date.now()+day);
  request.schedule={date:next,mode:'once',scope:'account',time:'17:00',cap:0,together:true,pins:{[ids[2]+'@乙']:next+'T13:00'}};
  store.enqueue('repair',store.plan(request,profiles));
  const first=store.next();
  store.transition(first.id,'queued','blocked');
  store.saveReport(first.id,{phase:'prepare',actions:[{step:'cover-required'}]});
  assert.equal(store.requiredCovers().has('乙'),true);
  const [A,B]=['a','b'].map(s=>store.putCover(Buffer.from(s)));
  const plan=store.coverPlan({batch:'repair',id:first.id});
  assert.deepEqual(plan.articles.map(a=>a.id),ids);
  const fix={action:'add-cover',batch:'repair',id:first.id,all:true,token:plan.token};
  assert.throws(()=>store.control({...fix,coverSet:{mode:'sequence',ids:[A,B]}}),/图片数量不足/);
  assert.throws(()=>store.control({...fix,coverSet:{mode:'cycle',ids:[A,'invalid']}}),/已失效/);
  assert.ok(store.jobs({batch:'repair'}).rows.every(j=>!j.hasCover));
  store.control({...fix,coverSet:{mode:'cycle',ids:[A,B]}});
  assert.equal(store.requiredCovers().size,0);
  const repaired=[];
  for (let job; (job=store.next());) {
    repaired.push([job.mediaId,job.cover]);
    store.transition(job.id,'queued','cancelled');
  }
  assert.equal(repaired.length,6);
  assert.ok(repaired.every(([id,picture])=>picture===(id===ids[1]?B:A)));
});
