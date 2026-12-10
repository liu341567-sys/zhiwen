'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { TITLE_LIMIT, BODY_LIMIT, normalizeTopics } = require('./article-metadata');

function articleText(input) {
  const title = typeof input?.title === 'string' ? input.title.trim() : '';
  const body = typeof input?.body === 'string' ? input.body.replace(/\r\n?/g, '\n').trim() : '';
  if (!title || title.length > TITLE_LIMIT || /[\r\n]/.test(title)) throw new Error('请输入 1–30 字的单行标题。');
  if (!body || body.length > BODY_LIMIT) throw new Error('请输入 1–40000 字的正文。');
  return { title, body, topics: normalizeTopics(input.topics) };
}

class ArticleQueue {
  constructor(directory) {
    this.file = path.join(directory, 'article-queue.json');
    this.articles = null;
  }

  read() {
    if (this.articles) return this.articles;
    let saved;
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw new Error('无法读取本机发布队列，请检查数据目录中的 article-queue.json。');
      saved = { version: 1, articles: [] };
    }
    const valid = saved?.version === 1 && Array.isArray(saved.articles) && saved.articles.every(article =>
      typeof article?.id === 'string' && typeof article.title === 'string' && typeof article.body === 'string' &&
      Array.isArray(article.tasks) && article.tasks.every(task => typeof task?.id === 'string' &&
        typeof task.profileId === 'string' && typeof task.profileName === 'string' && typeof task.prepared === 'boolean'));
    if (!valid) throw new Error('本机发布队列格式不正确，原文件已保留。');
    this.articles = saved.articles;
    return this.articles;
  }

  write(articles) {
    const temp = `${this.file}.tmp`;
    const fd = fs.openSync(temp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, `${JSON.stringify({ version: 1, articles })}\n`, 'utf8');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temp, this.file);
    this.articles = articles;
  }

  list() {
    return this.read().map(({ id, title, tasks }) => ({ id, title, tasks }));
  }

  add(input, profiles) {
    return this.addBatch([{ input, profiles }]);
  }

  addBatch(entries, batchId) {
    const articles = this.read();
    if (batchId && articles.some(article => article.batchId === batchId)) return this.list();
    if (articles.length + entries.length > 100) throw new Error('本机队列最多保留 100 篇文章，请先移除已经处理的稿件。');
    const batch = entries.map(({ input, profiles }) => ({
      id: randomUUID(), ...(batchId && { batchId }), ...articleText(input),
      tasks: profiles.map(({ id, name }) => ({ id: randomUUID(), profileId: id, profileName: name, prepared: false }))
    }));
    this.write([...batch, ...articles]);
    return this.list();
  }

  task(id) {
    for (const { title, body, topics, tasks } of this.read()) {
      const task = tasks.find(item => item.id === id);
      if (task) return { ...task, title, body, topics: normalizeTopics(topics) };
    }
    throw new Error('找不到这条文章任务。');
  }

  markPrepared(id) {
    if (this.task(id).prepared) return;
    this.write(this.read().map(article => ({ ...article,
      tasks: article.tasks.map(task => task.id === id ? { ...task, prepared: true } : task)
    })));
  }

  reassign(id, profile) {
    this.task(id);
    const articles = this.read().map(article => {
      if (!article.tasks.some(task => task.id === id)) return article;
      if (article.tasks.some(task => task.id !== id && task.profileId === profile.id)) {
        throw new Error('这篇稿件已经分配给该环境。');
      }
      return { ...article, tasks: article.tasks.map(task => task.id === id
        ? { ...task, profileId: profile.id, profileName: profile.name, prepared: false }
        : task) };
    });
    this.write(articles);
    return this.list();
  }

  remove(id) {
    const articles = this.read();
    const article = articles.find(item => item.id === id);
    if (!article) throw new Error('找不到这篇本机稿件。');
    this.write(articles.filter(item => item !== article));
    return article.tasks.map(task => task.id);
  }
}

module.exports = { ArticleQueue };
