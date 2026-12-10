'use strict';

(() => {
  const TOPIC_LIMIT = 5;
  const TITLE_LIMIT = 30;
  const BODY_LIMIT = 40000;
  const topicKeys = /^(?:topics?|tags?|keywords?|话题|标签|关键词)$/i;
  const titleKeys = /^(?:title|标题)$/i;
  const heading = /^(?:#{1,6}\s+|(?:标题|title)\s*[:：]\s*)(.+)$/i;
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

  function analyzeArticle(source, { filename = '', title: titleOverride } = {}) {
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
    if (recognized && (!title || clean(recognized[1]) === title)) {
      title ||= clean(recognized[1]);
      lines.shift();
    } else if (!title && !titleOverride && first && first.length <= TITLE_LIMIT && lines[1]?.trim() === '' &&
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
    else {
      let end = 0;
      for (const character of title) {
        if (end + character.length > TITLE_LIMIT) break;
        end += character.length;
      }
      title = title.slice(0, end).trim();
    }
    if (!topics.length) {
      topics = [...content.matchAll(/(?:^|\s)#([^#\s，。！？、；]{2,30})(?:#|(?=\s|$))/gu)].map(match => match[1]);
    }
    const explicit = normalizeTopics(topics);
    return { title, body: content, topics: explicit.length ? explicit : suggestTopics(title, content) };
  }

  const api = { analyzeArticle, normalizeTopics, TITLE_LIMIT, BODY_LIMIT };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.articleMetadata = api;
})();
