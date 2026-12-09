'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { _electron } = require('playwright-core');
const { ProfileStore } = require('../src/profile-store');
const presets = require('../src/platform-presets.json');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'test-results', 'ui');
const pause = ms => new Promise(r => setTimeout(r, ms));
let checks = 0;
async function until(test, label) { const end = Date.now() + 12000; while (Date.now() < end) { if (await test()) return; await pause(50); } throw new Error(`Timed out: ${label}`); }
function check(label, test) { test(); checks++; console.log(`✓ ${label}`); }
async function run(scale, origin) {
  const before = checks;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qiye-navigation-'));
  const store = new ProfileStore(directory);
  for (let i = 0; i < 50; i++) {
    const profile = store.create({ name: `导航账号${String(i + 1).padStart(2, '0')}`, startUrl: origin, ...(i % 3 ? { platformId: presets[i % 9].id } : {}) });
    store.touchUrl(profile.id, origin);
  }
  const ids = store.getState().profiles.map(p => p.id);
  let app;
  const launch = async () => {
    app = await _electron.launch({ chromiumSandbox: true, args: [...(process.platform === 'linux' ? ['--disable-setuid-sandbox'] : []),
      `--force-device-scale-factor=${scale}`, path.join(root, 'tests/electron-launch.cjs')], cwd: root, env: { ...process.env, QIYE_DATA_DIR: directory } });
    let shell; await until(() => { shell = app.windows().find(page => page.url().endsWith('/renderer/index.html')); return shell; }, 'manager');
    await shell.waitForFunction(() => document.querySelector('#environment-navigation') && !document.body.classList.contains('navigation-loading'));
    await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), 'native window ready');
    await until(() => { const file = path.join(directory, 'ui-preferences.json'); return fs.existsSync(file) && !!JSON.parse(fs.readFileSync(file, 'utf8')).windowSize; }, 'initial layout saved even without a resize');
    return shell;
  };
  try {
    let shell = await launch();
    const area = await app.evaluate(({ BrowserWindow, screen }) => {
      const main = BrowserWindow.getAllWindows()[0], area = screen.getDisplayMatching(main.getBounds()).workArea;
      main.setMinimumSize(0, 0); const frame = main.getBounds(), size = main.getContentSize();
      main.setContentSize(Math.min(1000, area.width - frame.width + size[0]), Math.min(700, area.height - frame.height + size[1])); return area;
    });
    const state = () => shell.evaluate(() => browserAPI.getState());
    const environment = () => shell.locator('#environment-navigation');
    const preview = () => environment().click({ button: 'right' });
    const toggleBounds = () => shell.locator('#sidebar-toggle').boundingBox();
    const layout = () => shell.evaluate(() => {
      const r = n => { const b = n.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; };
      return { main: r(document.querySelector('.main-panel')), rail: r(document.querySelector('.global-navigation')), sidebar: r(document.querySelector('.sidebar')), list: r(document.querySelector('#profile-list')) };
    });
    const identity = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children
      .filter(v => v.webContents?.profileId).map(v => ({ id: v.webContents.profileId, wc: v.webContents.id, bounds: v.getBounds(), visible: v.getVisible() })));
    await shell.evaluate(id => browserAPI.openProfile(id), ids[30]);
    let account; await until(() => { account = app.windows().find(page => page.url() === origin); return account; }, 'account');
    await account.waitForFunction(() => window.ready);
    await account.evaluate(() => { localStorage.setItem('navigation-data', 'retained'); document.cookie = 'navigation=retained;Path=/'; });
    const baseNative = await identity();
    await shell.locator('#profile-list').evaluate(n => n.scrollTop = 1800);
    await pause(150);
    await shell.waitForFunction(() => [...document.querySelectorAll('.profile-row img')].every(img => img.complete && img.naturalWidth > 0));
    await shell.evaluate(() => window.__navRows = [...document.querySelectorAll('.profile-row')].map(row => ({ row, icon: row.querySelector('.profile-icon'), image: row.querySelector('img'), id: row.dataset.profileId })));
    const sameRows = () => shell.evaluate(() => window.__navRows.every(old => old.row.isConnected && old.row.querySelector('.profile-icon') === old.icon && old.row.querySelector('img') === old.image));
    await app.evaluate(({ BrowserWindow }, id) => {
      const wc = BrowserWindow.getAllWindows()[0].contentView.children.find(view => view.webContents?.profileId === id).webContents;
      wc.session.protocol.handle('https', () => new Response('<!doctype html><title>Platform icon fixture</title>', {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      }));
    }, ids[30]);
    const fixtureTab = shell.locator(`[data-focus-key="tab:${ids[30]}"]`);
    for (const [url, resource] of [['https://www.toutiao.com/', 'toutiao.png'], ['https://mp.weixin.qq.com/', 'weixin-official.webp']]) {
      await shell.evaluate(url => browserAPI.navigate(url), url);
      await fixtureTab.locator(`img[src$="/${resource}"]`).waitFor();
    }
    await shell.evaluate(url => browserAPI.navigate(url), origin);
    await account.waitForFunction(() => window.ready);
    await fixtureTab.locator('.tab-platform-icon svg').waitFor();
    const token = await account.evaluate(() => window.navigationToken = crypto.randomUUID());
    assert.equal(await fixtureTab.locator('.tab-color-dot').count(), 0);
    check(`navigation-${scale}: the tab icon follows two current platform pages and a custom page`, () => assert.ok(true));
    const initial = await layout();
    check(`navigation-${scale}: fixed rail and secondary width leave a flexible workspace`, () => { assert.equal(initial.rail.width, 64); assert.equal(initial.sidebar.width, 240); assert.ok(initial.main.width >= 360); });
    await shell.waitForFunction(() => { const logo = document.querySelector('.rail-logo'); return logo.complete && logo.naturalWidth > 0; });
    const branding = await shell.evaluate(() => {
      const logo = document.querySelector('.rail-logo'), rect = logo.getBoundingClientRect();
      const rail = document.querySelector('.global-navigation').getBoundingClientRect();
      const title = document.getElementById('secondary-title'), heading = title.getBoundingClientRect();
      const create = document.getElementById('sidebar-create').getBoundingClientRect();
      return { natural: [logo.naturalWidth, logo.naturalHeight], rect: { width: rect.width, height: rect.height },
        centered: Math.abs((rect.left + rect.right) / 2 - (rail.left + rail.right) / 2) <= 1,
        oldLogoCount: document.querySelectorAll('#environment-sidebar-content .brand, .brand-logo').length,
        title: title.textContent, titleFits: title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight,
        titleGap: create.top - heading.bottom, toggleCount: document.querySelectorAll('#sidebar-toggle').length,
        oldControls: document.querySelectorAll('#sidebar-collapse, #sidebar-expand, #settings-sidebar-toggle').length };
    });
    const fixedToggle = await toggleBounds();
    await shell.screenshot({ path: path.join(output, `navigation-${scale}-expanded.png`) });
    check(`navigation-${scale}: original vertical logo is proportional and centered; redundant logo and collapse controls are absent`, () => {
      assert.deepEqual(branding.natural, [998, 1313]); assert.ok(branding.centered);
      assert.ok(Math.abs(branding.rect.width / branding.rect.height - 998 / 1313) < .01);
      assert.equal(branding.oldLogoCount, 0); assert.equal(branding.oldControls, 0); assert.equal(branding.toggleCount, 1);
      assert.equal(branding.title, '账号环境管理'); assert.equal(branding.titleFits, true); assert.ok(branding.titleGap < 30);
    });
    assert.deepEqual(await shell.locator('.global-navigation button').evaluateAll(buttons => buttons.map(button => button.id)),
      ['home-navigation', 'environment-navigation', 'sidebar-toggle']);
    await shell.locator('#data-path-button').click();
    assert.ok((await shell.locator('#data-path-detail').textContent()).includes(directory));
    await shell.locator('#data-path-button').click();
    const beforeHome = (await identity())[0];
    const beforeHomeScroll = await shell.locator('#profile-list').evaluate(node => node.scrollTop);
    await shell.locator('#home-navigation').click();
    await shell.locator('#home-view').waitFor({ state: 'visible' });
    assert.equal(await shell.locator('#overview-view').isVisible(), false);
    for (const selector of ['#secondary-sidebar', '#tab-bar', '#sidebar-toggle']) {
      assert.equal(await shell.locator(selector).isVisible(), false);
    }
    assert.equal((await layout()).main.x, 64);
    assert.equal(await shell.locator('#home-saved-count').textContent(), '50');
    assert.equal(await shell.locator('#home-open-count').textContent(), '1');
    assert.equal(await shell.locator('#home-platform-count').textContent(), '6');
    const breakdown = await shell.locator('.home-platform-row').evaluateAll(rows => rows.map(row => ({
      name: row.querySelector('.home-platform-name').textContent,
      count: row.querySelector('meter').value,
      total: row.querySelector('meter').max,
    })));
    assert.equal(breakdown.length, 7);
    assert.ok(breakdown.every(row => row.total === 50));
    assert.equal(breakdown.reduce((sum, row) => sum + row.count, 0), 50);
    assert.equal(breakdown.find(row => row.name === '自定义网址').count, 17);
    assert.equal((await state()).openTabs.length, 1);
    const homeNative = (await identity())[0];
    assert.equal(homeNative.visible, false);
    assert.equal(homeNative.wc, beforeHome.wc);
    assert.deepEqual(homeNative.bounds, beforeHome.bounds);
    await shell.keyboard.press('Control+t');
    assert.equal(await shell.locator('#profile-dialog').isVisible(), false);
    assert.equal(await shell.locator('#home-enter').innerText(), '立即使用');
    assert.deepEqual(await shell.locator('#home-available-platforms li').allTextContents(), ['抖音', '快手', '百家号']);
    const previews = shell.locator('#home-environments li');
    assert.equal(await previews.count(), 3);
    assert.equal(await previews.first().locator('.home-environment-name').textContent(), '导航账号31');
    assert.equal(await previews.first().locator('.home-environment-status').textContent(), '已打开');
    assert.equal(await previews.locator('button').count(), 0);
    await shell.locator('#home-hero-art img').evaluate(image => image.decode());
    const motion = () => shell.locator('#home-hero-art').evaluate(node => node.getAnimations({ subtree: true })
      .map(animation => ({ state: animation.playState, loops: animation.effect.getTiming().iterations === Infinity })));
    const hasMotion = status => motion().then(items => items.length === 2 && items.every(item => item.state === status && item.loops));
    const motionToggle = shell.locator('#home-motion-toggle');
    await shell.emulateMedia({ reducedMotion: 'no-preference' });
    await until(() => hasMotion('running'), 'session artwork loops');
    await motionToggle.click();
    await until(() => hasMotion('paused'), 'all session animations pause');
    assert.equal(await motionToggle.innerText(), '播放动效');
    await motionToggle.click();
    await until(() => hasMotion('running'), 'session animations resume');
    await shell.emulateMedia({ reducedMotion: 'reduce' });
    await until(() => motion().then(items => items.length === 0), 'artwork becomes static when reduced motion is requested');
    assert.equal(await motionToggle.isVisible(), false);
    assert.equal(await shell.locator('#home-open-count').textContent(), '1');
    await shell.emulateMedia({ reducedMotion: null });
    check(`navigation-${scale}: only the illustration loops and its motion can be paused or disabled`, () => assert.ok(true));
    await shell.screenshot({ path: path.join(output, `navigation-${scale}-home.png`) });
    await shell.locator('#home-enter').click();
    await shell.locator('#overview-view').waitFor({ state: 'visible' });
    assert.equal(await shell.locator('#profile-cards .profile-card').count(), ids.length);
    assert.equal(await shell.locator('#profile-list').evaluate(node => node.scrollTop), beforeHomeScroll);
    await shell.locator(`[data-focus-key="tab:${ids[30]}"]`).click();
    await until(() => identity().then(v => v[0].visible), 'original native page after landing-page navigation');
    check(`navigation-${scale}: read-only Home summarizes local accounts and preserves tabs, viewport and sidebar scroll`, () => assert.ok(true));
    await shell.locator('#sidebar-toggle').click();
    await until(() => shell.locator('.app-shell').getAttribute('class').then(c => c.includes('sidebar-collapsed')), 'collapsed');
    await until(() => identity().then(v => v[0].bounds.x === 64), 'expanded native account viewport');
    const collapsed = await layout(), collapsedNative = await identity();
    await shell.locator('#home-navigation').click();
    await shell.locator('#home-view').waitFor({ state: 'visible' });
    await preview();
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), false);
    assert.equal(await shell.locator('#sidebar-overlay-backdrop').isVisible(), false);
    assert.equal((await state()).uiPreferences.sidebarCollapsed, true);
    await shell.locator('#home-enter').click();
    await shell.locator('#overview-view').waitFor({ state: 'visible' });
    assert.equal(await shell.locator('#sidebar-toggle').isVisible(), true);
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), false);
    check(`navigation-${scale}: full collapse releases exactly the secondary width without recreating the account`, () => { assert.equal(collapsed.main.width - initial.main.width, 240); assert.equal(collapsedNative[0].wc, baseNative[0].wc); });
    await shell.evaluate(() => {
      window.__sidebarTransitions = [];
      window.__sidebarObserver = new MutationObserver(records => {
        window.__sidebarTransitions.push(...records.map(record => record.oldValue));
      });
      window.__sidebarObserver.observe(document.querySelector('.app-shell'), { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    });
    await environment().click();
    await shell.locator('#overview-view').waitFor({ state: 'visible' });
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), false);
    assert.deepEqual((await layout()).main, collapsed.main);
    assert.equal((await state()).uiPreferences.sidebarCollapsed, true);
    assert.deepEqual(await toggleBounds(), fixedToggle);
    const transitions = await shell.evaluate(() => { window.__sidebarObserver.disconnect(); return window.__sidebarTransitions; });
    check(`navigation-${scale}: a normal environment click keeps the sidebar hidden without a transient cover or changing layout preference`, () => {
      assert.ok(transitions.every(value => value.includes('sidebar-collapsed') && !value.includes('sidebar-overlay')));
    });
    await shell.locator(`[data-focus-key="tab:${ids[30]}"]`).click();
    await until(() => identity().then(v => v[0].visible), 'native account visible before preview');
    await preview();
    await until(() => shell.locator('.app-shell').getAttribute('class').then(c => c.includes('sidebar-overlay')), 'explicit temporary cover');
    // Wall-clock delay is not proof that Chromium's compositor completed the
    // reveal on a busy Windows runner. Retain exact geometry assertions after
    // the actual local animation finishes.
    await shell.locator('#secondary-sidebar').evaluate(async node => {
      await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {})));
    });
    assert.deepEqual((await layout()).main, collapsed.main);
    assert.equal((await layout()).sidebar.x, 64);
    const coverNative = await identity();
    assert.deepEqual(coverNative[0].bounds, collapsedNative[0].bounds); assert.equal(coverNative[0].wc, baseNative[0].wc);
    assert.equal(await shell.locator('#navigation-page-frame').isVisible(), true);
    check(`navigation-${scale}: temporary sidebar covers rather than resizes the workspace and retains the same native viewport`, () => assert.ok(true));
    const closeHit = await shell.locator('#sidebar-overlay-close').evaluate(n => { const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
    assert.equal(closeHit, true, 'The temporary sidebar close control must be visible and clickable above the backdrop');
    await shell.screenshot({ path: path.join(output, `navigation-${scale}-overlay.png`) });
    const mainBox = collapsed.main;
    await shell.mouse.click(mainBox.x + mainBox.width - 20, mainBox.y + 180);
    await until(() => shell.locator('.app-shell').getAttribute('class').then(c => !c.includes('sidebar-overlay')), 'outside close');
    await until(() => identity().then(v => v[0].visible), 'live native page restored');
    assert.deepEqual((await layout()).main, collapsed.main);
    assert.deepEqual(await account.evaluate(() => ({ token: window.navigationToken, stored: localStorage.getItem('navigation-data'), cookie: document.cookie })),
      { token, stored: 'retained', cookie: 'navigation=retained' });
    await preview();
    await shell.locator('#sidebar-overlay-close').click();
    await shell.locator('#secondary-sidebar').waitFor({ state: 'hidden' });
    await preview();
    await shell.locator('#sidebar-overlay-close').waitFor({ state: 'visible' });
    await shell.locator('#sidebar-toggle').click();
    await shell.locator('#secondary-sidebar').waitFor({ state: 'hidden' });
    assert.equal((await state()).uiPreferences.sidebarCollapsed, true);
    await environment().focus();
    await environment().press('Shift+F10');
    await shell.locator(`[data-focus-key="open:${ids[31]}"]`).click();
    await until(async () => (await state()).activeId === ids[31] && !(await shell.locator('.app-shell').getAttribute('class')).includes('sidebar-overlay'), 'selection closes temporary menu');
    assert.deepEqual((await layout()).main, collapsed.main);
    check(`navigation-${scale}: outside click, close control and successful account selection close only the temporary sidebar`, () => assert.ok(true));
    await shell.locator('#sidebar-toggle').click();
    await until(async () => (await layout()).main.x === 304 && await shell.locator('#secondary-sidebar').isVisible(), 'pinned expansion and native layout');
    assert.equal((await state()).uiPreferences.sidebarCollapsed, false);
    assert.equal(await sameRows(), true);
    check(`navigation-${scale}: explicit expansion restores the sidebar without remounting its rows`, () => assert.ok(true));
    const toggleLabel = await shell.locator('#sidebar-toggle').getAttribute('aria-label');
    check(`navigation-${scale}: one fixed bottom control retains position across expanded, collapsed, and temporary cover states`, () => {
      assert.equal(toggleLabel, '收起侧栏');
    });
    assert.deepEqual(await toggleBounds(), fixedToggle);
    await shell.locator('#profile-search').fill('导航账号');
    await shell.locator('#profile-list').evaluate(n => n.scrollTop = 1600);
    await pause(180); const savedScroll = await shell.locator('#profile-list').evaluate(n => n.scrollTop);
    await shell.locator('#sidebar-toggle').click();
    await shell.locator('#secondary-sidebar').waitFor({ state: 'hidden' });
    const saved = JSON.parse(fs.readFileSync(path.join(directory, 'ui-preferences.json'), 'utf8'));
    assert.equal(saved.sidebarCollapsed, true); assert.equal(saved.environmentSearch, '导航账号');
    assert.ok(Math.abs(saved.environmentScroll - savedScroll) <= 1);
    const savedWindowState = await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows()[0], { width, height } = main.getBounds(), normal = main.getNormalBounds();
      return { visible: { width, height }, normal: { width: normal.width, height: normal.height }, maximized: main.isMaximized() };
    });
    assert.deepEqual(saved.windowSize, savedWindowState.normal);
    assert.equal(saved.windowMaximized, savedWindowState.maximized);
    const savedWindow = savedWindowState.visible;
    await app.close(); app = null;
    fs.writeFileSync(path.join(directory, 'ui-preferences.json'), JSON.stringify({ ...saved, activeModule: 'data', menuScroll: { data: 30 } }));
    shell = await launch();
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()), savedWindowState.maximized);
    const restoredWindow = await app.evaluate(({ BrowserWindow }) => { const { width, height } = BrowserWindow.getAllWindows()[0].getBounds(); return { width, height }; });
    assert.ok(Math.abs(restoredWindow.width - savedWindow.width) <= 2 && Math.abs(restoredWindow.height - savedWindow.height) <= 2, 'Window size is restored within native device-pixel rounding');
    assert.equal(await shell.locator('#secondary-title').textContent(), '账号环境管理');
    assert.ok((await shell.locator('.app-shell').getAttribute('class')).includes('sidebar-collapsed'));
    assert.ok(!(await shell.locator('.app-shell').getAttribute('class')).includes('sidebar-overlay'));
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), false);
    if (await shell.locator('#home-view').isVisible()) await environment().click();
    await preview();
    assert.equal(await shell.locator('#profile-search').inputValue(), '导航账号');
    await until(() => shell.locator('#profile-list').evaluate(n => n.scrollTop > 1000), 'restored list position');
    assert.deepEqual((await state()).profiles.map(p => p.id), ids);
    assert.equal(Object.hasOwn((await state()).uiPreferences, 'activeModule'), false);
    check(`navigation-${scale}: upgrading from a removed entry restores collapsed preference, search, scroll and account order but never a stale overlay`, () => assert.ok(true));
    await shell.locator('#profile-list').evaluate(n => n.scrollTop = 1450);
    const lastScroll = await shell.locator('#profile-list').evaluate(n => n.scrollTop);
    await app.close(); app = null;
    const finalPreferences = JSON.parse(fs.readFileSync(path.join(directory, 'ui-preferences.json'), 'utf8'));
    assert.ok(Math.abs(finalPreferences.environmentScroll - lastScroll) <= 1);
    shell = await launch();
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), false);
    if (await shell.locator('#home-view').isVisible()) await environment().click();
    await preview();
    await until(() => shell.locator('#profile-list').evaluate(n => n.scrollTop > 1000), 'last immediate scroll checkpoint');
    check(`navigation-${scale}: immediate exit after a final scroll checkpoints the current UI without preserving a temporary cover`, () => assert.ok(true));
    await shell.locator('#sidebar-overlay-close').click();
    await shell.locator('#sidebar-toggle').click();
    await until(async () => (await layout()).main.x === 304, 'expanded layout before compact resize');
    await app.evaluate(({ BrowserWindow }) => { const main = BrowserWindow.getAllWindows()[0]; main.unmaximize(); main.setMinimumSize(0, 0); main.setContentSize(600, 480); });
    await until(() => shell.locator('.app-shell').getAttribute('class').then(c => c.includes('sidebar-collapsed')), 'narrow adaptation');
    assert.equal(await shell.evaluate(() => innerWidth), 600);
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'ui-preferences.json'), 'utf8')).sidebarCollapsed, false);
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), false);
    await shell.locator('#sidebar-toggle').click();
    await until(() => shell.locator('#secondary-sidebar').isVisible(), 'explicit narrow cover');
    assert.ok((await layout()).main.width >= 530);
    await shell.locator('#sidebar-toggle').click();
    await shell.locator('#secondary-sidebar').waitFor({ state: 'hidden' });
    check(`navigation-${scale}: narrow-window cover preserves a usable main workspace`, () => assert.ok(true));
    return { scale, actualDpr: await shell.evaluate(() => devicePixelRatio), workArea: area, checks: checks - before, fixtureProfiles: 50 };
  } finally { if (app) await app.close(); fs.rmSync(directory, { recursive: true, force: true }); }
}
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const server = http.createServer((_q, r) => r.end('<!doctype html><title>Local navigation account</title><script>window.ready=true</script><p>Live account retained</p>'));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { for (const scale of [1, 1.25, 1.5]) console.log(JSON.stringify({ navigationSummary: await run(scale, `http://127.0.0.1:${server.address().port}/`) })); console.log(`${checks} navigation checks passed across three real device scales.`); }
  finally { server.closeAllConnections(); await new Promise(r => server.close(r)); }
})().catch(error => { console.error(JSON.stringify({ uiFailure: { message: error.message, stack: error.stack } })); process.exitCode = 1; });
