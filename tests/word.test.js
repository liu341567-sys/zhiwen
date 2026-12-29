'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { wordFile, zip, para, ns } = require('./word-fixture.cjs');
const { importWord } = require('../src/publishing/word');
const { parseBody, bodySource, analyzeArticle } = require('../src/article-metadata');
const { Studio } = require('../src/publishing/store');
const load = bytes=>importWord({filename:'原始文档.DOCX',bytes});

test('Word imports a separate title, named, localized, inherited and outline headings, preserving order and blank paragraphs', async () => {
  const doc = await load(await wordFile());
  assert.equal(doc.title,'分级标题示例');
  assert.equal(doc.body,'第一章\n正文 <标签> & 符号\n第二节\n\n第三层\n第四层\n第五层\n第六层\n最后一段。');
  assert.deepEqual(doc.headings,[0,2,4,5,6,7].map((line,i)=>({line,level:i+1})));
  assert.deepEqual(parseBody(bodySource(doc)),{body:doc.body,headings:doc.headings});
  assert.equal(doc.objects,false);
  assert.equal(doc.deep,false);
});

test('Word promotes the opening H1 without a Title, skips deleted text and fields, and does not load embedded objects', async () => {
  const doc = await load(await wordFile(para('','Normal')+para('保留的开头','s1')+
    '<w:p><w:r><w:t>分</w:t><w:t>行</w:t><w:br/><w:t>新行</w:t><w:tab/><w:t>结尾</w:t></w:r>'+
    '<w:del><w:r><w:t>旧稿</w:t></w:r></w:del><w:r><w:instrText>隐藏指令</w:instrText></w:r>'+
    '<w:drawing><w:txbxContent>'+para('忽略浮动框')+'</w:txbxContent></w:drawing></w:p>'+
    para('深层标题','Heading8')+para('# 普通文本')));
  assert.equal(doc.title,'保留的开头');
  assert.equal(doc.body,'分行\n新行\t结尾\n深层标题\n# 普通文本');
  assert.equal(doc.objects,true);
  assert.equal(doc.deep,true);
  assert.deepEqual(doc.headings,[{line:2,level:6}]);
  assert.deepEqual(parseBody(bodySource(doc)),{body:doc.body,headings:doc.headings});
});

test('Word supports strict namespaces and custom prefixes and ignores unrelated XML', async () => {
  const doc = await load(await zip({
    'word/document.xml':'<m:document xmlns:m="http://purl.oclc.org/ooxml/wordprocessingml/main"><m:body><m:p><m:r><m:t>文内主标题</m:t></m:r></m:p>'+
      '<m:p><m:pPr><m:pStyle m:val="Heading3"/></m:pPr><m:r><m:t>小节</m:t></m:r></m:p></m:body></m:document>',
    'word/header1.xml':'not parsed', 'word/_rels/document.xml.rels':'not parsed'
  }));
  assert.equal(doc.title,'文内主标题');
  assert.equal(doc.body,'小节');
  assert.deepEqual(doc.headings,[{line:0,level:3}]);
});

test('Word rejects corrupt, wrongly typed, empty, oversized, DTD and malformed documents', async () => {
  await assert.rejects(load(Buffer.from('plain text')),/无法读取/);
  await assert.rejects(importWord({filename:'old.doc',bytes:await wordFile()}),/docx/);
  await assert.rejects(load(await wordFile(para('只有标题','docTitle'))),/正文/);
  await assert.rejects(load(await zip({'word/document.xml':'<broken>'})),/无法读取/);
  await assert.rejects(load(await zip({'word/document.xml':'<!DOCTYPE x><w:document xmlns:w="'+ns+'"></w:document>'})),/无法读取/);
  await assert.rejects(load(await zip({'word/styles.xml':' '.repeat(2097153),'word/document.xml':'ignored'})),/无法读取/);
  await assert.rejects(load(await wordFile(para('文'.repeat(150001)))),/150,000/);
});

