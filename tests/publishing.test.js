'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { Studio } = require('../src/publishing/store');
const { Publisher } = require('../src/publishing/service');
const { isAccount, EDITOR_URL } = require('../src/publishing/plan');
const { readReceipt, isNewArticle } = require('../src/publishing/baijiahao');

const profiles = ['甲','乙'].map(id => ({ id, name:'环境'+id, platformId:'baijiahao' }));
const article = n => ({ kind:'article',title:'文章' + n,body:'第' + n + '篇正文',topics:['栖页','栖页'] });
const media = (store, n = 3) => store.save(Array.from({ length:n }, (_,i) => article(i)));
const request = (ids,accounts = ['甲','乙'], mode = 'round') => ({
  articles:ids.map(id => ({ id,revision:1 })), accounts, mode
});
function setup(t, deliver) {
  const store = new Studio(':memory:');
  t.after(() => store.close());
  const queue = new Publisher({ store, profiles:() => profiles, deliver });
  return { store, queue };
}

test('library is atomic, ordered, versioned and rejects invalid attachments', t => {
  const { store } = setup(t);
  assert.throws(() => store.save([article(0),{ ...article(1),body:'' }]),/缺少正文/);
  assert.deepEqual(store.list(),[]);
  const [a,b] = media(store,2);
  assert.deepEqual(store.list().map(x=>x.id),[a,b]);
  const prior = store.read(a);
  store.save([{ ...prior,title:'更新一稿' }]);
  assert.throws(() => store.save([prior]),/已更新/);
  assert.equal(store.read(a).revision,2);
  assert.throws(() => store.save([{...article(5),kind:'video',files:[{path:'fake.exe',size:123}]}]),/素材文件/);
  assert.throws(() => store.save([{...article(5),cover:'x'}]),/封面/);
  store.remove([b]);
  assert.throws(() => store.read(b),/不存在/);
});

test('round robin, single target, all targets and manual overrides resolve from selected environments', t => {
  const { store } = setup(t);
  const ids = media(store);
  const targets = input => store.plan(input,profiles).tasks.map(x => x.profileId);
  assert.deepEqual(targets(request(ids)),['甲','乙','甲']);
  assert.deepEqual(targets(request(ids,['乙'])),['乙','乙','乙']);
  assert.deepEqual(targets(request([ids[0]],['甲'])),['甲']);
  assert.deepEqual(targets(request(ids,['乙','甲'],'all')),['乙','甲','乙','甲','乙','甲']);
  assert.deepEqual(targets({ ...request(ids),overrides:{[ids[0]]:'乙'} }),['乙','乙','甲']);
  assert.throws(() => targets({ ...request(ids),overrides:{[ids[0]]:'丙'} }),/退出/);
  assert.throws(() => targets(request(ids,['甲','甲'])),/请选择/);
  assert.throws(() => targets(request(ids,['丙'])),/目标环境/);
  assert.throws(() => targets(request([ids[0],ids[0]])),/重复选择/);
  assert.equal(isAccount({startUrl:'https://baijiahao.baidu.com/old'}),true);
  assert.equal(isAccount({startUrl:'https://baijiahao.baidu.com.example.com/'}),false);
  assert.equal(isAccount({platformId:'zhihu',startUrl:'https://baijiahao.baidu.com/'}),false);
  const [video] = store.save([{...article(5),kind:'video',files:[{path:'素材.mp4',size:123}]}]);
  assert.throws(() => targets(request([video])),/文章/);
});

test('preview is private, per-batch edits do not affect the library, stale approvals cannot post', t => {
  const { store,queue } = setup(t);
  const [id] = media(store,1);
  const input = request([id]);
  const first = queue.preview(input);
  const cover = store.putCover(Buffer.from('test cover'));
  const current = queue.preview({ ...input, articles:[{id,revision:1,edit:{title:'仅此批次'}}],addTopics:true,fallbackCover:cover });
  assert.equal(current.tasks[0].title,'仅此批次');
  assert.equal(queue.ticket.drafts.get(id).body,'第0篇正文\n\n#栖页#');
  assert.equal(queue.ticket.drafts.get(id).cover,cover);
  assert.equal(store.read(id).title,'文章0');
  assert.throws(() => queue.confirm(first.id),/核对/);
  store.save([{...store.read(id),body:'替换正文'}]);
  assert.throws(() => queue.confirm(current.id),/修改/);
  assert.deepEqual(store.batches(),[]);
  assert.throws(() => queue.preview({ ...input, articles:[{id,revision:2,edit:{title:'题'.repeat(65)}}] }),/标题需/);
  assert.throws(() => queue.preview({ ...input, articles:[{id,revision:2,edit:{body:'文'.repeat(40000)}}],addTopics:true }),/40,000/);
});

