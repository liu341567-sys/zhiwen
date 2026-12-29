'use strict';

// Offline wizard only. Testing the final review must never launch a worker.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const { _electron }=require('playwright-core');
const { ProfileStore }=require('../src/profile-store');
const { wordFile,para }=require('./word-fixture.cjs');
const root=path.resolve(__dirname, '..');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'qiye-pictures-'));
const profiles=new ProfileStore(directory);
for (const name of ['甲','乙']) profiles.create({name:'百家号'+name,platformId:'baijiahao'});

async function run() {
  const app=await _electron.launch({chromiumSandbox: true,args: [path.join(root,'tests/electron-launch.cjs')],
    cwd:root,env:{...process.env,QIYE_DATA_DIR:directory}});
  let page;
  const errors=[];
  try {
    for(let i=0;i<200&&!page;i++){
      page=app.windows().find(p=>p.url().endsWith('/renderer/index.html'));
      if (!page) await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.ok(page);
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    const studio=(name,input)=>page.evaluate(([key,data])=>window.browserAPI.studio(key,data),[name,input]);
    const button=(key,id)=>page.locator('[data-do="'+key+'"]'+(id?'[data-id="'+id+'"]':'')).first();
    const press=(...args)=>button(...args).click();
    const upload=async(key,files,id)=>{
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),press(key,id)]);
      if (Array.isArray(files)) assert.ok(chooser.isMultiple());
      await chooser.setFiles(files);
    };
    const closed=()=>page.locator('#qs-dialog').waitFor({state:'hidden'});
    const width=async()=>{
      const overflow=await page.locator('#publishing-view').evaluate(el=>el.scrollWidth-el.clientWidth);
      assert.ok(overflow<=2,'View overflow '+overflow);
    };
    const write=(name,bytes)=>{
      const file=path.join(directory,name);
      fs.writeFileSync(file,bytes);
      return file;
    };
    const titles=['题'.repeat(65),'存量文章','新产品体验','周末短途旅行','技术发展观察'];
    const docs=await Promise.all(titles.map(async(title,i)=>write(i+'.docx',await wordFile(
      para(' ')+para(title,i===1?'s1':'Normal')+para('首节','s2')+para('这篇文章的正文。')))));
    docs.splice(2,0,write('损坏的文件.docx',Buffer.from('not a zip')));
    const png=name=>fs.readFileSync(path.join(root,'src/assets',name));
    const a=write('封面10.png',png('qiye.png')),b=write('封面2.png',png('platforms/baijiahao.png'));
    const c=write('封面3.png',png('platforms/toutiao.png'));
    const image=async file=>studio('cover',new Uint8Array(fs.readFileSync(file)));
    const [A,B,C]=await Promise.all([a,b,c].map(image));
    assert.equal(new Set([A,B,C]).size,3);
    await page.click('#publishing-navigation');
    await page.locator('#qs-list .qs-empty').waitFor();
    await upload('import',docs);
    await page.locator('.cv-report').first().waitFor();
    assert.match(await page.locator('#qs-dialog').innerText(),/已导入 5 份，未导入 1 份/);
    assert.match(await page.locator('#qs-dialog').innerText(),/损坏的文件/);
    await press('dismiss'); await closed();
    const media=await studio('list');
    assert.deepEqual(media.map(x=>x.title),titles);
    const first=media[0].id;
    assert.equal((await studio('read',first)).body.split('\n')[0],titles[0]);
    const second=media[1].id;
    await press('edit',second);
    await upload('cover-item',c);
    await page.locator('#qs-editor-cover img').waitFor();
    await press('save'); await closed();
    // Force a known selection order independent of the library's edit order.
    for (const item of media) await page.locator('[data-pick="'+item.id+'"]').check();
    await press('accounts');
    await page.locator('[data-pick]').first().waitFor();
    await page.check('#qs-page'); await press('information');
    const firstRow=page.locator('.cv-article').filter({has:button('tune',first)});
    await firstRow.waitFor();
    assert.equal(await firstRow.locator('.cv-issues .qs-status').count(),2);
    assert.equal(await button('timeline').isDisabled(),true);
    await press('info-filter','title');
    assert.equal(await page.locator('.cv-article').count(),1);
    await press('tune',first);
    assert.match(await page.locator('#qs-title-count').innerText(),/65 \/ 64/);
    await page.fill('#qs-title-input','新'.repeat(64));
    assert.match(await page.locator('#qs-title-count').innerText(),/64 \/ 64/);
    await press('save'); await closed();
    await press('reset');
    assert.equal(await firstRow.locator('.cv-issues .qs-status').count(),1);
    await press('timeline-clean'); await press('review');
    assert.match(await button('confirm').innerText(),/1 条/);
    await press('back');await press('back');
    await upload('cover-default',[a,b]);
    await page.locator('.cv-picture').nth(1).waitFor();
    const pictures=()=>page.locator('#qs-list .cv-article').evaluateAll(nodes=>
      nodes.map(n=>n.querySelector('img[data-thumb]')?.dataset.thumb||''));
    assert.deepEqual(await pictures(),[A,C,B,'','']);
    await width();
    await upload('cover-one',b,media[3].id);
    await page.waitForFunction(()=>!document.getElementById('qiye-studio').hasAttribute('aria-busy'));
    assert.deepEqual(await pictures(),[A,C,B,B,'']);
    await press('tune',media[3].id);
    await press('inherit'); await closed();
    assert.deepEqual(await pictures(),[A,C,B,'','']);
    await upload('cover-default',[c,write('坏图.png',Buffer.from('bad png'))]);
    await page.locator('#qs-alert').filter({hasText:/本次选图未应用/}).waitFor();
    assert.deepEqual(await pictures(),[A,C,B,'','']);
    await page.locator('.cv-panel').evaluate((panel,bytes)=>{
      const dataTransfer=new DataTransfer();
      dataTransfer.items.add(new File([new Uint8Array(bytes)],'拖入.png',{type:'image/png'}));
      for(const type of ['dragover','drop']) panel.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true}));
    },Array.from(fs.readFileSync(c)));
    await page.locator('[data-slot="2"]').waitFor();
    assert.deepEqual(await pictures(),[A,C,B,C,'']);
    await press('cv-remove','2');
    await press('cv-mode','uniform');
    assert.deepEqual(await pictures(),[A,C,A,A,A]);
    assert.match(await page.locator('.cv-panel').innerText(),/1 张未用/);
    await press('cv-mode','cycle');
    assert.deepEqual(await pictures(),[A,C,B,A,B]);
    await press('cv-sort');
    assert.deepEqual(await pictures(),[B,C,A,B,A]);
    await page.locator('[data-slot="0"]').dragTo(page.locator('[data-slot="1"]'));
    assert.deepEqual(await pictures(),[A,C,B,A,B]);
    await upload('cv-replace',c,'1');
    await page.waitForFunction(([id])=>document.querySelector('[data-slot="1"] img')?.dataset.thumb===id,[C]);
    assert.deepEqual(await pictures(),[A,C,C,A,C]);
    await press('cv-remove','1');
    await upload('cover-default',b);
    await page.locator('[data-slot="1"]').waitFor();
    assert.deepEqual(await pictures(),[A,C,B,A,B]);
    await app.evaluate(({BrowserWindow})=>{
      BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/renderer/index.html')).setSize(900,600);
    });
    await page.waitForFunction(()=>innerWidth<=900);
    await width();
    await page.fill('#qs-query',titles.at(-1));
    assert.deepEqual(await pictures(),[B]);
    await page.fill('#qs-query','');
    await press('timeline');await press('review');
    assert.deepEqual(await pictures(),[A,C,B,A,B]);
    await page.selectOption('#qs-spread','all');
    await page.waitForFunction(()=>document.querySelectorAll('.cv-article').length===10);
    assert.deepEqual(await pictures(),[A,A,C,C,B,B,A,A,B,B]);
    await width();
    assert.equal((await studio('read',first)).cover,'');
    assert.equal((await studio('read',second)).cover,C);
    assert.deepEqual((await studio('batches')).batches,[]);
    assert.deepEqual(errors,[]);
    console.log('Multi-error checks, partial Word import, title counter, valid-only review and per-article cover allocation passed.');
  } catch(err) {
    if(page) console.error(errors,(await page.locator('#qiye-studio').innerText({timeout:1000}).catch(()=>'' )).slice(-450));
    throw err;
  } finally {await app.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;})
  .finally(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
