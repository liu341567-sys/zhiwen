'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { UIPreferences } = require('../src/ui-preferences');
const { ProfileStore } = require('../src/profile-store');
function fixture(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qiye-preferences-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }

test('old accounts gain default UI preferences without changing the account manifest', t => {
  const dir = fixture(t), store = new ProfileStore(dir); store.create({ name: 'Original' });
  const original = fs.readFileSync(store.file);
  const prefs = new UIPreferences(dir);
  assert.equal(prefs.get().sidebarCollapsed, false);
  prefs.update({ sidebarCollapsed: true, environmentScroll: 2000, environmentSearch: '账号' });
  assert.deepEqual(fs.readFileSync(store.file), original);
});

test('collapse, search, scroll and native window size survive restart', t => {
  const dir = fixture(t), prefs = new UIPreferences(dir);
  const expected = prefs.update({ sidebarCollapsed: true, environmentSearch: '抖音', environmentScroll: 1780.5,
    overviewScroll: 42, windowMaximized: true, windowSize: { width: 1000, height: 680 } });
  assert.deepEqual(new UIPreferences(dir).get(), expected);
  expected.windowSize.height = 600; assert.equal(prefs.get().windowSize.height, 680);
});

test('layout from a retired page still restores environment preferences', t => {
  const dir = fixture(t);
  const environmentLayout = { sidebarCollapsed: true, environmentSearch: '已有环境', environmentScroll: 1200,
    windowSize: { width: 1200, height: 800 }, windowMaximized: true };
  fs.writeFileSync(path.join(dir, 'ui-preferences.json'), JSON.stringify({ version: 1, ...environmentLayout,
    activeModule: 'publish', panelScroll: { environment: 34, publish: 120 }, menuScroll: { publish: 5 }, railScroll: 1 }));
  const prefs = new UIPreferences(dir);
  const expected = { version: 1, ...environmentLayout, overviewScroll: 34 };
  assert.deepEqual(prefs.get(), expected);
  prefs.update({ sidebarCollapsed: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(prefs.file, 'utf8')), { ...expected, sidebarCollapsed: false });
});

test('invalid and unsupported updates cannot partially change saved UI preferences', t => {
  const prefs = new UIPreferences(fixture(t)); prefs.update({ sidebarCollapsed: true });
  const previous = fs.readFileSync(prefs.file), state = prefs.get();
  for (const update of [{ activeModule: 'data' }, { sidebarCollapsed: 'true' }, { windowMaximized: 'yes' }, { environmentScroll: -1 },
    { overviewScroll: [] }, { overviewScroll: Infinity }, { windowSize: { width: Infinity, height: 600 } },
    { environmentSearch: 'x'.repeat(561) }, { version: 2 }, { profiles: [] }]) {
    assert.throws(() => prefs.update(update)); assert.deepEqual(prefs.get(), state); assert.deepEqual(fs.readFileSync(prefs.file), previous);
  }
});

test('optional malformed UI preferences recover a safe layout without touching their source', t => {
  const dir = fixture(t), file = path.join(dir, 'ui-preferences.json');
  for (const contents of ['bad json', '{"version":2}', '{"version":1,"sidebarCollapsed":"yes"}']) {
    fs.writeFileSync(file, contents); assert.equal(new UIPreferences(dir).get().sidebarCollapsed, false);
    assert.equal(fs.readFileSync(file, 'utf8'), contents);
  }
});
