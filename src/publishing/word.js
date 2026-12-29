'use strict';

const { fromBufferPromise } = require('yauzl');
const { SaxesParser } = require('saxes');
const { articleTopics, titleLength, TITLE_LIMIT } = require('../article-metadata');

const namespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main'
]);
const limits = { 'word/document.xml': 12 * 1024 * 1024, 'word/styles.xml': 2 * 1024 * 1024 };
const invalid = () => new Error('无法读取 Word 文档，请用 Word 或 WPS 另存为未加密的 .docx 文件。');

// Read only the two required Word parts. No extraction to disk, relationships,
// network resources, embedded programs, DTDs or document-provided HTML.
async function wordParts(bytes) {
  const zip = await fromBufferPromise(Buffer.from(bytes),{strictFileNames:true});
  const parts = new Map();
  try {
    if (zip.entryCount > 5000) throw invalid();
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      if (!Object.hasOwn(limits,name)) continue;
      if (parts.has(name) || entry.isEncrypted() || entry.uncompressedSize > limits[name]) throw invalid();
      const chunks = [];
      let size = 0;
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        size += chunk.length;
        if (size > limits[name]) throw invalid();
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      const encoding = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' :
        data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-8';
      parts.set(name,new TextDecoder(encoding,{fatal:true}).decode(data));
    }
  } finally { zip.close(); }
  if (!parts.has('word/document.xml')) throw invalid();
  return parts;
}

function parseXML(xml,root,handlers) {
  const parser = new SaxesParser({xmlns:true});
  const stack = [];
  let count = 0;
  parser.on('doctype',()=>{ throw invalid(); });
  parser.on('opentag',tag=>{
    const key = namespaces.has(tag.uri) ? tag.local : '';
    if ((!stack.length && key !== root) || stack.length > 100 || ++count > 300000) throw invalid();
    const attr = name => Object.values(tag.attributes).find(a=>a.local === name && namespaces.has(a.uri))?.value;
    handlers.open(key,attr,stack.at(-1));
    stack.push(key);
  });
  parser.on('closetag',()=>handlers.close(stack.pop()));
  const text = value=>{ if (stack.at(-1) === 't') handlers.text?.(value); };
  parser.on('text',text);
  parser.on('cdata',text);
  parser.write(xml).close();
}

function styleLevel(name) {
  const key = name?.normalize('NFKC').replace(/[\s_-]/g,'').toLowerCase();
  if (key === 'title' || key === '标题' || key === '文档标题') return 'title';
  const match = key?.match(/^(?:heading|标题|標題|h)([1-9])$/);
  return match ? Number(match[1]) : undefined;
}
function outline(value) {
  if (!/^[0-9]$/.test(value)) return undefined;
  return value === '9' ? 0 : Number(value)+1;
}
function readStyles(xml) {
  const styles = new Map();
  let current;
  if (xml) parseXML(xml,'styles',{
    open(key,attr,parent) {
      if (key === 'style' && attr('type') === 'paragraph') current = { id:attr('styleId') };
      if (!current) return;
      if (parent === 'style' && key === 'name') current.name = attr('val');
      if (parent === 'style' && key === 'basedOn') current.base = attr('val');
      if (parent === 'pPr' && key === 'outlineLvl') current.level = outline(attr('val'));
    },
    close(key) {
      if (key !== 'style' || !current) return;
      if (current.id) styles.set(current.id,current);
      current = null;
    }
  });
  return id=>{
    const seen = new Set();
    while (id && !seen.has(id) && seen.size < 32) {
      seen.add(id);
      const style = styles.get(id);
      const named = styleLevel(style?.name) ?? styleLevel(id);
      if (named === 'title') return named;
      const level = style?.level ?? named;
      if (level !== undefined) return level;
      id = style?.base;
    }
    return 0;
  };
}

function paragraphs(xml,lookup) {
  const rows = [];
  let p, skip = 0, objects = false, inBody = false, length = 0;
  function append(text) {
    if (!p || skip) return;
    if ((length += text.length) > 160000) throw invalid();
    p.text += text;
  }
  parseXML(xml,'document',{
    open(key,attr,parent) {
      if (skip) { skip++; return; }
      if (key === 'body') inBody = true;
      if (!inBody) return;
      if (['drawing','pict','object','altChunk','txbxContent'].includes(key)) { objects = true; skip++; return; }
      if (['del','moveFrom','pPrChange','rPrChange'].includes(key)) { skip++; return; }
      if (key === 'p') {
        if (p || rows.length > 40000) throw invalid();
        p = {text:''};
      }
      if (!p) return;
      if (parent === 'pPr' && key === 'pStyle') p.style = attr('val');
      if (parent === 'pPr' && key === 'outlineLvl') p.level = outline(attr('val'));
      if (key === 'br' || key === 'cr') append('\n');
      if (key === 'tab') append('\t');
      if (key === 'noBreakHyphen') append('\u2011');
    },
    text:append,
    close(key) {
      if (skip) { skip--; return; }
      if (key === 'body') inBody = false;
      if (key !== 'p' || !p) return;
      const style = lookup(p.style);
      const level = style === 'title' ? style : p.level ?? style;
      rows.push({text:p.text.trim(),level});
      p = null;
    }
  });
  return {rows,objects};
}

async function importWord({filename,bytes}) {
  if (typeof filename !== 'string' || !/\.docx$/i.test(filename) || !(bytes instanceof Uint8Array) ||
      !bytes.length || bytes.length > 20*1024*1024) throw new Error('请选择 20 MB 以内的 .docx 文件。');
  let doc;
  try {
    const parts = await wordParts(bytes);
    doc = paragraphs(parts.get('word/document.xml'),readStyles(parts.get('word/styles.xml')));
  } catch { throw invalid(); }
  const {rows,objects} = doc;
  let start = rows.findIndex(r=>r.text);
  if (start < 0) throw new Error('没有找到可导入的 Word 正文。');
  // Word's visual wrapping never creates a line break in the XML. An
  // explicit break (Shift+Enter) can separate the title from the body.
  const opening = rows[start];
  const [first,...rest] = opening.text.split('\n');
  const title = first.trim().replace(/\t+/g,' ');
  if (title.length > 150000) throw new Error('文档首段超过 150,000 字，请拆分文档。');
  const remainder = rest.join('\n').trimStart();
  if (!remainder && !rows.slice(start+1).some(row=>row.text)) throw new Error('只找到标题，缺少正文。');
  // A long first paragraph may be prose. Keep an editable copy in the
  // body as well, so replacing the proposed title never loses that prose.
  if (titleLength(title) <= TITLE_LIMIT) {
    if (remainder) opening.text = remainder;
    else start++;
  }
  const lines = [], headings = [];
  let deep = false;
  for (const row of rows.slice(start)) {
    if (!row.text && !lines.length) continue;
    if (row.text && typeof row.level === 'number' && row.level > 0) {
      if (row.level > 6) deep = true;
      headings.push({line:lines.length,level:Math.min(6,row.level)});
      lines.push(row.text.replace(/\s*\n\s*/g,' '));
    } else {
      for (const line of row.text.split('\n')) lines.push(line);
    }
  }
  const body = lines.join('\n').trim();
  if (!body) throw new Error('没有找到可导入的 Word 正文。');
  if (body.length > 150000) throw new Error('文章正文最多 150,000 字，请拆分文档。');
  return {title,body,headings,topics:articleTopics(title,body),objects,deep};
}

module.exports = { importWord };
