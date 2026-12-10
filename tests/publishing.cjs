'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { ProfileStore, partitionFor } = require('../src/profile-store');
const { EDITOR_URL } = require('../src/baijiahao');

const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qiye-article-'));
const store = new ProfileStore(directory);
const profiles = ['百家号甲', '百家号乙'].map(name => store.create({ name, platformId: 'baijiahao' }));
const other = store.create({ name: '其他平台', platformId: 'zhihu' });
const fixtureHtml = `<!doctype html><title>百家号图文测试</title>
  <div class="input-box"><textarea maxlength="30"></textarea></div>
  <div class="edui-editor"><iframe srcdoc="<body class=news-editor-pc contenteditable=true></body>"></iframe></div>
  <button id="topic-open" type="button">添加话题</button>
  <div id="topic-dialog" role="dialog" aria-label="添加话题" hidden>
    <input aria-label="搜索话题" aria-controls="topic-options" />
    <div id="topic-options" role="listbox" aria-multiselectable="true"></div>
  </div>
  <script>
    document.getElementById('topic-open').onclick = () => { document.getElementById('topic-dialog').hidden = false; };
    document.querySelector('input').oninput = event => {
      const topic = event.target.value;
      const item = document.createElement('div');
      item.role = 'option';
      item.ariaSelected = 'false';
      item.textContent = topic === '科技观察' ? topic : topic + '相关';
      item.onclick = () => {
        item.ariaSelected = 'true';
        const selected = document.createElement('button');
        selected.type = 'button';
        selected.ariaLabel = '移除话题 ' + item.textContent;
        selected.textContent = item.textContent;
        document.body.append(selected);
      };
      document.getElementById('topic-options').replaceChildren(item);
    };
  </script>
  <button onclick="window.didSubmit = true">发布</button>`;
const article = { title: '试点文章', body: '第一段 <b>原始文本</b>\n\n第二段 & 测试' };

