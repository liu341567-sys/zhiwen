'use strict';

const { randomUUID } = require('node:crypto');
const timing = require('./schedule');

// Confirmation consumes a main-process preview. Neither a renderer-provided
// URL nor an editable job list is accepted by the delivery worker.
class Publisher {
  constructor({ store, profiles, deliver, changed = () => {} }) {
    Object.assign(this, { store, profiles, deliver, changed });
  }

  preview(input) {
    const plan = this.store.plan(input, this.profiles(), true);
    const id = randomUUID();
    this.ticket = { id, input, ...plan };
    const describe=({key,platform,mediaId,profileId,profileName,duplicate,previous,sameBatch,repeatToken,
      scheduledAt,issue,timeKey,locked,coverId,requiresCover,size})=>{
      const draft=plan.drafts.get(mediaId);
      return {key,platform,mediaId,profileId,profileName,duplicate,previous,sameBatch,repeatToken,title:draft.title,cover:!!draft.cover,
        size,coverId,requiresCover,headingCount:draft.headings.length,scheduledAt,issue,timeKey,locked};
    };
    return {id,platform:plan.platform,baijiahaoAI:plan.baijiahaoAI,toutiaoAI:plan.toutiaoAI,
      tasks:plan.tasks.map(describe),removed:plan.removed.map(describe)};
  }

  confirm(ticket) {
    const {id,approvals=[]}=typeof ticket==='string'?{id:ticket}:ticket;
    if (this.store.submitted(id)) return id;
    if (!id || this.ticket?.id !== id || this.stopping) throw new Error('请重新核对任务后确认。');
    const plan = this.store.plan(this.ticket.input, this.profiles(),false,approvals);
    if (plan.platform !== this.ticket.platform) throw new Error('目标平台已改变，请重新核对。');
    if (plan.baijiahaoAI !== this.ticket.baijiahaoAI || plan.toutiaoAI !== this.ticket.toutiaoAI)
      throw new Error('AI 声明已改变，请重新核对。');
    if (JSON.stringify(plan.tasks) !== JSON.stringify(this.ticket.tasks)) throw new Error('分配发生变化，请重新核对。');
    this.store.enqueue(id, plan);
    this.ticket = null;
    this.kick();
    return id;
  }

  control(input) {
    this.store.control(input);
    const job = this.current;
    if (job?.batch === input.batch && !job.crossed && ['pause', 'cancel'].includes(input.action)) {
      job.cancelled = input.action === 'cancel';
      job.controller.abort();
    }
    this.kick();
  }

  kick() {
    this.changed();
    if (this.runner || this.stopping) return;
    this.runner = this.drain().catch(() => {
      // Never retry a publish click on a database failure.
      this.fault = '任务记录写入失败，执行已暂停。请检查磁盘并重启栖页。';
    }).finally(() => {
      this.runner = null;
      this.changed();
      if (!this.stopping && !this.fault && this.store.next()) this.kick();
    });
  }

  async drain() {
    while (!this.stopping && !this.fault) {
      const task = this.store.next();
      if (!task) return;
      const job = { batch: task.batch, controller: new AbortController(), crossed: false };
      this.current = job;
      this.store.transition(task.id, 'queued', 'preparing');
      this.changed();
      try {
        const timed = task.scheduledAt !== null;
        if (timed) timing.validate(task.scheduledAt,Date.now(),task.platform);
        const receipt = await this.deliver(task, {
          cover: task.cover ? this.store.getCover(task.cover) : null,
          signal: job.controller.signal,
          beforeSubmit: () => {
            job.controller.signal.throwIfAborted();
            if (timed) timing.validate(task.scheduledAt,Date.now(),task.platform);
            // Durable marker must land BEFORE the first irreversible click.
            this.store.transition(task.id, 'preparing', 'submitting');
            job.crossed = true;
            this.changed();
          }
        });
        if (!job.crossed || !receipt) throw new Error('没有收到发布回执。');
        if (timed) {
          if (receipt.scheduledAt !== task.scheduledAt || !receipt.message) throw new Error('未收到与目标时间匹配的定时回执。');
          this.store.transition(task.id, 'submitting', 'scheduled', '平台已接收定时任务', receipt.message);
        } else this.store.transition(task.id, 'submitting', 'submitted', '平台已接收，请以平台审核结果为准', receipt);
      } catch (err) {
        if (err.diagnostic && !job.controller.signal.aborted) {
          try { this.store.saveReport(task.id,err.diagnostic); }
          catch { /* Optional diagnostics must not change the state of a submission. */ }
        }
        const reason = String(err.message || '未能完成操作').slice(0, 180);
        if (job.crossed) {
          this.store.transition(task.id, 'submitting', 'verify', reason);
        } else if (!job.cancelled) {
          const aborted = job.controller.signal.aborted;
          this.store.transition(task.id, 'preparing', aborted ? 'queued' : 'blocked', aborted ? '等待继续' : reason);
        }
      } finally {
        this.current = null;
        this.changed();
      }
    }
  }

  async stop() {
    this.stopping = true;
    this.current?.controller.abort();
    await this.runner;
  }
}
module.exports = { Publisher };
