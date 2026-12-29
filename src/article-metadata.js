'use strict';

(() => {
  const TOPIC_LIMIT = 5;
  const TITLE_LIMIT = 64;
  const titleLength = title => Array.from(title.trim()).length;
  const BODY_LIMIT = 40000;
  const topicKeys = /^(?:topics?|tags?|keywords?|话题|标签|关键词)$/i;
  const titleKeys = /^(?:title|标题)$/i;
  const heading = /^(?:#\s+|(?:标题|title)\s*[:：]\s*)(.+)$/i;
  const marker = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/;
  const stopWords = new Set('我们 你们 他们 可以 如何 什么 进行 提供 通过 使用 一个 一种 这个 这些 其中 目前 主要 以及 相关 介绍 关于 方法 分享 内容 文章 正文 title article topic guide this that with from'.split(' '));
  const words = new Intl.Segmenter('zh', { granularity: 'word' });

  function clean(value) {
    return String(value || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  }

  function normalizeTopics(input) {
    const values = Array.isArray(input) ? input : typeof input === 'string'
      ? input.replace(/^\[|\]$/g, '').split(/[,，、;；\n]+|\s+(?=#)/) : [];
    const topics = [];
    const seen = new Set();
    for (const value of values) {
      if (typeof value !== 'string') continue;
      const topic = clean(value).replace(/^#+|#+$/g, '').trim();
      const key = topic.normalize('NFKC').toLowerCase();
      if (!topic || topic.length > 30 || /[\r\n]/.test(topic) || seen.has(key)) continue;
      topics.push(topic);
      seen.add(key);
      if (topics.length === TOPIC_LIMIT) break;
    }
    return topics;
  }

  function suggestTopics(title, body) {
    const score = new Map();
    for (const [text, points] of [[title, 4], [body.slice(0, 5000), 1]]) {
      const segments = [...words.segment(text)];
      for (let index = 0; index < segments.length; index += 1) {
        let { segment } = segments[index];
        const { isWordLike } = segments[index];
        const next = segments[index + 1];
        if (isWordLike && segment.length >= 2 && next?.isWordLike && /^(器|端|机|法|术|率)$/.test(next.segment)) {
          segment += next.segment;
          index += 1;
        }
        const key = segment.toLowerCase();
        if (!isWordLike || segment.length < 2 || segment.length > 12 || !/\p{L}/u.test(segment) || stopWords.has(key)) continue;
        const entry = score.get(key) || { segment, points: 0 };
        entry.points += points;
        score.set(key, entry);
      }
    }
    return [...score.values()].filter(value => value.points >= 2)
      .sort((a, b) => b.points - a.points).slice(0, 3).map(value => value.segment);
  }

  // Keep the published text separate from the line-level formatting. No
  // imported markup is ever interpreted as HTML, even in the local preview.
  function mapLines(source,convert) {
    let fence = '';
    return source.split('\n').map((line,index) => {
      const code = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (code && !fence) { fence = code[1]; return line; }
      if (fence) {
        if (code?.[1].startsWith(fence) && line.trim() === code[1]) fence = '';
        return line;
      }
      return convert(line,index);
    }).join('\n');
  }

  function parseBody(source) {
    const headings = [];
    const body = mapLines(source.replace(/\r\n?/g,'\n').trim(),(line,index) => {
      if (/^ {0,3}\\+(?=#{1,6}[ \t]+\S)/.test(line)) return line.replace('\\','');
      const match = line.match(marker);
      if (!match) return line;
      headings.push({line:index,level:match[1].length});
      return match[2].trimEnd();
    });
    return {body,headings};
  }

  function bodySource({body,headings = []}) {
    const levels = new Map(headings.map(h => [h.line,h.level]));
    return mapLines(body,(line,i) => {
      if (levels.has(i)) return '#'.repeat(levels.get(i)) + ' ' + line;
      return line.replace(/^( {0,3})(?=\\*#{1,6}[ \t]+\S)/,'$1\\');
    });
  }

  function articleTopics(title,content,topics = []) {
    if (!topics.length) {
      topics = [...content.matchAll(/(?:^|\s)#([^#\s，。！？、；]{2,30})(?:#|(?=\s|$))/gu)].map(match => match[1]);
    }
    const explicit = normalizeTopics(topics);
    return explicit.length ? explicit : suggestTopics(title,content);
  }

  function analyzeArticle(source, { filename = '', title: titleOverride, keepHeadings = false } = {}) {
    const lines = String(source || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split('\n');
    let title = '';
    let topics = [];
    const frontEnd = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    const frontMatter = frontEnd > 0 && lines.slice(1, frontEnd).some(line => {
      const key = line.split(/[:：]/, 1)[0].trim();
      return /[:：]/.test(line) && (titleKeys.test(key) || topicKeys.test(key));
    });
    if (frontMatter) {
      let readingTopics = false;
      for (const line of lines.splice(0, frontEnd + 1).slice(1, -1)) {
        const field = line.match(/^([^:：]+)[:：]\s*(.*)$/);
        if (field) {
          readingTopics = topicKeys.test(field[1].trim());
          if (titleKeys.test(field[1].trim())) title = clean(field[2]);
          if (readingTopics) topics.push(...normalizeTopics(field[2]));
        } else if (readingTopics && /^\s*-\s+/.test(line)) {
          topics.push(line.replace(/^\s*-\s+/, ''));
        }
      }
      while (lines.length && !lines[0].trim()) lines.shift();
    }
    const first = lines[0]?.trim() || '';
    const recognized = first.match(heading);
    if (recognized && !titleOverride && !(keepHeadings && first.startsWith('#')) && (!title || clean(recognized[1]) === title)) {
      title ||= clean(recognized[1]);
      lines.shift();
    } else if (!title && !titleOverride && first && titleLength(first) <= TITLE_LIMIT && lines[1]?.trim() === '' &&
        lines.slice(2).some(line => line.trim()) && !/[。！？?!…；;，,.<>#]/.test(first)) {
      title = first;
      lines.shift();
    }

    const content = lines.filter((line, index) => {
      const metadata = line.match(/^\s*([^:：]+)[:：]\s*(.*)$/);
      if (!metadata || !topicKeys.test(metadata[1].trim()) || (index > 2 && index < lines.length - 3)) return true;
      topics.push(...normalizeTopics(metadata[2]));
      return false;
    }).join('\n').trim();
    if (!title) {
      const firstSentence = content.split(/[。！？!?；;\n]/, 1)[0].replace(/^[#>*\s]+/, '');
      title = filename.replace(/\.(?:md|markdown|txt)$/i, '') || firstSentence;
    }
    if (titleOverride !== undefined) title = titleOverride;
    const {body,headings} = parseBody(content);
    return { title, body, ...(headings.length ? {headings} : {}), topics: articleTopics(title,body,topics) };
  }

  const api = { analyzeArticle, normalizeTopics, articleTopics, parseBody, bodySource, titleLength, TITLE_LIMIT, BODY_LIMIT };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.articleMetadata = api;
})();