async function findPage(app, matches, label) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    const page = app.windows().find(matches);
    if (page) return page;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out opening ${label}`);
}

async function launch() {
  const app = await _electron.launch({ chromiumSandbox: true,
    args: [...(process.platform === 'linux' ? ['--disable-setuid-sandbox'] : []), path.join(root, 'tests/electron-launch.cjs')],
    cwd: root, env: { ...process.env, QIYE_DATA_DIR: directory } });
  try {
    await app.evaluate(async ({ session }, { partitions, fixtureHtml, url }) => {
      for (const [index, partition] of partitions.entries()) {
        const own = session.fromPartition(partition);
        await own.cookies.set({ url, name: 'publishing_fixture', value: String(index) });
        const editor = index === 1 ? fixtureHtml.replace('</textarea>', '已有草稿</textarea>') : fixtureHtml;
        own.protocol.handle('https', request => new Response(request.url === url ? editor : '<title>原环境页面</title>', {
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        }));
      }
    }, { partitions: profiles.map(profile => partitionFor(profile.id)), fixtureHtml, url: EDITOR_URL });
    const shell = await findPage(app, page => page.url().endsWith('/renderer/index.html'), 'Qiye shell');
    await shell.waitForFunction(() => !document.body.classList.contains('navigation-loading'));
    return { app, shell };
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function stage(shell, draft) {
  await shell.locator('#article-title').fill(draft.title);
  await shell.locator('#article-body').fill(draft.body);
  await shell.locator('#article-add').click();
}

(async () => {
  let { app, shell } = await launch();
  try {
    const publishing = '#publishing-navigation';
    await shell.locator(publishing).click();
    await shell.locator('#publishing-view').waitFor();
    assert.equal(await shell.locator(publishing).getAttribute('aria-current'), 'page');
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), false);
    assert.deepEqual(await shell.locator('#article-profiles label').allTextContents(), profiles.map(profile => profile.name));
    await assert.rejects(shell.evaluate(({ article, id }) => browserAPI.addArticle({ ...article, profileIds: [id] }), { article, id: other.id }), /请选择百家号环境/);
    const accounts = await shell.locator('#article-profiles input').all();
    await shell.locator('#article-files').setInputFiles({ name: '稿件.md', mimeType: 'text/markdown',
      buffer: Buffer.from(`# ${article.title}\n\n${article.body}\n\n话题：科技观察、待匹配话题`) });
    await shell.locator('#article-draft-list').getByText(article.title, { exact: true }).waitFor();
    assert.match(await shell.locator('#article-draft-list').textContent(), /#科技观察 #待匹配话题/);
    await accounts[0].check();
    await shell.locator('#article-preview').click();
    assert.match(await shell.locator('#article-plan-summary').textContent(), /1 篇稿件 · 1 条任务/);
    await accounts[1].check();
    assert.equal(await shell.locator('#article-plan').isVisible(), false);
    await shell.locator('#article-distribution').selectOption('all');
    await shell.locator('#article-preview').click();
    assert.match(await shell.locator('#article-plan-summary').textContent(), /1 篇稿件 · 2 条任务/);
    await shell.locator('#article-confirm').click();
    await shell.locator('.article-target').last().waitFor();
    assert.equal(await shell.locator('.article-target').count(), 2);

    for (const [index, profile] of profiles.entries()) {
      const existing = new Set(app.windows());
      await shell.getByRole('button', { name: `打开 ${profile.name} 的创作页` }).click();
      await shell.locator('#article-toolbar').waitFor();
      const editor = await findPage(app, page => !existing.has(page) && page.url() === EDITOR_URL, 'Baijiahao editor');
      const textarea = editor.locator('textarea');
      await textarea.waitFor();
      await editor.frameLocator('iframe').locator('body').waitFor({ state: 'attached' });
      await shell.waitForFunction(() => !document.querySelector('#article-fill').disabled);
      assert.match(await editor.evaluate(() => document.cookie), new RegExp(`publishing_fixture=${index}(?:;|$)`));

      if (index === 1) {
        assert.equal(await shell.evaluate(async () => {
          const state = await browserAPI.getState();
          return browserAPI.fillArticle(state.openTabs.find(tab => tab.id === state.activeId).article.id);
        }), 'occupied');
        assert.equal(await textarea.inputValue(), '已有草稿');
        await textarea.clear();
        await shell.locator('#article-fill').click();
      }
      await editor.waitForFunction(title => document.querySelector('textarea').value === title, article.title);
      await editor.getByRole('button', { name: '移除话题 科技观察' }).waitFor();
      assert.equal(await editor.getByRole('button', { name: '移除话题 待匹配话题相关' }).count(), 0);
      await shell.waitForFunction(() => document.querySelector('#article-toolbar-status').textContent === '已填入 · 1 个话题待核对');
      assert.equal(await editor.frameLocator('iframe').locator('body').innerText(), article.body);
      assert.equal(await editor.frameLocator('iframe').locator('b').count(), 0);
      assert.equal(await editor.evaluate(() => window.didSubmit), undefined);
      const snapshot = await shell.evaluate(() => browserAPI.getState());
      assert.equal(snapshot.activeId, profile.id);
      assert.equal(snapshot.openTabs.find(tab => tab.id === profile.id).popupActive, true);
      await shell.locator('#article-copy-title').click();
      await shell.waitForFunction(() => !document.querySelector('#article-copy-title').disabled);
      assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), article.title);
      await shell.locator(publishing).click();
      await shell.locator('#publishing-view').waitFor();
      await shell.locator('.article-target').nth(index).getByText('已预填 · 待核对').waitFor();
    }

    await shell.getByRole('button', { name: `打开 ${profiles[0].name} 的创作页` }).click();
    await shell.locator('#article-toolbar').waitFor();
    assert.equal(app.windows().filter(page => page.url() === EDITOR_URL).length, 2);
    await shell.locator('#temporary-page-button').click();
    await shell.locator('#article-toolbar').waitFor({ state: 'hidden' });
    assert.equal((await shell.evaluate(() => browserAPI.getState())).openTabs.find(tab => tab.id === profiles[0].id).popupActive, false);

    await shell.locator(publishing).click();
    const batch = ['甲稿', '乙稿', '丙稿'];
    await shell.locator('#article-body').fill('# 甲稿\n\n直接粘贴的正文。\n\n话题：创作经验');
    await shell.waitForFunction(() => document.querySelector('#article-title').value === '甲稿');
    assert.equal(await shell.locator('#article-topics').inputValue(), '创作经验');
    await shell.locator('#article-add').click();
    for (const title of batch.slice(1)) await stage(shell, { ...article, title });
    await shell.locator('#article-distribution').selectOption('sequence');
    await accounts[1].uncheck();
    await shell.locator('#article-preview').click();
    const plan = shell.locator('#article-plan-rows select');
    const plannedIds = () => plan.evaluateAll(selects => selects.map(select => select.value));
    const [first, second] = profiles.map(profile => profile.id);
    assert.deepEqual(await plannedIds(), [first, first, first]);
    await accounts[1].check();
    await shell.locator('#article-preview').click();
    assert.deepEqual(await plannedIds(), [first, second, first]);
    await plan.last().selectOption(second);
    assert.match(await shell.locator('#article-plan-counts').textContent(), /百家号甲 1 篇 · 百家号乙 2 篇/);
    await shell.locator('#article-confirm').click();
    await shell.locator('#article-queue h3').first().waitFor();
    await shell.waitForFunction(() => document.querySelectorAll('#article-queue h3').length === 4);
    assert.deepEqual(await shell.locator('#article-queue h3').allTextContents(), [...batch, article.title]);
    assert.deepEqual(await shell.locator('#article-queue > li').evaluateAll(rows => rows.slice(0, 3).map(row => row.querySelector('.article-target strong').textContent)),
      ['百家号甲', '百家号乙', '百家号乙']);

    for (const { id } of profiles) await shell.evaluate(id => browserAPI.closeProfile(id), id);
    await app.close();
    app = null;
    ({ app, shell } = await launch());
    await shell.locator(publishing).click();
    await shell.locator('.article-queue-item').first().waitFor();
    assert.equal(await shell.getByText('已预填 · 待核对', { exact: true }).count(), 2);
    await shell.evaluate(id => browserAPI.deleteProfile(id), second);
    const orphan = shell.locator('.article-queue-item').filter({ has: shell.getByRole('heading', { name: '乙稿', exact: true }) });
    await orphan.getByText('环境已删除 · 待重新分配').waitFor();
    await orphan.getByRole('combobox').selectOption(first);
    await orphan.getByRole('button', { name: '重新分配' }).click();
    await orphan.getByRole('button', { name: '打开 百家号甲 的创作页' }).waitFor();
    console.log('Baijiahao assignment modes, manual overrides, orphan reassignment, isolated editors and restart recovery passed.');
  } finally { if (app) await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(directory, { recursive: true, force: true }));
