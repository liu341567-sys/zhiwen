'use strict';

const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { text, content, makePlan, digest } = require('./plan');
const timing = require('./schedule');
const { allocate } = require('./preflight');

const active = "('queued','preparing','submitting')";
// Include diagnostics saved by 0.3.41. Never infer retry eligibility from translated messages.
const jobSource = `FROM jobs j JOIN drafts d ON d.batch=j.batch AND d.mediaId=j.mediaId
  LEFT JOIN job_covers c ON c.job=j.id LEFT JOIN job_reports r ON r.job=j.id`;
const needsCover = `(j.state='blocked' AND d.cover='' AND c.job IS NULL AND r.job IS NOT NULL
  AND json_extract(r.report,'$.phase')='prepare' AND json_extract(r.report,'$.actions[#-1].step')='cover-required')`;
const attachments = { photos: /\.(png|jpe?g|webp|gif|avif|bmp)$/i, video: /\.(mp4|mov|webm|mkv|avi|m4v|flv)$/i };
function parse(row) {
  if (!row) throw new Error('素材不存在，请刷新列表。');
  return { ...row, topics: JSON.parse(row.topics), files: JSON.parse(row.files), headings:JSON.parse(row.headings || '[]') };
}

// NULL is an older plan whose author never made a declaration choice.
function readPlatformSettings(row) {
  if (row.baijiahaoAI !== null) row.baijiahaoAI = row.baijiahaoAI === 1;
  if (row.toutiaoAI !== null) row.toutiaoAI = row.toutiaoAI === 1;
  return row;
}

