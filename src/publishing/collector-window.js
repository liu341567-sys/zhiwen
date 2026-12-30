'use strict';

const { BrowserWindow } = require('electron');
const { editors,accountPlatform } = require('./plan');
const { platforms } = require('./preflight');
const { recorderCode } = require('./page-scripts');

// Foreground diagnostics share the selected environment session, never its
// current tab. These windows have no application preload or management bridge.
const collectors = new Map();
const sources = new Set();

function protectCollector(session) {
  // Never allow the article publish endpoint from the diagnostic window.
  // Keep all other webContents, including the actual worker, unaffected.
  session.webRequest.onBeforeRequest({ urls:[
    editors.baijiahao.origin + '/pcui/article/publish*',
    editors.toutiao.origin + '/mp/*publish*'
  ] }, (details, done) => {
    done({ cancel:sources.has(details.webContentsId ?? details.webContents?.id) });
  });
}
function hasCollector(id) { return collectors.has(id); }
function closeCollectors() {
  for (const win of collectors.values()) if (!win.isDestroyed()) win.destroy();
}
function openCollector(parent, session, profile) {
  const platform = accountPlatform(profile);
  const {origin,url:entry} = editors[platform];
  const {name} = platforms[platform];
  const existing = collectors.get(profile.id);
  if (existing) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return;
  }
  const win = new BrowserWindow({
    parent, title:'栖页 · '+name+'页面采集器', width:1400,height:920, minWidth:680,minHeight:480,
    backgroundColor:'#f5f6f8', autoHideMenuBar:true,
    webPreferences:{ session, nodeIntegration:false, sandbox:true, contextIsolation:true,
      webSecurity:true, webviewTag:false, navigateOnDragDrop:false, disableDialogs:true }
  });
  const wc = win.webContents;
  const wcId = wc.id;
  protectCollector(session);
  collectors.set(profile.id,win);
  sources.add(wcId);
  win.once('closed', () => {
    collectors.delete(profile.id);
    sources.delete(wcId);
    session.webRequest.onBeforeRequest(null);
  });
  win.on('page-title-updated',event => event.preventDefault());
  wc.setWindowOpenHandler(() => ({ action:'deny' }));
  const allowed = raw => {
    try {
      const url = new URL(raw);
      return url.origin === origin && (platform === 'toutiao' ?
        /^\/profile_v4\/graphic\/publish\/?$/.test(url.pathname) :
        url.pathname === '/builder/rc/edit' && url.searchParams.get('type') === 'news');
    } catch { return false; }
  };
  const guard = (event, url) => { if (!allowed(url)) event.preventDefault(); };
  wc.on('will-navigate',guard);
  wc.on('will-redirect',(event,url,_inPlace,main) => { if (main) guard(event,url); });
  const error = () => {
    if (win.isDestroyed()) return;
    const message = '无法打开采集页面。请关闭此窗口，在栖页环境中登录'+name+'并完成验证，再重新采集。';
    wc.loadURL('data:text/plain;charset=utf-8,' + encodeURIComponent(message)).catch(() => {});
  };
  wc.on('dom-ready', () => {
    if (!allowed(wc.getURL())) return;
    wc.executeJavaScriptInIsolatedWorld(1037,[{code:recorderCode(true,platform)}]).catch(error);
  });
  wc.loadURL(entry).then(() => {
    if (!wc.isDestroyed() && !allowed(wc.getURL()) && !wc.getURL().startsWith('data:')) error();
  },error);
}
module.exports = { openCollector, closeCollectors, hasCollector };
