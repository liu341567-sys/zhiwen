'use strict';

const { createHash } = require('node:crypto');
const { normalizeTopics, BODY_LIMIT, TITLE_LIMIT } = require('../article-metadata');
const ORIGIN = 'https://baijiahao.baidu.com';
const EDITOR_URL = ORIGIN + '/builder/rc/edit?type=news';

function isAccount(profile) {
  if (profile.platformId) return profile.platformId === 'baijiahao';
  try { return new URL(profile.startUrl).origin === ORIGIN; } catch { return false; }
}

function text(value, max, label, required = false) {
  if (typeof value !== 'string' || value.includes('\0')) throw new Error(label + '格式无效');
  const clean = value.replace(/\r\n?/g, '\n').trim();
  if (clean.length > max || (required && !clean)) throw new Error(label + '需为 ' + (required ? 1 : 0) + '–' + max + ' 个字符');
  return clean;
}

function validateHeadings(body, headings = []) {
  if (!Array.isArray(headings) || headings.length > 10000) throw new Error('标题层级格式错误或标题超过 10,000 个。');
  if (!headings.length) return [];
  const lines = body.split('\n');
  let last = -1;
  return Array.from(headings,h => {
    if (!Number.isInteger(h?.line) || h.line <= last || !lines[h.line]?.trim() ||
        !Number.isInteger(h.level) || h.level < 1 || h.level > 6) throw new Error('请检查正文标题的位置和 H1–H6 层级。');
    last = h.line;
    return {line:h.line,level:h.level};
  });
}

function content(input) {
  const title = text(input.title, 500, '标题', true);
  if (title.includes('\n')) throw new Error('标题需为单行文字');
  const body = text(input.body, 150000, '正文');
  return {
    title, body, headings:validateHeadings(body,input.headings), topics: normalizeTopics(input.topics),
    cover: input.cover ? text(input.cover, 64, '封面编号') : ''
  };
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Only the main process resolves media, versions and account partitions.
// This is also the exact snapshot reviewed by the user and submitted by the worker.
function makePlan(input, read, profiles, hasCover) {
  const { articles, accounts, mode, overrides = {}, addTopics, fallbackCover } = input || {};
  if (!['round', 'all'].includes(mode) || !Array.isArray(articles) || !articles.length ||
      !Array.isArray(accounts) || !accounts.length || new Set(accounts).size !== accounts.length) {
    throw new Error('请选择文章和不同的百家号环境。');
  }
  if (articles.length * (mode === 'all' ? accounts.length : 1) > 10000) throw new Error('一批最多 10,000 条任务，请缩小本次选择。');
  const list = new Map(profiles.filter(isAccount).map(p => [p.id, p]));
  const targets = accounts.map(id => {
    const p = list.get(id);
    if (!p) throw new Error('目标环境已不存在或并非百家号环境。');
    return { id, name: p.name };
  });
  const owned = new Map(targets.map(p => [p.id, p]));
  const drafts = new Map();
  const tasks = [];
  const pairs = new Set();
  let size = 0;
  for (const [i, item] of articles.entries()) {
    const original = read(item.id);
    if (!original || original.kind !== 'article' || item.revision !== original.revision || drafts.has(item.id)) {
      throw new Error('文章已修改、被移除或重复选择，请刷新素材库后重试。');
    }
    const draft = content({ ...original, ...item.edit });
    if (!draft.cover) draft.cover = fallbackCover || '';
    if (draft.cover && !hasCover(draft.cover)) throw new Error('找不到封面，请重新选择。');
    if (draft.title.length < 2 || draft.title.length > TITLE_LIMIT) throw new Error('《' + draft.title + '》标题需为 2–30 个字符。');
    if (!draft.body) throw new Error('《' + draft.title + '》缺少正文。');
    if (addTopics) {
      const tags = draft.topics.map(t => '#' + t + '#').filter(tag => !draft.body.includes(tag));
      if (tags.length) draft.body += '\n\n' + tags.join(' ');
    }
    if (draft.body.length > BODY_LIMIT) throw new Error('《' + draft.title + '》正文含话题需在 40,000 个字符内。');
    size += draft.body.length + draft.headings.length * 24;
    if (size > 32000000) throw new Error('本批正文总长度超过 3,200 万字符，请分批处理。');
    const fingerprint = digest(JSON.stringify([draft.title, draft.body]));
    drafts.set(item.id, { ...draft, id: item.id, revision: original.revision, fingerprint });
    const assignment = Object.hasOwn(overrides, item.id) ? owned.get(overrides[item.id]) : targets[i % targets.length];
    for (const p of mode === 'all' ? targets : [assignment]) {
      if (!p) throw new Error('指定账号已退出本批次，请检查分配。');
      const key = p.id + ':' + fingerprint;
      if (pairs.has(key)) throw new Error('同一账号重复分配了《' + draft.title + '》，请取消重复项。');
      pairs.add(key);
      tasks.push({ profileId: p.id, profileName: p.name, mediaId: item.id, fingerprint });
    }
  }
  return { drafts, tasks, mode };
}
module.exports = { isAccount, text, content, digest, makePlan, EDITOR_URL, ORIGIN };
