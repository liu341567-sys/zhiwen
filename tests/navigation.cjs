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
    const { area, width: targetWidth } = await app.evaluate(({ BrowserWindow, screen }) => {
      const main = BrowserWindow.getAllWindows()[0], area = screen.getDisplayMatching(main.getBounds()).workArea;
      main.setMinimumSize(0, 0); const frame = main.getBounds(), size = main.getContentSize();
      const width = Math.min(1000, area.width - frame.width + size[0]);
      main.setContentSize(width, Math.min(700, area.height - frame.height + size[1]));
      return { area, width };
    });
    await shell.waitForFunction(width => Math.abs(innerWidth - width) <= 1, targetWidth);
    const state = () => shell.evaluate(() => browserAPI.getState());
    const environment = () => shell.locator('#environment-navigation');
    const directoryNav = shell.locator('#directory-navigation');
    const railButtons = () => shell.locator('.rail-button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
    const assertStatusColors = async statusSelector => {
      const statuses = shell.locator(statusSelector);
      const color = dot => dot.evaluate(node => getComputedStyle(node).backgroundColor);
      assert.equal(await color(statuses.locator('.status-dot:not(.closed)').first()), 'rgb(0, 138, 61)');
      assert.equal(await color(statuses.locator('.status-dot.closed').first()), 'rgb(139, 150, 164)');
    };
    const assertHeroContainsContent = async () => {
      const clippedContent = await shell.locator('.home-heading').evaluate(heading => {
        const bounds = heading.getBoundingClientRect();
        const content = heading.querySelectorAll('.home-product-name, h1, p, .home-benefits li, .home-actions button');
        return [...content].filter(node => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return [node.getBoundingClientRect(), ...range.getClientRects()].some(rect =>
            rect.width > 0 && rect.height > 0 && (rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom));
        }).map(node => node.textContent.trim());
      });
      assert.deepEqual(clippedContent, []);
    };
    const layout = () => shell.evaluate(() => {
      const r = n => { const b = n.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; };
      return { main: r(document.querySelector('.main-panel')), rail: r(document.querySelector('.global-navigation')),
        sidebar: r(document.querySelector('.sidebar')), list: r(document.querySelector('#profile-list')), viewport: r(document.getElementById('browser-viewport')) };
    });
    const identity = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children
      .filter(v => v.webContents?.profileId).map(v => ({ id: v.webContents.profileId, wc: v.webContents.id, bounds: v.getBounds(), visible: v.getVisible() })));
    const waitRail = width => until(async () => (await layout()).rail.width === width, `navigation width ${width}`);
    const homeRail = await railButtons();
    await shell.locator('#home-enter').click();
    await shell.locator('#overview-view').waitFor({ state: 'visible' });
    assert.equal(await directoryNav.getAttribute('aria-current'), 'page');
    assert.equal(await shell.locator('#tab-bar').isVisible(), false);
    assert.equal(await shell.locator('#profile-cards .profile-card').count(), ids.length);
    assert.ok((await shell.locator('.card-platform').allTextContents()).includes('自定义网址'));
    assert.deepEqual(await railButtons(), homeRail);
    check(`navigation-${scale}: the first visit shows all environments and leaves the main navigation in place`, () => assert.ok(true));
    await shell.evaluate(id => browserAPI.openProfile(id), ids[30]);
    let account; await until(() => { account = app.windows().find(page => page.url() === origin); return account; }, 'account');
    await account.waitForFunction(() => window.ready);
    await account.evaluate(() => { localStorage.setItem('navigation-data', 'retained'); document.cookie = 'navigation=retained;Path=/'; });
    await waitRail(64);
    await until(() => identity().then(v => v[0].bounds.x === 304 && v[0].visible), 'initial compact native viewport');
    await assertStatusColors('#profile-list .profile-meta');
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
    const token = await account.evaluate(() => {
      window.scrollTo(0, 520);
      return window.navigationToken = crypto.randomUUID();
    });
    await account.waitForFunction(() => scrollY === 520);
    assert.equal(await fixtureTab.locator('.tab-color-dot').count(), 0);
    check(`navigation-${scale}: the tab icon follows two current platform pages and a custom page`, () => assert.ok(true));
    const initial = await layout();
    check(`navigation-${scale}: fixed rail and secondary width leave a flexible workspace`, () => { assert.equal(initial.rail.width, 64); assert.equal(initial.sidebar.width, 240); assert.ok(initial.main.width >= 360); });
    await shell.waitForFunction(() => { const logo = document.querySelector('.rail-logo'); return logo.complete && logo.naturalWidth > 0; });
    const branding = await shell.evaluate(() => {
      const logo = document.querySelector('.rail-logo'), rect = logo.getBoundingClientRect();
      const rail = document.querySelector('.global-navigation').getBoundingClientRect();
      const title = document.getElementById('secondary-title'), heading = title.getBoundingClientRect();
      const directory = document.getElementById('directory-navigation').getBoundingClientRect();
      return { natural: [logo.naturalWidth, logo.naturalHeight], rect: { width: rect.width, height: rect.height },
        centered: Math.abs((rect.left + rect.right) / 2 - (rail.left + rail.right) / 2) <= 1,
        oldLogoCount: document.querySelectorAll('#environment-sidebar-content .brand, .brand-logo').length,
        title: title.textContent, titleFits: title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight,
        titleGap: directory.top - heading.bottom,
        oldControls: document.querySelectorAll('#rail-toggle, #sidebar-overlay-close, #sidebar-overlay-backdrop, #secondary-sidebar #data-path-button').length };
    });
    await shell.screenshot({ path: path.join(output, `navigation-${scale}-expanded.png`) });
    check(`navigation-${scale}: original vertical logo is proportional and centered; redundant logo and collapse controls are absent`, () => {
      assert.deepEqual(branding.natural, [998, 1313]); assert.ok(branding.centered);
      assert.ok(Math.abs(branding.rect.width / branding.rect.height - 998 / 1313) < .01);
      assert.equal(branding.oldLogoCount, 0); assert.equal(branding.oldControls, 0);
      assert.equal(branding.title, '账号环境管理'); assert.equal(branding.titleFits, true); assert.ok(branding.titleGap < 30);
    });
    assert.deepEqual(await shell.locator('.global-navigation button').evaluateAll(buttons => buttons.map(button => button.id)),
      ['home-navigation', 'environment-navigation', 'publishing-navigation', 'settings-navigation']);
    const beforeHome = (await identity())[0];
    await fixtureTab.evaluate(node => { window.__originalTab = node; });
    const beforeHomeScroll = await shell.locator('#profile-list').evaluate(node => node.scrollTop);
    await shell.locator('#home-navigation').click();
    await shell.locator('#home-view').waitFor({ state: 'visible' });
    assert.equal(await shell.locator('#overview-view').isVisible(), false);
    for (const selector of ['#secondary-sidebar', '#tab-bar']) {
      assert.equal(await shell.locator(selector).isVisible(), false);
    }
    await waitRail(64);
    assert.deepEqual(await railButtons(), homeRail);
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
    assert.deepEqual((await layout()).viewport, initial.viewport);
    await shell.keyboard.press('Control+t');
    assert.equal(await shell.locator('#profile-dialog').isVisible(), false);
    assert.equal(await shell.locator('#home-enter').innerText(), '立即使用');
    assert.deepEqual(await shell.locator('#home-available-platforms li').allTextContents(), ['抖音', '快手', '百家号']);
    const previews = shell.locator('#home-environments li');
    assert.equal(await previews.count(), 3);
    assert.equal(await previews.first().locator('.home-environment-name').textContent(), '导航账号31');
    assert.equal(await previews.first().locator('.home-environment-status').textContent(), '已打开');
    assert.equal(await previews.locator('button').count(), 0);
    await assertStatusColors('#home-environments .home-environment-status');
    await assertHeroContainsContent();
    const imageSize = await shell.locator('#home-hero-art img').evaluate(async image => {
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    assert.deepEqual(imageSize, [2172, 724]);
    const motion = () => shell.locator('#home-hero-art').evaluate(node => node.getAnimations({ subtree: true })
      .map(animation => ({ state: animation.playState, loops: animation.effect.getTiming().iterations === Infinity })));
    const hasMotion = status => motion().then(items => items.length > 0 && items.every(item => item.state === status && item.loops));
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
    assert.equal(await shell.locator('#home-view').evaluate(node => getComputedStyle(node).animationName), 'none');
    assert.equal(await shell.locator('#home-open-count').textContent(), '1');
    await shell.emulateMedia({ reducedMotion: null });
    check(`navigation-${scale}: only the illustration loops and its motion can be paused or disabled`, () => assert.ok(true));
    await shell.screenshot({ path: path.join(output, `navigation-${scale}-home.png`) });
    await shell.locator('#home-enter').click();
    await shell.locator('#browser-view').waitFor({ state: 'visible' });
    await waitRail(64);
    assert.equal(await shell.locator('#profile-list').evaluate(node => node.scrollTop), beforeHomeScroll);
    assert.equal((await state()).activeId, ids[30]);
    await until(() => identity().then(v => v[0].visible), 'original native page after Home');
    await environment().click();
    assert.equal(await shell.locator('#browser-view').isVisible(), true);
    assert.equal(await directoryNav.getAttribute('aria-current'), 'false');
    assert.equal(await sameRows(), true);
    check(`navigation-${scale}: Home summarizes local accounts and the Environment entry resumes the current browser`, () => assert.ok(true));

    const settings = shell.locator('#settings-navigation');
    await settings.click();
    await shell.locator('#settings-view').waitFor({ state: 'visible' });
    await waitRail(64);
    assert.deepEqual(await railButtons(), homeRail);
    assert.equal(await settings.getAttribute('aria-current'), 'page');
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), false);
    assert.equal(await shell.locator('#tab-bar').isVisible(), false);
    assert.equal((await identity())[0].visible, false);
    const pathButton = shell.locator('#data-path-button');
    await pathButton.click();
    assert.equal(await pathButton.getAttribute('aria-expanded'), 'true');
    assert.ok((await shell.locator('#data-path-detail').textContent()).includes(directory));
    const disclosure = shell.locator('#data-path-disclosure');
    await disclosure.evaluate(node => Promise.allSettled(node.getAnimations().map(animation => animation.finished)));
    assert.ok((await disclosure.boundingBox()).height > 20);
    await shell.screenshot({ path: path.join(output, `navigation-${scale}-settings.png`) });
    await shell.keyboard.press('Control+t');
    assert.equal(await shell.locator('#profile-dialog').isVisible(), false);
    await environment().click();
    await shell.locator('#browser-view').waitFor({ state: 'visible' });
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), true);
    assert.equal(await shell.locator('#data-path-button').isVisible(), false);
    assert.equal(await shell.locator('#settings-view').evaluate(node => getComputedStyle(node).opacity), '0');
    await disclosure.waitFor({ state: 'hidden' });
    assert.equal((await state()).activeId, ids[30]);
    await until(() => identity().then(v => v[0].visible), 'native account after leaving Settings');
    assert.equal((await identity())[0].wc, baseNative[0].wc);
    assert.deepEqual(await account.evaluate(() => ({ token: window.navigationToken, stored: localStorage.getItem('navigation-data'), cookie: document.cookie, y: scrollY })),
      { token, stored: 'retained', cookie: 'navigation=retained', y: 520 });
    assert.deepEqual(await railButtons(), homeRail);
    check(`navigation-${scale}: Settings returns to the same native account, page position and storage`, () => assert.ok(true));

    await shell.evaluate(() => {
      for (const id of ['home-navigation', 'publishing-navigation', 'settings-navigation', 'home-navigation', 'environment-navigation']) {
        document.getElementById(id).click();
      }
    });
    await until(async () => (await state()).activeId === ids[30], 'latest rapid navigation request restores the account');
    await shell.locator('#browser-view').waitFor({ state: 'visible' });
    assert.equal(await fixtureTab.evaluate(node => node === window.__originalTab), true);
    assert.deepEqual((await layout()).viewport, initial.viewport);
    assert.deepEqual(await railButtons(), homeRail);
    check(`navigation-${scale}: rapid module changes reuse tab nodes and keep the browser viewport fixed`, () => assert.ok(true));

    await directoryNav.click();
    await shell.locator('#overview-view').waitFor({ state: 'visible' });
    assert.equal(await directoryNav.getAttribute('aria-current'), 'page');
    await assertStatusColors('#profile-cards .card-status');
    assert.equal((await state()).activeId, null);
    assert.equal(await shell.locator('#tab-bar button').count(), 2);
    await settings.click();
    await shell.locator('#settings-view').waitFor({ state: 'visible' });
    await environment().click();
    await shell.locator('#overview-view').waitFor({ state: 'visible' });
    await fixtureTab.click();
    await shell.locator('#browser-view').waitFor({ state: 'visible' });
    await settings.click();
    await shell.locator('#settings-view').waitFor({ state: 'visible' });
    await shell.evaluate(id => browserAPI.closeProfile(id), ids[30]);
    await environment().click();
    await shell.locator('#overview-view').waitFor({ state: 'visible' });
    assert.equal(await shell.locator('#tab-bar').isVisible(), false);
    assert.equal((await state()).openTabs.length, 0);
    check(`navigation-${scale}: All Environments stays selected and a closed browser is never reopened`, () => assert.ok(true));

    await shell.locator('#profile-search').fill('导航账号');
    await shell.locator('#profile-list').evaluate(n => n.scrollTop = 1600);
    const savedScroll = await shell.locator('#profile-list').evaluate(n => n.scrollTop);
    const preferencesPath = path.join(directory, 'ui-preferences.json');
    const readPreferences = () => JSON.parse(fs.readFileSync(preferencesPath, 'utf8'));
    await until(() => readPreferences().environmentSearch === '导航账号' && Math.abs(readPreferences().environmentScroll - savedScroll) <= 1, 'search and scroll saved');
    const saved = readPreferences();
    const savedWindowState = await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows()[0], { width, height } = main.getBounds(), normal = main.getNormalBounds();
      return { visible: { width, height }, normal: { width: normal.width, height: normal.height }, maximized: main.isMaximized() };
    });
    assert.deepEqual(saved.windowSize, savedWindowState.normal);
    assert.equal(saved.windowMaximized, savedWindowState.maximized);
    const savedWindow = savedWindowState.visible;
    await app.close(); app = null;
    fs.writeFileSync(path.join(directory, 'ui-preferences.json'), JSON.stringify({ ...saved, sidebarCollapsed: true, activeModule: 'data', menuScroll: { data: 30 } }));
    shell = await launch();
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()), savedWindowState.maximized);
    const restoredWindow = await app.evaluate(({ BrowserWindow }) => { const { width, height } = BrowserWindow.getAllWindows()[0].getBounds(); return { width, height }; });
    assert.ok(Math.abs(restoredWindow.width - savedWindow.width) <= 2 && Math.abs(restoredWindow.height - savedWindow.height) <= 2, 'Window size is restored within native device-pixel rounding');
    assert.equal(await shell.locator('#secondary-title').textContent(), '账号环境管理');
    if (await shell.locator('#home-view').isVisible()) await environment().click();
    await shell.locator('#secondary-sidebar').waitFor({ state: 'visible' });
    await waitRail(64);
    assert.equal(await shell.locator('#profile-search').inputValue(), '导航账号');
    await until(() => shell.locator('#profile-list').evaluate(n => n.scrollTop > 1000), 'restored list position');
    assert.deepEqual((await state()).profiles.map(p => p.id), ids);
    const restoredPreferences = (await state()).uiPreferences;
    assert.equal(Object.hasOwn(restoredPreferences, 'activeModule'), false);
    assert.equal(Object.hasOwn(restoredPreferences, 'sidebarCollapsed'), false);
    check(`navigation-${scale}: upgrading restores the account list and ignores retired layout preferences`, () => assert.ok(true));
    await shell.locator('#profile-list').evaluate(n => n.scrollTop = 1450);
    const lastScroll = await shell.locator('#profile-list').evaluate(n => n.scrollTop);
    await app.close(); app = null;
    assert.ok(Math.abs(readPreferences().environmentScroll - lastScroll) <= 1);
    shell = await launch();
    if (await shell.locator('#home-view').isVisible()) await environment().click();
    await until(() => shell.locator('#profile-list').evaluate(n => n.scrollTop > 1000), 'last immediate scroll checkpoint');
    check(`navigation-${scale}: immediate exit after a final scroll checkpoints the current UI`, () => assert.ok(true));
    await app.evaluate(({ BrowserWindow }) => { const main = BrowserWindow.getAllWindows()[0]; main.unmaximize(); main.setMinimumSize(0, 0); main.setContentSize(600, 480); });
    await until(() => shell.evaluate(() => innerWidth === 600), 'narrow window resize');
    await waitRail(64);
    assert.equal(await shell.locator('#secondary-sidebar').isVisible(), true);
    const narrowLayout = await layout();
    assert.ok(Math.abs(narrowLayout.sidebar.width - 198) < 1);
    assert.ok(Math.abs(narrowLayout.main.width - 338) < 1);
    check(`navigation-${scale}: a narrow window keeps the reduced-width directory and compact main navigation`, () => assert.ok(true));
    await shell.locator('#home-navigation').click();
    await shell.locator('#home-view').waitFor({ state: 'visible' });
    await assertHeroContainsContent();
    check(`navigation-${scale}: all hero copy and actions stay inside the banner at 600 pixels`, () => assert.ok(true));
    return { scale, actualDpr: await shell.evaluate(() => devicePixelRatio), workArea: area, checks: checks - before, fixtureProfiles: 50 };
  } finally { if (app) await app.close(); fs.rmSync(directory, { recursive: true, force: true }); }
}
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const server = http.createServer((_q, r) => r.end('<!doctype html><title>Local navigation account</title><script>window.ready=true</script><p style="min-height: 1800px">Live account retained</p>'));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { for (const scale of [1, 1.25, 1.5]) console.log(JSON.stringify({ navigationSummary: await run(scale, `http://127.0.0.1:${server.address().port}/`) })); console.log(`${checks} navigation checks passed across three real device scales.`); }
  finally { server.closeAllConnections(); await new Promise(r => server.close(r)); }
})().catch(error => { console.error(JSON.stringify({ uiFailure: { message: error.message, stack: error.stack } })); process.exitCode = 1; });
