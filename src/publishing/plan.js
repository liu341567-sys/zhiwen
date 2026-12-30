'use strict';

const { createHash } = require('node:crypto');
const { normalizeTopics } = require('../article-metadata');
const preflight = require('./preflight');
const ORIGIN = 'https://baijiahao.baidu.com';
const EDITOR_URL = ORIGIN + '/builder/rc/edit?type=news';
const editors = {
  baijiahao: { origin:ORIGIN, url:EDITOR_URL },
  toutiao: { origin:'https://mp.toutiao.com', url:'https://mp.toutiao.com/profile_v4/graphic/publish' }
};

function accountPlatform(profile) {
  if (profile.platformId) return Object.hasOwn(editors,profile.platformId) ? profile.platformId : null;
  try {
    const {origin} = new URL(profile.startUrl);
    return Object.keys(editors).find(id => editors[id].origin === origin) || null;
  } catch { return null; }
}
const isAccount = profile => !!accountPlatform(profile);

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
  const title = text(input.title, input.kind==='article' ? 150000 : 500, '标题', true);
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
function makePlan(input, read, profiles, hasCover, {preview=false, required=new Set()}={}) {
  const { articles, accounts, mode, overrides = {}, addTopics, fallbackCover, baijiahaoAI, toutiaoAI } = input || {};
  if (!['round', 'all'].includes(mode) || !Array.isArray(articles) || !articles.length ||
      !Array.isArray(accounts) || !accounts.length || new Set(accounts).size !== accounts.length) {
    throw new Error('请选择文章和不同的账号环境。');
  }
  if (articles.length * (mode === 'all' ? accounts.length : 1) > 10000) throw new Error('一批最多 10,000 条任务，请缩小本次选择。');
  const list = new Map(profiles.filter(isAccount).map(p => [p.id, p]));
  const targets = accounts.map(id => {
    const p = list.get(id);
    if (!p) throw new Error('目标环境已不存在或不支持文章发布。');
    return { id, name: p.name, platform:accountPlatform(p) };
  });
  // An account, never a renderer-supplied URL, selects the worker. A batch
  // has a single platform contract, including title limits and declarations.
  const platform = targets[0].platform;
  if (targets.some(t=>t.platform !== platform) || (input.platform !== undefined && input.platform !== platform)) {
    throw new Error('请为同一计划选择同一平台的账号。');
  }
  if (!preflight.platforms[platform].scheduling && input.schedule !== undefined && input.schedule?.mode !== 'now') {
    throw new Error('今日头条目前仅支持立即发布，请重新核对计划。');
  }
  if ([baijiahaoAI,toutiaoAI].some(value=>value !== undefined && typeof value !== 'boolean') ||
      (platform === 'toutiao' ? baijiahaoAI : toutiaoAI) !== undefined) {
    throw new Error('请重新选择当前平台的 AI 声明。');
  }
  const owned = new Map(targets.map(p => [p.id, p]));
  const drafts = new Map();
  const tasks = [];
  const removed = new Set(input.removed || []);
  const errors = [];
  let size = 0;
  for (const [i, item] of articles.entries()) {
    const original = read(item.id);
    if (!original || original.kind !== 'article' || item.revision !== original.revision || drafts.has(item.id)) {
      throw new Error('文章已修改、被移除或重复选择，请刷新素材库后重试。');
    }
    const draft = content({ ...original, ...item.edit });
    if (!draft.cover) draft.cover = text(item.batchCover || fallbackCover || '',64,'封面编号');
    const check = preflight.inspect({...draft,coverMissing:!!draft.cover && !hasCover(draft.cover)}, {addTopics,platform});
    if (check.blocked) errors.push('《'+draft.title.slice(0,64)+'》'+check.issues.map(x=>x.label).join('、'));
    if (addTopics) draft.body += preflight.suffix(draft.body,draft.topics);
    size += draft.body.length + draft.headings.length * 24;
    if (size > 32000000) throw new Error('本批正文总长度超过 3,200 万字符，请分批处理。');
    const fingerprint = digest(JSON.stringify([draft.title, draft.body]));
    drafts.set(item.id, { ...draft, id: item.id, revision: original.revision, fingerprint });
    const assignment = Object.hasOwn(overrides, item.id) ? owned.get(overrides[item.id]) : targets[i % targets.length];
    for (const p of mode === 'all' ? targets : [assignment]) {
      if (!p) throw new Error('指定账号已退出本批次，请检查分配。');
      const key = item.id + '@' + p.id;
      const task = { key, removed:removed.has(key), profileId:p.id, profileName:p.name, mediaId:item.id, fingerprint, coverId:draft.cover, size:check.size };
      if (!task.removed && !draft.cover && required.has(p.id)) {
        task.requiresCover = true;
        if (!preview) errors.push('「'+p.name+'」需要封面，请为《'+draft.title.slice(0,64)+'》补图。');
      }
      tasks.push(task);
    }
  }
  if (errors.length) throw new Error(errors.slice(0,8).join('。') + (errors.length>8 ? '等 '+errors.length+' 项，请返回必填信息检查。' : ''));
  // The declaration belongs to this plan, never to the reusable article.
  return { drafts, tasks, mode, platform, baijiahaoAI:baijiahaoAI ?? null,
    toutiaoAI:platform==='toutiao' ? toutiaoAI ?? false : null };
}
module.exports = { isAccount, accountPlatform, editors, text, content, digest, makePlan, EDITOR_URL, ORIGIN };
