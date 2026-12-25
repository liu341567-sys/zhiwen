'use strict';
const { ZipFile } = require('yazl');

const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const styles = `<w:styles xmlns:w="${ns}">
  <w:style w:type="paragraph" w:styleId="docTitle"><w:name w:val="标题"/></w:style>
  <w:style w:type="paragraph" w:styleId="s1"><w:name w:val="Heading 1"/></w:style>
  <w:style w:type="paragraph" w:styleId="s2"><w:name w:val="标题 2"/></w:style>
  <w:style w:type="paragraph" w:styleId="mine"><w:basedOn w:val="s2"/></w:style>
  <w:style w:type="paragraph" w:styleId="s3"><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
</w:styles>`;
const para = (text,style) => `<w:p>${style ? '<w:pPr><w:pStyle w:val="'+style+'"/></w:pPr>' : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const article = para('分级标题示例','docTitle') + para('第一章','s1') +
  para('正文 &lt;标签&gt; &amp; 符号') + para('第二节','mine') + para('') + para('第三层','s3') +
  para('第四层','Heading4') + para('第五层','Heading5') +
  '<w:p><w:pPr><w:outlineLvl w:val="5"/></w:pPr><w:r><w:t>第</w:t></w:r><w:r><w:t>六层</w:t></w:r></w:p>' +
  para('最后一段。');

function zip(parts) {
  const file = new ZipFile(), chunks = [];
  return new Promise((resolve,reject) => {
    file.outputStream.on('data',chunk=>chunks.push(chunk));
    file.outputStream.once('end',()=>resolve(Buffer.concat(chunks)));
    file.outputStream.once('error',reject);
    for (const [name,content] of Object.entries(parts)) file.addBuffer(Buffer.from(content),name);
    file.end();
  });
}

function wordFile(content=article) {
  return zip({
    'word/document.xml':`<w:document xmlns:w="${ns}"><w:body>${content}</w:body></w:document>`,
    'word/styles.xml':styles
  });
}
module.exports = { wordFile,zip,para,ns };
