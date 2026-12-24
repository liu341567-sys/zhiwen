'use strict';
const { userScript } = require('../src/publishing/page-scripts');
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2] || path.join(__dirname,'..','dist');
fs.mkdirSync(dir,{recursive:true});
const output = path.join(dir,'Qiye-Baijiahao-Collector.user.js');
fs.writeFileSync(output,userScript(),'utf8');
console.log(output);