test('only one approval is consumed, snapshots survive deletion, duplicate content cannot reach the same account twice', async t => {
  const sent = [];
  const { store,queue } = setup(t,async (task,{beforeSubmit}) => {
    beforeSubmit();
    sent.push([task.title,task.profileId]);
    return 'receipt';
  });
  const ids = media(store);
  const {id} = queue.preview(request(ids));
  assert.deepEqual(sent,[]);
  queue.confirm(id);
  queue.confirm(id);
  assert.equal(store.inUse('甲'),true);
  store.remove(ids);
  await queue.runner;
  assert.deepEqual(sent,[['文章0','甲'],['文章1','乙'],['文章2','甲']]);
  assert.equal(store.inUse('甲'),false);
  const duplicates = media(store);
  const next = queue.preview(request(duplicates));
  assert.ok(next.tasks.every(t=>t.duplicate));
  assert.throws(() => queue.confirm(next.id),/同内容/);
  assert.equal(store.batches().length,1);
  assert.equal(store.batches()[0].sent,3);
  const same = store.save([article(10),article(10)]);
  const conflict=queue.preview(request(same,['乙']));
  assert.ok(conflict.tasks.every(t=>t.duplicate));
  assert.throws(() => queue.confirm(conflict.id),/重复分配/);
  assert.deepEqual(sent,[['文章0','甲'],['文章1','乙'],['文章2','甲']]);
});

test('failures and uncertain clicks never gate later jobs on either account or trigger automatic retries', async t => {
  const calls = [];
  const {store,queue} = setup(t,async (task,{beforeSubmit}) => {
    calls.push(task.title);
    if (calls.length === 1) throw new Error('登录过期');
    beforeSubmit();
    if (calls.length === 2) throw new Error('网络中断');
    return '收到';
  });
  const ids = media(store,4);
  const batch = queue.confirm(queue.preview(request(ids)).id);
  await queue.runner;
  const jobs = () => store.jobs({batch}).rows;
  assert.deepEqual(jobs().map(x=>x.state),['blocked','verify','submitted','submitted']);
  assert.equal(store.jobs({batch,problems:true}).total,2);
  assert.throws(() => queue.control({batch,id:jobs()[1].id,action:'retry'}),/状态/);
  queue.control({batch,id:jobs()[0].id,action:'retry'});
  await queue.runner;
  assert.deepEqual(calls,['文章0','文章1','文章2','文章3','文章0']);
  queue.control({batch,id:jobs()[1].id,action:'acknowledge'});
  await queue.runner;
  assert.deepEqual(calls,['文章0','文章1','文章2','文章3','文章0']);
  assert.equal(store.batches()[0].sent,4);
});

test('pause and cancellation interrupt only preparation, never authorize another click', async t => {
  const {store,queue} = setup(t, async (_, {signal,beforeSubmit}) => {
    await new Promise(resolve => signal.addEventListener('abort',resolve,{once:true}));
    beforeSubmit();
    assert.fail('aborted worker submitted');
  });
  const input = request(media(store));
  const batch = queue.confirm(queue.preview(input).id);
  queue.control({action:'pause',batch});
  await queue.runner;
  assert.equal(store.next(),undefined);
  assert.ok(store.jobs({batch}).rows.every(x=>x.state==='queued'));
  queue.control({action:'resume',batch});
  queue.control({action:'cancel',batch});
  await queue.runner;
  assert.equal(store.batches()[0].cancelled,3);
  assert.ok(queue.preview(input).tasks.every(t=>!t.duplicate));
});

test('batch cancellation lets an already issued request settle, and preserves uncertainty', async t => {
  const {store,queue} = setup(t, async (_, {beforeSubmit}) => {
    beforeSubmit();
    await Promise.resolve();
    throw new Error('未知回执');
  });
  const batch = queue.confirm(queue.preview(request(media(store))).id);
  queue.control({action:'cancel',batch});
  await queue.runner;
  const [first] = store.jobs({batch}).rows;
  assert.equal(first.state,'verify');
  assert.equal(store.batches()[0].cancelled,2);
  queue.control({action:'discard',batch,id:first.id});
  await queue.runner;
  assert.equal(store.batches()[0].cancelled,3);
});