test('Markdown and manual editing keep distinct article and section titles, literals, topics and code fences', () => {
  const source = '# 发布标题\n\n## 小节\n普通内容\n### 细节\n~~~js\n# 字面量\n~~~\n\\## 普通段落\n话题：测试';
  const article = analyzeArticle(source);
  assert.equal(article.title,'发布标题');
  assert.equal(article.body,'小节\n普通内容\n细节\n~~~js\n# 字面量\n~~~\n## 普通段落');
  assert.deepEqual(article.topics,['测试']);
  assert.deepEqual(article.headings,[{line:0,level:2},{line:2,level:3}]);
  assert.deepEqual(parseBody(bodySource(article)),{body:article.body,headings:article.headings});
  assert.equal(analyzeArticle('## 正文标题\n内容。',{filename:'标题.md'}).headings[0].level,2);
  assert.equal(analyzeArticle('# 正文标题\n内容。',{title:'单独的标题'}).headings[0].level,1);
  assert.equal(analyzeArticle('# 正文标题\n内容。',{keepHeadings:true}).headings[0].level,1);
  assert.deepEqual(parseBody('#话题#\n####### 无效\n#text').headings,[]);
});

test('article metadata and frozen per-batch headings survive restart, source changes and deletion', async () => {
  const dir = mkdtempSync(path.join(tmpdir(),'qiye-structured-'));
  const file = path.join(dir,'studio.sqlite');
  let store = new Studio(file);
  try {
    const [id] = store.save([{kind:'article',...await load(await wordFile())}]);
    const profiles = ['a','b'].map(id=>({id,name:id,platformId:'baijiahao'}));
    const input = {accounts:['a','b'],articles:[{id,revision:1}],mode:'all',addTopics:true};
    const headings = store.read(id).headings;
    input.articles[0].edit = {headings:[{line:0,level:5}]};
    const plan = store.plan(input,profiles);
    assert.match(plan.drafts.get(id).body,/\n\n#.+#$/);
    store.enqueue('batch',plan);
    assert.deepEqual(store.read(id).headings,headings);
    assert.equal(store.list()[0].headingCount,6);
    store.close();
    store = new Studio(file);
    assert.deepEqual(store.read(id).headings,headings);
    assert.equal(store.next(),undefined);
    store.save([{...store.read(id),headings:[]}]);
    assert.equal(store.list()[0].headingCount,0);
    assert.throws(()=>store.plan({...input,articles:[{id,revision:2}]},profiles),/同内容/);
    store.remove([id]);
    store.control({batch:'batch',action:'resume'});
    for (const profile of ['a','b']) {
      const task = store.next();
      assert.equal(task.profileId,profile);
      assert.deepEqual(task.headings,[{line:0,level:5}]);
      store.transition(task.id,'queued','submitted');
    }
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('rejects malformed heading metadata and rolls back the whole import', () => {
  const store = new Studio(':memory:');
  const item = {kind:'article',title:'有效稿件',body:'一行\n\n另一行'};
  try {
    for (const headings of [[{line:0,level:7}],[{line:0,level:'h2'}],[{line:1,level:3}],[{line:3,level:1}],
      [{line:2,level:1},{line:0,level:3}],[{line:0,level:2},{line:0,level:3}],new Array(2)]) {
      assert.throws(()=>store.save([{...item,headings},item]),/标题/);
      assert.equal(store.list().length,0);
    }
  } finally { store.close(); }
});

test('Word uses first non-empty text across runs and hard line breaks regardless of style and file name',async()=>{
  const plain=await load(await wordFile(para('  ') + para('第一段是标题') + para('小节','s1') + para('内容')));
  assert.equal(plain.title,'第一段是标题');
  assert.equal(plain.body,'小节\n内容');
  assert.deepEqual(plain.headings,[{line:0,level:1}]);
  const broken=await load(await wordFile('<w:p><w:r><w:t>标</w:t></w:r><w:r><w:t>题</w:t><w:br/><w:t>正文</w:t></w:r></w:p>'+para('下一节','mine')));
  assert.equal(broken.title,'标题');
  assert.equal(broken.body,'正文\n下一节');
  assert.deepEqual(broken.headings,[{line:1,level:2}]);
  const long='题'.repeat(65);
  const check=await load(await wordFile(para(long)+para('余下段落')));
  assert.equal(check.title,long);
  assert.equal(check.body,long+'\n余下段落');
  await assert.rejects(load(await wordFile(para('标题而已'))),/正文/);
});
