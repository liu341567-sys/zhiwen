'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { ArticleQueue } = require('../src/article-queue');

const first = { id: 'first', name: '百家号甲' };
const second = { id: 'second', name: '百家号乙' };
const entry = (title, profiles = [first]) => ({ input: { title, body: '文章正文' }, profiles });

test('article batches retain assignment and order and are idempotent across restarts', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'article-queue-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const queue = new ArticleQueue(dir);
  const original = queue.add(entry('旧稿').input, [first]);
  const batch = [entry('第一篇'), entry('第二篇', [second]), entry('第三篇', [first, second])];
  const saved = queue.addBatch(batch, 'batch-id');
  assert.deepEqual(saved.map(article => article.title), ['第一篇', '第二篇', '第三篇', '旧稿']);
  assert.deepEqual(saved.map(article => article.tasks.map(task => task.profileId)), [['first'], ['second'], ['first', 'second'], ['first']]);
  assert.deepEqual(saved.at(-1), original[0]);
  const reopened = new ArticleQueue(dir);
  assert.deepEqual(reopened.addBatch(batch, 'batch-id'), saved);
  assert.throws(() => reopened.addBatch([entry('有效'), entry('')], 'new-id'), /标题/);
  assert.deepEqual(new ArticleQueue(dir).list(), saved);
});

test('reassigning a task preserves other task IDs and resets its prefill status', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'article-reassign-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const queue = new ArticleQueue(dir);
  const [article] = queue.add(entry('稿件').input, [first, second]);
  const [target, unchanged] = article.tasks;
  queue.markPrepared(target.id);
  assert.throws(() => queue.reassign(target.id, second), /已经分配/);
  assert.equal(queue.task(target.id).prepared, true);
  const [updated] = queue.reassign(target.id, { id: 'replacement', name: '百家号丙' });
  assert.deepEqual(updated.tasks, [{ ...target, profileId: 'replacement', profileName: '百家号丙' }, unchanged]);
});