test('restart pauses unfinished work, never retries a click and separates profile locks', () => {
  const dir = mkdtempSync(path.join(tmpdir(),'qiye-recovery-'));
  const file = path.join(dir,'studio.sqlite');
  let store = new Studio(file);
  try {
    const ids = media(store);
    store.enqueue('batch',store.plan(request(ids),profiles));
    const [a,b] = store.jobs({batch:'batch'}).rows;
    store.transition(a.id,'queued','preparing');
    store.transition(a.id,'preparing','submitting');
    store.transition(b.id,'queued','preparing');
    store.close();
    store = new Studio(file);
    assert.equal(store.next(),undefined);
    assert.equal(store.batches()[0].paused,1);
    assert.deepEqual(store.jobs({batch:'batch'}).rows.map(x=>x.state),['verify','queued','queued']);
    store.control({action:'resume',batch:'batch'});
    assert.equal(store.next().profileId,'乙');
    assert.equal(store.read(ids[1]).body,'第1篇正文');
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('large plans have bounded rendering windows and a hard delivery limit', t => {
  const {store} = setup(t);
  const ids = media(store,101);
  const many = Array.from({length:100},(_,n)=>({id:'a'+n,name:'账号'+n,platformId:'baijiahao'}));
  const all = many.map(p=>p.id);
  assert.throws(() => store.plan(request(ids,all,'all'),many),/10,000/);
  const plan = store.plan(request(ids.slice(0,100),all,'all'),many);
  store.enqueue('large',plan);
  const page = store.jobs({batch:'large',page:600});
  assert.equal(page.rows.length,15);
  assert.equal(page.total,10000);
  assert.equal(store.jobs({batch:'large',search:'账号99'}).total,100);
});

test('response parser accepts only explicit success on the publish response and never evaluates JSONP', () => {
  assert.equal(readReceipt('bjhpublish({"errno":0,"ret":{"article_id":"0123"}});'),'百家号稿件 0123');
  for (const text of ['{}','{"errno":1}','{"errno":null}','<html>登录</html>','callback({"errno":0})','bjhpublish({"errno":0});alert()']) {
    assert.equal(readReceipt(text),null);
  }
});

test('only a new Baijiahao article may be filled, never drafts or alternate targets', () => {
  assert.ok(isNewArticle(EDITOR_URL));
  assert.ok(isNewArticle(EDITOR_URL + '&is_from_cms=1'));
  for (const location of [EDITOR_URL + '&article_id=123', EDITOR_URL + '&draft=1', EDITOR_URL + '&type=news',
    EDITOR_URL + '#edit', EDITOR_URL.replace('news','video'), EDITOR_URL.replace('.com/','.com.example/'),
    EDITOR_URL.replace('https://','https://foo@'), 'about:blank']) {
    assert.equal(isNewArticle(location),false);
  }
});

test('old blocked jobs survive diagnostics migration without retry and reports persist across restarts', () => {
  const dir = mkdtempSync(path.join(tmpdir(),'qiye-diagnosis-'));
  const file = path.join(dir,'studio.sqlite');
  let store = new Studio(file);
  try {
    const batch = 'old';
    store.enqueue(batch,store.plan(request(media(store,2),['甲']),profiles));
    const [first,second] = store.jobs({batch}).rows;
    store.transition(first.id,'queued','preparing');
    store.transition(first.id,'preparing','blocked','未找到百家号文章编辑器');
    store.db.exec('DROP TABLE job_reports'); // Recreate the 0.3.38 schema in the disposable fixture.
    store.close();
    store = new Studio(file);
    assert.equal(store.next(),undefined);
    assert.equal(store.batches()[0].paused,1);
    assert.deepEqual(store.jobs({batch}).rows.map(x=>[x.state,x.hasReport]),[['blocked',0],['queued',0]]);
    assert.throws(()=>store.report(first.id),/采集器/);
    const sample = { source:'worker',page:{match:'missing-body'},actions:[{step:'locate-editor'}] };
    store.saveReport(first.id,sample);
    store.close();
    store = new Studio(file);
    assert.deepEqual(store.report(first.id),sample);
    assert.throws(()=>store.report(second.id),/采集器/);
    assert.deepEqual(store.jobs({batch}).rows.map(x=>[x.state,x.hasReport]),[['blocked',1],['queued',0]]);
    assert.equal(store.next(),undefined);
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});

const coverReport = { schema:'qiye.editor/1', platform:'baijiahao', version:'0.3.41', source:'worker', phase:'prepare',
  draft:{title:'empty',body:'empty',cover:false}, suppliedCover:false,
  actions:[{step:'locate-editor'},{step:'check-existing-draft'},{step:'cover-required'}] };

test('0.3.41 missing cover tasks can be repaired separately without altering the other account, the article or the paused queue', () => {
  const dir = mkdtempSync(path.join(tmpdir(),'qiye-cover-'));
  const file = path.join(dir,'studio.sqlite');
  let store = new Studio(file);
  try {
    const batch = 'previous';
    const [mediaId] = media(store,1);
    store.enqueue(batch,store.plan(request([mediaId],['甲','乙'],'all'),profiles));
    const [a,b] = store.jobs({batch}).rows;
    for (const job of [a,b]) {
      store.transition(job.id,'queued','blocked','请取消此条后重新分配');
      store.saveReport(job.id,coverReport);
    }
    store.db.exec('DROP TABLE job_covers');
    store.db.close(); // The 0.3.41 shutdown did not query job_covers.
    store = new Studio(file);
    const plan = store.coverPlan({batch,id:a.id});
    assert.equal(plan.total,2);
    assert.equal(plan.paused,1);
    const cover = store.putCover(Buffer.from('single-task'));
    const input = {action:'add-cover',batch,id:a.id,token:plan.singleToken,cover,all:false};
    assert.throws(()=>store.control({...input,cover:'missing'}),/已失效/);
    assert.throws(()=>store.control({...input,id:b.id}),/变化/);
    assert.throws(()=>store.control({...input,all:true}),/变化/);
    store.control(input);
    assert.throws(()=>store.control(input),/无需补封面/);
    assert.equal(store.next(),undefined);
    assert.deepEqual(store.jobs({batch}).rows.map(x=>[x.state,x.hasCover,!!x.needsCover]),
      [['queued',1,false],['blocked',0,true]]);
    assert.equal(store.read(mediaId).cover,'');
    assert.deepEqual(store.report(b.id),coverReport);
    store.close();
    store = new Studio(file);
    assert.equal(store.next(),undefined);
    store.control({action:'resume',batch});
    assert.equal(store.next().id,a.id);
    assert.equal(store.getCover(store.next().cover).toString(),'single-task');
    assert.throws(()=>store.plan(request([mediaId],['甲']),profiles),/已有同内容/);
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('bulk cover repair checks the batch snapshot and excludes existing covers, other failures and all in-flight or final jobs', t => {
  const { store } = setup(t);
  const batch = 'multiple';
  const existing = store.putCover(Buffer.from('existing'));
  const cover = store.putCover(Buffer.from('replacement'));
  const ids = media(store,11);
  const input = request(ids,['甲']);
  input.articles[9].edit = {...article(9),cover:existing};
  store.enqueue(batch,store.plan(input,profiles));
  const rows = store.jobs({batch}).rows;
  for (const [i,state] of ['blocked','blocked','blocked','submitted','verify','cancelled','preparing','submitting'].entries()) {
    store.transition(rows[i].id,'queued',state);
    store.saveReport(rows[i].id, i === 2 ? {...coverReport,actions:[{step:'existing-draft'}]} : coverReport);
    if (i > 1) assert.throws(()=>store.coverPlan({batch,id:rows[i].id}),/无需补封面/);
  }
  const id = rows[0].id;
  const initial = store.coverPlan({batch,id});
  assert.equal(initial.total,4);
  const change = {action:'add-cover',batch,id,cover,token:initial.token,all:true};
  store.transition(rows[10].id,'queued','cancelled');
  assert.throws(()=>store.control(change),/进度已变化/);
  assert.equal(store.jobs({batch}).rows[0].hasCover,0);
  const current = store.coverPlan({batch,id});
  assert.equal(current.total,3);
  store.control({...change,token:current.token});
  const after = store.jobs({batch}).rows;
  assert.deepEqual(after.filter(j=>j.hasCover).map(j=>j.id),[0,1,8,9].map(i=>rows[i].id));
  assert.deepEqual(after.map(j=>j.state),['queued','queued','blocked','submitted','verify','cancelled','preparing','submitting','queued','queued','cancelled']);
});

test('one confirmation drains the whole account after ambiguous clicks, including scheduled batches',async t=>{
  for(const timed of [false,true]) {
    const sent=[];
    const {store,queue}=setup(t, async(job,{beforeSubmit})=>{
      beforeSubmit();
      sent.push(job.id);
      if (sent.length===1) throw new Error('未收到回执');
      if (sent.length===2) return null;
      return job.scheduledAt?{scheduledAt:job.scheduledAt,message:'平台已定时'}:'已提交';
    });
    const input=request(media(store,4),['甲']);
    if(timed) {
      const timing=require('../src/publishing/schedule');
      input.schedule={mode:'interval',scope:'shared',date:timing.date(Date.now()+timing.day),time:'09:00',
        minutes:60,from:'08:00',to:'20:00',cap:0};
    }
    const batch=queue.confirm(queue.preview(input).id);
    await queue.runner;
    const jobs=store.jobs({batch}).rows;
    assert.deepEqual(sent,jobs.map(j=>j.id));
    const state=timed?'scheduled':'submitted';
    assert.deepEqual(jobs.map(j=>j.state),['verify','verify',state,state]);
    assert.equal(store.batches()[0].queued,0);
    assert.equal(store.batches()[0].sent,2);
    assert.equal(store.batches()[0].uncertain,2);
    assert.equal(store.inUse('甲'),false);
    assert.throws(()=>queue.control({action:'retry',batch,id:jobs[0].id}),/状态/);
    queue.confirm(batch);
    const other=queue.confirm(queue.preview(request(store.save([article(99)]),['甲'])).id);
    await queue.runner;
    assert.equal(store.jobs({batch:other}).rows[0].state,'submitted');
    assert.equal(new Set(sent).size,5);
    assert.equal(sent.length,5);
  }
});

test('history deletion removes only one local plan, rejects live work and keeps shared media and other plans',t=>{
  const {store}=setup(t);
  const cover=store.putCover(Buffer.from('shared'));
  const [id]=store.save([{...article(1),headings:[{line:0,level:2}],cover}]);
  const batch='first';
  store.enqueue(batch,store.plan(request([id],['甲']),profiles));
  store.enqueue('second',store.plan(request([id],['乙']),profiles));
  const [job]=store.jobs({batch}).rows;
  const del=()=>store.control({action:'delete-history',batch});
  store.control({batch,action:'pause'});
  assert.throws(del,/尚未结束/);
  store.control({batch,action:'resume'});
  store.transition(job.id,'queued','preparing');
  assert.throws(del,/尚未结束/);
  store.transition(job.id,'preparing','submitting');
  assert.throws(del,/尚未结束/);
  store.transition(job.id,'submitting','verify');
  store.saveReport(job.id,{phase:'submit'});
  store.db.prepare('INSERT INTO job_covers VALUES(?,?)').run(job.id,cover);
  del();
  assert.throws(del,/已删除/);
  assert.deepEqual(store.batches().map(b=>b.id),['second']);
  assert.equal(store.jobs({batch}).total,0);
  assert.throws(()=>store.report(job.id),/诊断/);
  assert.equal(store.db.prepare('SELECT count(*) n FROM job_covers').get().n,0);
  assert.equal(store.db.prepare('SELECT count(*) n FROM draft_headings').get().n,1);
  assert.equal(store.read(id).cover,cover);
  assert.equal(store.getCover(cover).toString(),'shared');
  assert.equal(store.next().batch,'second');
  assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('deleting a scheduled plan clears only its local reservations and repeat matches without another delivery',async t=>{
  const timing=require('../src/publishing/schedule');
  let posts=0;
  const {store,queue}=setup(t, async(job,{beforeSubmit})=>{
    beforeSubmit();
    posts++;
    return {scheduledAt:job.scheduledAt,message:'已接收'};
  });
  const ids=media(store,2);
  const schedule={mode:'once',scope:'account',cap:0,date:timing.date(Date.now()+timing.day),time:'12:30'};
  const inputs=profiles.map((p,i)=>({...request([ids[i]],[p.id]),schedule}));
  const batches=[];
  for (const input of inputs) {
    batches.push(queue.confirm(queue.preview(input).id));
    await queue.runner;
  }
  const start=timing.parse(schedule.date+'T00:00');
  const calendar=()=>store.calendar({start,end:start+timing.day}).map(j=>j.batch);
  assert.deepEqual(calendar(),batches);
  assert.ok(queue.preview(inputs[0]).tasks[0].repeatToken);
  queue.control({action:'delete-history',batch:batches[0]});
  await queue.runner;
  assert.deepEqual(calendar(),[batches[1]]);
  assert.deepEqual(store.reservations().map(j=>j.profileId),['乙']);
  assert.ok(!queue.preview(inputs[0]).tasks[0].repeatToken);
  assert.ok(queue.preview(inputs[1]).tasks[0].repeatToken);
  assert.equal(posts,2);
});
