'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../../package.json');
const { createInspector } = require('./editor');
const { createToutiaoUpload } = require('./toutiao-upload');
const { mountRecorder } = require('./recorder');

// Bundle the pinned MIT library locally. No remote @require, CDN or extra
// permission is needed in either the sandboxed view or the userscript.
const vendor = name => fs.readFileSync(path.join(__dirname,'vendor',name),'utf8');
const library = '/* @medv/finder 4.0.2\n' + vendor('finder.LICENSE.txt') + '\n*/\n' +
  vendor('finder.mjs').replace(/^export function /gm,'function ');
const inspectorFor = platform => '(() => {\n' + library + '\nreturn (' + createInspector + ')(finder,' + JSON.stringify(platform) +
  (platform==='toutiao' ? ',' + createToutiaoUpload : '') + ');\n})()';
const inspectorCode = inspectorFor('baijiahao');
function recorderCode(nativeWindow,platform='baijiahao') {
  return '(() => {\n"use strict";\nconst inspect = ' + inspectorFor(platform) + ';\nreturn (' +
    mountRecorder + ')(inspect,' + JSON.stringify(version) + ',' + Boolean(nativeWindow) + ');\n})();\n';
}
function userScript() {
  return `// ==UserScript==
// @name         栖页 · 百家号页面采集器
// @namespace    https://github.com/liu341567-sys/zhiwen
// @version      ${version}
// @description  本地诊断文章编辑器并导出脱敏操作记录。请勿点击真实发布。
// @match        https://baijiahao.baidu.com/builder/rc/edit*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==
` + recorderCode(false);
}
module.exports = { inspectorFor, inspectorCode, recorderCode, userScript };
