'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { analyzeArticle, normalizeTopics } = require('../src/article-metadata');

test('Markdown titles and existing topic lists are read without entering the article body', () => {
  const source = '\uFEFF---\r\ntitle: "本地存储实践"\r\ntags:\r\n  - 浏览器\r\n  - 会话隔离\r\n---\r\n# 本地存储实践\r\n\r\n文章正文。';
  assert.deepEqual(analyzeArticle(source, { filename: '文件名.md' }), {
    title: '本地存储实践', body: '文章正文。', topics: ['浏览器', '会话隔离']
  });
  assert.deepEqual(analyzeArticle('# 桌面浏览器\n\n正文。\n\n话题：#浏览器 #独立环境#'), {
    title: '桌面浏览器', body: '正文。', topics: ['浏览器', '独立环境']
  });
});

test('plain-text first lines and filenames provide title fallbacks without dropping body prose', () => {
  assert.equal(analyzeArticle('独立环境使用指南\n\n正文第一段。').title, '独立环境使用指南');
  const text = '这是正文第一段。\n\n正文第二段。';
  assert.equal(analyzeArticle(text, { filename: '试点方案.txt' }).title, '试点方案');
  assert.equal(analyzeArticle(text).body, text);
  assert.equal(analyzeArticle('保留这段开头\n\n下一段。', { title: '手动标题' }).body, '保留这段开头\n\n下一段。');
});

test('local topic suggestions are bounded and explicit topic names are deduplicated', () => {
  assert.deepEqual(normalizeTopics('浏览器、#浏览器#、API、ＡＰＩ、会话'), ['浏览器', 'API', '会话']);
  const result = analyzeArticle('# 浏览器会话隔离\n\n浏览器会话保存在本机。浏览器会话各自独立。');
  assert.ok(result.topics.includes('浏览器'));
  assert.ok(result.topics.length <= 3);
});