class Studio {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS covers(id TEXT PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS media(
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL,
        body TEXT NOT NULL, topics TEXT NOT NULL, folder TEXT NOT NULL, files TEXT NOT NULL,
        cover TEXT NOT NULL, updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY, created INTEGER NOT NULL, paused INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS drafts(
        batch TEXT REFERENCES batches, mediaId TEXT NOT NULL, title TEXT NOT NULL,
        body TEXT NOT NULL, cover TEXT NOT NULL, PRIMARY KEY(batch, mediaId)
      );
      CREATE TABLE IF NOT EXISTS media_headings(
        mediaId TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE, headings TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS draft_headings(
        batch TEXT NOT NULL, mediaId TEXT NOT NULL, headings TEXT NOT NULL, PRIMARY KEY(batch,mediaId),
        FOREIGN KEY(batch,mediaId) REFERENCES drafts(batch,mediaId) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS jobs(
        id INTEGER PRIMARY KEY, batch TEXT REFERENCES batches, mediaId TEXT NOT NULL,
        profileId TEXT NOT NULL, profileName TEXT NOT NULL, fingerprint TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'queued', note TEXT NOT NULL DEFAULT '', receipt TEXT NOT NULL DEFAULT '',
        updated INTEGER NOT NULL, FOREIGN KEY(batch,mediaId) REFERENCES drafts(batch,mediaId)
      );
      CREATE TABLE IF NOT EXISTS job_reports(
        job INTEGER PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, report TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS job_covers(
        job INTEGER PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, cover TEXT NOT NULL REFERENCES covers(id)
      );
      CREATE INDEX IF NOT EXISTS job_history ON jobs(profileId,fingerprint,id) WHERE state<>'cancelled';
      CREATE UNIQUE INDEX IF NOT EXISTS once_per_task ON jobs(batch,mediaId,profileId);
      CREATE INDEX IF NOT EXISTS batch_jobs ON jobs(batch,state);
      CREATE INDEX IF NOT EXISTS account_jobs ON jobs(profileId,state);
      CREATE INDEX IF NOT EXISTS waiting_jobs ON jobs(state,id);
    `);
    const columns = this.db.prepare('PRAGMA table_info(jobs)').all().map(c=>c.name);
    this.transaction(()=>{
      // Historical matches now require explicit review. Per-batch uniqueness
      // and the durable submitting/verify states still guard against retries.
      this.db.exec('DROP INDEX IF EXISTS once_per_account');
      const batchColumns = this.db.prepare('PRAGMA table_info(batches)').all().map(c=>c.name);
      if (!batchColumns.includes('name')) {
        this.db.exec("ALTER TABLE batches ADD COLUMN name TEXT NOT NULL DEFAULT ''");
      }
      if (!batchColumns.includes('baijiahaoAI')) {
        this.db.exec('ALTER TABLE batches ADD COLUMN baijiahaoAI INTEGER CHECK(baijiahaoAI IN (0,1))');
      }
      if (!batchColumns.includes('platform')) {
        this.db.exec("ALTER TABLE batches ADD COLUMN platform TEXT NOT NULL DEFAULT 'baijiahao' CHECK(platform IN ('baijiahao','toutiao'))");
      }
      if (!batchColumns.includes('toutiaoAI')) {
        this.db.exec('ALTER TABLE batches ADD COLUMN toutiaoAI INTEGER CHECK(toutiaoAI IN (0,1))');
      }
      // Legacy batches have a single platform. Freeze it on each existing
      // job so a change of account or a restart can never reroute a task.
      if (!columns.includes('platform')) {
        this.db.exec("ALTER TABLE jobs ADD COLUMN platform TEXT NOT NULL DEFAULT 'baijiahao' CHECK(platform IN ('baijiahao','toutiao'))");
        this.db.exec("UPDATE jobs SET platform='toutiao' WHERE batch IN (SELECT id FROM batches WHERE platform='toutiao')");
      }
      if (!columns.includes('scheduledAt')) this.db.exec('ALTER TABLE jobs ADD COLUMN scheduledAt INTEGER');
      if (!columns.includes('scheduleCap')) this.db.exec('ALTER TABLE jobs ADD COLUMN scheduleCap INTEGER NOT NULL DEFAULT 0');
      this.db.exec('CREATE INDEX IF NOT EXISTS calendar_times ON jobs(scheduledAt,profileId) WHERE scheduledAt IS NOT NULL');
    });
    // A restart never implicitly authorizes a second click, or catch-up work.
    this.db.exec(`UPDATE batches SET paused=1 WHERE id IN (SELECT batch FROM jobs WHERE state IN ${active} OR state='blocked');
      UPDATE jobs SET state='queued',note='上次执行中断，等待继续' WHERE state='preparing';
      UPDATE jobs SET state='verify',note='提交时中断，未收到回执' WHERE state='submitting';`);
  }
  close() {
    try {
      this.db.exec("DELETE FROM covers WHERE id NOT IN (SELECT cover FROM media UNION SELECT cover FROM drafts UNION SELECT cover FROM job_covers)");
    } finally { this.db.close(); }
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  putCover(bytes) {
    const key = digest(bytes);
    this.db.prepare('INSERT OR IGNORE INTO covers VALUES(?,?)').run(key, bytes);
    return key;
  }
  getCover(id) {
    const row = this.db.prepare('SELECT data FROM covers WHERE id=?').get(id);
    if (!row) throw new Error('找不到指定的封面图。');
    return Buffer.from(row.data);
  }
  hasCover(id) {
    return typeof id === 'string' && !!this.db.prepare('SELECT 1 FROM covers WHERE id=?').get(id);
  }
  list() {
    return this.db.prepare(`SELECT id,kind,revision,title,topics,folder,cover,updated,
      length(body) AS characters,json_array_length(files) AS fileCount,
      cover<>'' AND NOT EXISTS(SELECT 1 FROM covers WHERE id=media.cover) AS coverMissing,
      COALESCE((SELECT sum(length(t.value)+3)+1 FROM json_each(media.topics) t
        WHERE instr(media.body,'#'||t.value||'#')=0),0) AS topicExtra,
      COALESCE((SELECT json_array_length(headings) FROM media_headings WHERE mediaId=media.id),0) AS headingCount
      FROM media ORDER BY updated DESC,rowid DESC`).all().map(x => ({ ...x, topics: JSON.parse(x.topics) }));
  }
  read(id) {
    return parse(this.db.prepare('SELECT m.*,h.headings FROM media m LEFT JOIN media_headings h ON h.mediaId=m.id WHERE m.id=?').get(id));
  }
  save(rows) {
    if (!Array.isArray(rows) || !rows.length || rows.length > 2000) throw new Error('每次可添加 1–2,000 条素材。');
    const write = this.db.prepare(`INSERT INTO media VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      revision=excluded.revision,title=excluded.title,body=excluded.body,topics=excluded.topics,
      folder=excluded.folder,cover=excluded.cover,updated=excluded.updated`);
    const setHeadings = this.db.prepare('INSERT OR REPLACE INTO media_headings VALUES(?,?)');
    const clearHeadings = this.db.prepare('DELETE FROM media_headings WHERE mediaId=?');
    const time = Date.now();
    return this.transaction(() => [...rows].reverse().map(x => {
      const prior = x.id ? this.read(x.id) : null;
      if (prior && (x.revision !== prior.revision || prior.kind !== x.kind)) throw new Error('素材已更新，请重新打开。');
      const { kind } = x;
      if (!['article', 'photos', 'video'].includes(kind)) throw new Error('未知素材类型。');
      const { title, body, topics, cover, headings } = content(x);
      if (cover && !this.hasCover(cover)) throw new Error('封面已失效，请重新添加。');
      const files = prior?.files || (kind === 'article' ? [] : x.files);
      if (kind === 'article' && !body) throw new Error('《' + title + '》缺少正文，请检查文件。');
      if (kind !== 'article' && (!Array.isArray(files) || files.length < 1 || files.length > (kind === 'video' ? 1 : 200) ||
          files.some(f => !f || typeof f.path !== 'string' || !attachments[kind].test(f.path) || !Number.isSafeInteger(f.size) || f.size < 1))) {
        throw new Error('素材文件格式或数量不正确。');
      }
      const id = prior?.id || randomUUID();
      write.run(id, kind, (prior?.revision || 0) + 1, title, body, JSON.stringify(topics),
        text(x.folder || '未分组', 50, '分组', true), JSON.stringify(files), cover, time);
      if (kind === 'article' && headings.length) setHeadings.run(id,JSON.stringify(headings));
      else if (prior?.headings.length) clearHeadings.run(id);
      return id;
    }).reverse());
  }
  regroup({ ids, folder }) {
    const name = text(folder || '未分组', 50, '分组', true);
    const move = this.db.prepare('UPDATE media SET folder=? WHERE id=?');
    this.transaction(() => { for (const id of ids) move.run(name,id); });
  }
  remove(ids) {
    const del = this.db.prepare('DELETE FROM media WHERE id=?');
    this.transaction(() => { for (const id of ids) del.run(id); });
  }
  requiredCovers() {
    return new Set(this.db.prepare('SELECT DISTINCT j.profileId '+jobSource+' WHERE '+needsCover).all().map(j=>j.profileId));
  }
  plan(input, profiles, preview = false, approvals = []) {
    const plan = makePlan(input, id => this.read(id), profiles, id => this.hasCover(id), {preview,required:this.requiredCovers()});
    // Allocate times before omitting rows. A removal must not advance
    // another article's time, picture or turn in round-robin distribution.
    if (input.schedule !== undefined) timing.assign(plan.tasks,input.schedule,plan.mode,this.reservations());
    plan.removed=plan.tasks.filter(t=>t.removed);
    plan.tasks=plan.tasks.filter(t=>!t.removed);
    if (!preview && !plan.tasks.length) throw new Error('没有待提交任务，请恢复任务或重新选择文章。');
    plan.name=text(input.name || '',60,'计划名称');
    const previous=this.db.prepare(`SELECT id,state,updated,scheduledAt FROM jobs
      WHERE profileId=? AND fingerprint=? AND state<>'cancelled' ORDER BY id DESC LIMIT 1`);
    const approved=new Set(approvals);
    const first=new Map();
    for (const task of plan.tasks) {
      const key=task.profileId+':'+task.fingerprint;
      const other=first.get(key);
      if (other) {
        task.sameBatch=other.key;
        other.duplicate=true;
      } else first.set(key,task);
      const prior=previous.get(task.profileId,task.fingerprint);
      if (prior) task.previous={...prior};
      if (prior || other) {
        task.duplicate=true;
        task.repeatToken=digest(JSON.stringify([task.key,task.fingerprint,task.sameBatch,prior]));
        if (!preview && !approved.has(task.repeatToken)) {
          throw new Error(prior?'此账号已有同内容的任务，请核对后选择是否重复发布。':'同一账号重复分配了相同文章，请核对后选择是否重复发布。');
        }
      }
      if (!preview && task.issue) throw new Error(task.issue+'，请重新核对排期。');
    }
    return plan;
  }
  reservations() {
    const today = timing.parse(timing.date(Date.now())+'T00:00');
    return this.db.prepare(`SELECT id,profileId,scheduledAt,scheduleCap FROM jobs
      WHERE scheduledAt>=? AND state<>'cancelled'`).all(today);
  }
  calendar({start,end}) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end<=start || end-start>43*timing.day) {
      throw new Error('日历范围无效。');
    }
    return this.db.prepare(`SELECT j.id,j.batch,j.state,j.profileId,j.profileName,j.platform,j.scheduledAt,d.title,b.paused
      FROM jobs j JOIN drafts d ON d.batch=j.batch AND d.mediaId=j.mediaId JOIN batches b ON b.id=j.batch
      WHERE j.scheduledAt>=? AND j.scheduledAt<? AND j.state<>'cancelled' ORDER BY j.scheduledAt,j.id`).all(start,end);
  }
  submitted(id) { return !!this.db.prepare('SELECT 1 FROM batches WHERE id=?').get(id); }
  enqueue(id, plan) {
    if (this.submitted(id)) return id;
    const time = Date.now();
    return this.transaction(() => {
      this.db.prepare('INSERT INTO batches(id,created,name,platform,baijiahaoAI,toutiaoAI) VALUES(?,?,?,?,?,?)')
        .run(id,time,plan.name || '',plan.tasks[0].platform,plan.baijiahaoAI == null ? null : Number(plan.baijiahaoAI),
          plan.toutiaoAI == null ? null : Number(plan.toutiaoAI));
      const addDraft = this.db.prepare('INSERT INTO drafts VALUES(?,?,?,?,?)');
      const addHeadings = this.db.prepare('INSERT INTO draft_headings VALUES(?,?,?)');
      const addJob = this.db.prepare('INSERT INTO jobs(batch,mediaId,profileId,profileName,fingerprint,updated,scheduledAt,scheduleCap,platform) VALUES(?,?,?,?,?,?,?,?,?)');
      const used=new Set(plan.tasks.map(t=>t.mediaId));
      for (const d of plan.drafts.values()) {
        if (!used.has(d.id)) continue;
        addDraft.run(id, d.id, d.title, d.body, d.cover);
        if (d.headings.length) addHeadings.run(id,d.id,JSON.stringify(d.headings));
      }
      const ordered = plan.tasks[0]?.scheduledAt ? [...plan.tasks].sort((a,b)=>a.scheduledAt-b.scheduledAt) : plan.tasks;
      for (const t of ordered) {
        if (t.scheduledAt !== undefined) timing.validate(t.scheduledAt,time,t.platform);
        addJob.run(id,t.mediaId,t.profileId,t.profileName,t.fingerprint,time,t.scheduledAt ?? null,t.scheduleCap ?? 0,t.platform);
      }
      return id;
    });
  }
  inUse(profileId) {
    return !!this.db.prepare(`SELECT 1 FROM jobs WHERE profileId=? AND (state IN ${active} OR state='blocked')`).get(profileId);
  }
  next() {
    // An error belongs to one article. Only work still in flight owns the
    // account. Neither a failed task nor an uncertain click re-enters the queue.
    const row = this.db.prepare(`SELECT j.*,
      CASE WHEN j.platform='baijiahao' THEN b.baijiahaoAI END AS baijiahaoAI,
      CASE WHEN j.platform='toutiao' THEN b.toutiaoAI END AS toutiaoAI,d.title,d.body,h.headings,COALESCE(c.cover,d.cover) AS cover FROM jobs j JOIN batches b ON b.id=j.batch
      JOIN drafts d ON d.batch=j.batch AND d.mediaId=j.mediaId
      LEFT JOIN draft_headings h ON h.batch=j.batch AND h.mediaId=j.mediaId
      LEFT JOIN job_covers c ON c.job=j.id
      WHERE b.paused=0 AND j.state='queued' AND NOT EXISTS (
        SELECT 1 FROM jobs x WHERE x.profileId=j.profileId AND x.state IN ('preparing','submitting')
      ) ORDER BY j.id LIMIT 1`).get();
    if (row) row.headings = JSON.parse(row.headings || '[]');
    return row && readPlatformSettings(row);
  }
  transition(id, from, state, note='', receipt='') {
    const r=this.db.prepare('UPDATE jobs SET state=?,note=?,receipt=?,updated=? WHERE id=? AND state=?')
      .run(state,note,receipt,Date.now(),id,from);
    if (!r.changes) throw new Error('任务状态已发生变化。');
  }
  saveReport(id, data) {
    this.db.prepare('INSERT OR REPLACE INTO job_reports VALUES(?,?)').run(id,JSON.stringify(data));
  }
  report(id) {
    const row = this.db.prepare('SELECT report FROM job_reports WHERE job=?').get(id);
    if (!row) throw new Error('此任务没有保存诊断信息，请打开页面采集器。');
    return JSON.parse(row.report);
  }
  batches() {
    return this.db.prepare(`SELECT b.id,b.created,b.paused,b.name,
      CASE WHEN min(j.platform)=max(j.platform) THEN min(j.platform) ELSE 'mixed' END AS platform,b.baijiahaoAI,b.toutiaoAI,count(*) AS total,
      count(DISTINCT j.profileId) AS accounts,count(DISTINCT j.mediaId) AS articles,
      min(j.scheduledAt) AS firstAt,max(j.scheduledAt) AS lastAt,
      (SELECT title FROM drafts WHERE batch=b.id ORDER BY rowid LIMIT 1) AS firstTitle,
      sum(j.state IN ('submitted','scheduled','published')) AS sent,sum(j.state='cancelled') AS cancelled,
      count(j.scheduledAt) AS timed,sum(j.state='scheduled') AS scheduled,sum(j.state='published') AS published,
      sum(j.state='verify') AS uncertain,sum(j.state='blocked') AS blocked,
      sum(j.state='queued') AS queued,
      sum(j.state IN ('preparing','submitting')) AS running
      FROM batches b JOIN jobs j ON j.batch=b.id GROUP BY b.id ORDER BY b.created DESC,b.rowid DESC`).all().map(readPlatformSettings);
  }
  jobs({batch, page=0, search='', problems=false}) {
    const needle=text(search,200,'搜索内容');
    const where=`${jobSource} WHERE j.batch=?
      AND instr(lower(d.title||' '||j.profileName||' '||j.profileId||' '||
        CASE j.platform WHEN 'toutiao' THEN '今日头条 头条号' ELSE '百家号' END),lower(?))>0
      ${problems ? "AND j.state IN ('verify','blocked')" : ''}`;
    const total=this.db.prepare('SELECT count(*) AS n '+where).get(batch,needle).n;
    const index=Math.min(Math.max(0,Math.floor(page)||0),Math.max(0,Math.ceil(total/15)-1));
    const rows=this.db.prepare(`SELECT j.id,j.state,j.profileId,j.profileName,j.platform,j.note,j.receipt,j.scheduledAt,d.title,
      (SELECT paused FROM batches WHERE id=j.batch) AS paused,
      COALESCE(c.cover,d.cover)<>'' AS hasCover,j.updated,r.job IS NOT NULL AS hasReport,${needsCover} AS needsCover `+where+
      ' ORDER BY j.id LIMIT 15 OFFSET ?').all(batch,needle,15*index);
    return { rows, page:index, total };
  }
  coverSelection(batch,id) {
    const target = this.db.prepare(`SELECT d.title,j.mediaId,j.profileId,j.profileName,b.paused,j.platform ${jobSource} JOIN batches b ON b.id=j.batch
      WHERE j.batch=? AND j.id=? AND ${needsCover}`).get(batch,id);
    if (!target) throw new Error('该任务已变化或无需补封面，请刷新发布记录。');
    const jobs = this.db.prepare(`SELECT j.id,j.state,j.profileId,j.mediaId,d.title ${jobSource} WHERE j.batch=? AND
      ((j.state='queued' AND d.cover='' AND c.job IS NULL) OR ${needsCover}) ORDER BY d.rowid,j.id`).all(batch);
    // An unrelated account may advance while the user selects a file.
    // Invalidate only the scope the user is confirming.
    const singleToken = digest(JSON.stringify([batch,id,target.paused]));
    const token = digest(JSON.stringify([singleToken,jobs]));
    const articles = [...new Map(jobs.map(j=>[j.mediaId,{id:j.mediaId,title:j.title}])).values()];
    return { jobs, preview:{ ...target, batch,id,total:jobs.length,articles,
      accounts:new Set(jobs.map(j => j.profileId)).size, singleToken, token } };
  }
  coverPlan({batch,id}) { return this.coverSelection(batch,id).preview; }
  applyCover({batch,id,cover,all,token,coverSet}) {
    return this.transaction(() => {
      const {preview,jobs} = this.coverSelection(batch,id);
      if (typeof all !== 'boolean' || token !== (all ? preview.token : preview.singleToken)) {
        throw new Error('批次进度已变化，请重新打开补封面窗口。');
      }
      const group = all ? preview.articles : [{id:preview.mediaId}];
      const {mode,ids} = coverSet || {mode:'uniform',ids:[cover]};
      const allocation = allocate(group,mode,ids);
      const pictures = new Map(allocation.map(x=>[x.id,x.cover]));
      for (const pic of new Set(pictures.values())) {
        if (!pic) throw new Error('图片数量不足，请追加图片或选择循环分配。');
        if (!this.hasCover(pic)) throw new Error('封面已失效，请重新添加。');
      }
      // A shared draft may also belong to another account, including an already submitted job.
      const insert = this.db.prepare('INSERT INTO job_covers VALUES(?,?)');
      const retry = this.db.prepare("UPDATE jobs SET state='queued',note='',updated=? WHERE id=? AND batch=?");
      for (const job of jobs) {
        if (!all && job.id!==id) continue;
        insert.run(job.id,pictures.get(job.mediaId));
        retry.run(Date.now(),job.id,batch);
      }
    });
  }
  deleteHistory(batch) {
    // A plan owns its snapshots, reports and cover overrides. Shared media
    // and source files stay untouched. Unreferenced covers expire on close.
    this.transaction(()=>{
      if (!this.submitted(batch)) throw new Error('发布记录已删除。');
      if (this.db.prepare(`SELECT 1 FROM jobs WHERE batch=? AND state IN ${active} LIMIT 1`).get(batch)) {
        throw new Error('计划尚未结束，请等待完成或先取消未提交的任务。');
      }
      this.db.prepare('DELETE FROM jobs WHERE batch=?').run(batch);
      this.db.prepare('DELETE FROM drafts WHERE batch=?').run(batch);
      this.db.prepare('DELETE FROM batches WHERE id=?').run(batch);
    });
  }
  control(input) {
    const {action,batch,id} = input;
    if (action==='delete-history') return this.deleteHistory(batch);
    if (action==='add-cover') return this.applyCover(input);
    if (!this.submitted(batch)) throw new Error('该批次不存在。');
    if (action==='pause'||action==='resume') {
      this.db.prepare('UPDATE batches SET paused=? WHERE id=?').run(action==='pause'?1:0,batch);
    } else if (action==='cancel') {
      this.db.prepare("UPDATE jobs SET state='cancelled',note='已取消未提交任务',updated=? WHERE batch=? AND state IN ('queued','blocked','preparing')")
        .run(Date.now(),batch);
    } else {
      const job = this.db.prepare('SELECT * FROM jobs WHERE batch=? AND id=?').get(batch,id);
      if (!job) throw new Error('任务不存在。');
      if (action==='retime') {
        if (job.scheduledAt === null || !['blocked','queued'].includes(job.state) || job.scheduledAt !== input.expected) {
          throw new Error('仅可调整未提交的定时任务，请刷新后重试。');
        }
        if (job.state==='queued' && !this.db.prepare('SELECT paused FROM batches WHERE id=?').get(batch).paused) {
          throw new Error('请先在发布记录暂停该批次，再修改排队中的任务。');
        }
        const scheduledAt = timing.parse(input.time);
        const [t] = timing.check([{...job,scheduledAt}],this.reservations().filter(r=>r.id!==id),job.scheduleCap,Date.now());
        if (t.issue) throw new Error(t.issue);
        this.db.prepare('UPDATE jobs SET scheduledAt=?,updated=? WHERE id=?').run(scheduledAt,Date.now(),id);
        return;
      }
      if (action==='published' && job.scheduledAt !== null) {
        this.transition(id,'scheduled','published','用户已在平台核实作品已发布',job.receipt);
        return;
      }
      if (action==='withdrawn' && job.scheduledAt !== null) {
        this.transition(id,'scheduled','cancelled','用户已在平台核实定时已取消',job.receipt);
        return;
      }
      if (action==='skip') this.transition(id,'blocked','cancelled','已取消未提交任务');
      else if (action==='retry') {
        if (job.scheduledAt !== null) timing.validate(job.scheduledAt,Date.now(),job.platform);
        this.transition(id,'blocked','queued');
      }
      else if (action==='acknowledge') this.transition(id,'verify',job.scheduledAt === null ? 'submitted' : 'scheduled','用户已核实平台记录');
      else if (action==='discard') this.transition(id,'verify','cancelled','用户已核实未提交，已取消');
      else throw new Error('未知操作。');
    }
  }
}
module.exports={ Studio };
