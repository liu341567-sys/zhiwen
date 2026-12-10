'use strict';

const { app, BrowserWindow, WebContentsView, session, ipcMain, dialog, safeStorage, screen, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { UIPreferences } = require('./ui-preferences');
const { ProfileStore, normalizeUrl, partitionFor } = require('./profile-store');
const { CookieVault } = require('./cookie-vault');
const { userAgentForMode } = require('./browser-identity');
const { LoginDiagnostics, PAGE_OBSERVATION_SCRIPT } = require('./login-diagnostics');
const platformPresets = require('./platform-presets.json');
const { platformForPage } = require('./platform-for-page');
const { PopupPages, needsPopup } = require('./internal-tabs');
const { ArticleQueue } = require('./article-queue');
const { EDITOR_URL, isBaijiahaoProfile, prefillBaijiahao, matchBaijiahaoTopics } = require('./baijiahao');

app.setName('栖页');
if (process.platform === 'win32') app.setAppUserModelId('com.qiye.browser');
const iconDirectory = app.isPackaged ? path.join(process.resourcesPath, 'brand-icons') : path.join(__dirname, 'assets');
const applicationIcon = path.join(iconDirectory, process.platform === 'win32' ? 'qiye.ico' : 'qiye.png');
// Match the renderer's window surface before its stylesheet has loaded.
const windowChrome = { color: '#f5f6f8', symbolColor: '#414957', height: 32 };
// Use one browser identity for documents and Service Workers before creating
// any network context. Keep the real OS/Chromium version and native metadata.
const applicationProduct = `${app.getName().replace(/ /g, '')}/${app.getVersion()}`;
const applicationUserAgent = app.userAgentFallback.replace(applicationProduct, `Qiye/${app.getVersion()}`);
app.userAgentFallback = userAgentForMode(applicationUserAgent, 'web');
if (process.env.QIYE_DATA_DIR) app.setPath('userData', path.resolve(process.env.QIYE_DATA_DIR));

const views = new Map();
const sessions = new Map();
let popupPages;
const restores = new Map();
const blockedVaults = new Set();
const documentStates = new Map();
const pendingDocumentRestores = new Map();
let store;
let articleQueue;
let vault;
let mainWindow;
let landingPage = 'home';
let suspendedEnvironmentId = null;
let bounds;
let stateRevision = 0;
let overlayVisible = false;
let quitting = false;
let canQuit = false;
let mutationQueue = Promise.resolve();
let toastView;
let toastReady = false;
let toastMessage = null;
let toastSequence = 0;
let toastHeight = 58;
let toastBounds = { x: 264, y: 116, width: 900 };
let toastFadeTimer;
let toastHideTimer;
let uiPreferences;
let windowSizeTimer;
const diagnostics = new LoginDiagnostics();
let diagnosticGeneration = 0;
let samplingDiagnostics = false;

function stopDiagnostics(reason) {
  diagnosticGeneration += 1;
  diagnostics.stop(reason);
}

async function sampleDiagnosticsPage() {
  const id = diagnostics.targetId;
  const wc = views.get(id)?.view.webContents;
  if (samplingDiagnostics || !diagnostics.getReport()?.running || !wc || wc.isDestroyed()) return;
  let host;
  const sampleUrl = wc.getURL();
  try {
    const url = new URL(sampleUrl);
    host = url.protocol === 'https:' && (url.hostname === 'zhihu.com' || url.hostname.endsWith('.zhihu.com'));
  } catch { return; }
  if (!host) return;
  samplingDiagnostics = true;
  const generation = diagnosticGeneration;
  let deadline;
  try {
    const observed = await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(1001, [{ code: `(() => {
        const observed = ${PAGE_OBSERVATION_SCRIPT};
        if (!observed) return null;
        observed.configuredUaMatchesPage = navigator.userAgent === ${JSON.stringify(wc.getUserAgent())};
        return observed;
      })()` }]),
      new Promise((_resolve, reject) => { deadline = setTimeout(() => reject(new Error('Diagnostic sample timed out')), 750); })
    ]);
    if (generation !== diagnosticGeneration || diagnostics.targetId !== id ||
        wc.isDestroyed() || wc.getURL() !== sampleUrl || !observed || typeof observed !== 'object') return;
    const major = Number(process.versions.chrome.split('.')[0]);
    diagnostics.observePage(id, {
      zhihu10001Shown: observed.zhihu10001Shown === true,
      configuredUaMatchesPage: observed.configuredUaMatchesPage === true,
      clientHintsMatchChromium: observed.clientHintChromiumMajor === major
    });
  } catch { /* Navigation or a stalled document must not block diagnostics. */ }
  finally { clearTimeout(deadline); samplingDiagnostics = false; }
}

function snapshot() {
  const state = store.getState();
  return {
    revision: ++stateRevision,
    profiles: state.profiles,
    articleProfiles: state.profiles.filter(isBaijiahaoProfile).map(({ id, name }) => ({ id, name })),
    uiPreferences: uiPreferences.get(),
    platformPresets,
    activeId: state.activeId,
    landingPage,
    openTabs: state.openIds.map(id => {
      const popup = popupPages?.activePopup(id);
      const entry = popup || views.get(id);
      const wc = entry?.view.webContents;
      const usable = wc && !wc.isDestroyed();
      const fallbackUrl = popup ? 'about:blank' : store.get(id).lastUrl;
      const url = (usable && wc.getURL()) || fallbackUrl;
      return {
        id, pageId: popup?.id || id, popupActive: Boolean(popup),
        article: popup?.article || null,
        popupAvailable: Boolean(popup || popupPages?.forEnvironment(id).length),
        title: usable ? wc.getTitle() : '',
        url,
        pagePlatformId: platformForPage(url)?.id ?? null,
        loading: usable ? wc.isLoading() : false,
        canGoBack: usable ? wc.navigationHistory.canGoBack() : false,
        canGoForward: usable ? wc.navigationHistory.canGoForward() : false,
        error: entry?.error ?? null
      };
    }),
    dataPath: app.getPath('userData'),
    persistenceWarning: vault.available ? '' : '本机安全存储不可用：会话型 Cookie 和临时网页存储无法跨程序退出恢复。关闭标签页再打开仍保留；持久 Cookie 和网站存储也会保留。Windows 版使用系统加密保存会话。'
  };
}

function emitState() {
  if (quitting || !mainWindow || mainWindow.isDestroyed() || !store) return;
  mainWindow.webContents.send('browser:state-changed', snapshot());
}

function updateViews() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [width, height] = mainWindow.getContentSize();
  const viewport = bounds || { x: 0, y: 0, width, height };
  const safeBounds = {
    x: Math.min(viewport.x, width),
    y: Math.min(viewport.y, height),
    width: Math.max(0, Math.min(viewport.width, width - viewport.x)),
    height: Math.max(0, Math.min(viewport.height, height - viewport.y))
  };
  const activeId = landingPage === 'environment' ? store.getState().activeId : null;
  const pages = [...views, ...[...(popupPages?.entries.values() || [])].map(entry => [entry.environmentId, entry])];
  const selectedPage = popupPages?.active(activeId, views.get(activeId)) || views.get(activeId);
  for (const [id, entry] of pages) {
    const current = entry.view.getBounds();
    if (current.x !== safeBounds.x || current.y !== safeBounds.y || current.width !== safeBounds.width || current.height !== safeBounds.height) {
      entry.view.setBounds(safeBounds);
    }
    const visible = Boolean(bounds) && entry === selectedPage && id === activeId && !overlayVisible && !entry.error && safeBounds.width > 0 && safeBounds.height > 0;
    if (entry.view.getVisible() !== visible) entry.view.setVisible(visible);
  }
  updateToastView();
}

function updateToastView() {
  if (!toastView || !mainWindow || mainWindow.isDestroyed()) return;
  const [width, height] = mainWindow.getContentSize();
  const left = Math.min(toastBounds.x, width);
  const available = Math.max(0, width - left);
  const toastWidth = Math.min(416, Math.max(0, available - 16));
  const y = toastBounds.y + 8;
  toastView.setBounds({ x: Math.round(left + (available - toastWidth) / 2), y, width: Math.round(toastWidth), height: toastHeight });
  // A native website view sits above DOM overlays. This separate local,
  // sandboxed UI view floats above it without resizing or hiding the account.
  if (mainWindow.contentView.children.at(-1) !== toastView) mainWindow.contentView.addChildView(toastView);
  toastView.setVisible(Boolean(toastReady && toastMessage && toastWidth >= 120 && y + toastHeight <= height));
}

function sendToast() {
  if (toastReady && toastMessage && !toastView.webContents.isDestroyed()) toastView.webContents.send('browser:toast-changed', toastMessage);
  updateToastView();
}

function createToastView() {
  toastView = new WebContentsView({ webPreferences: {
    preload: path.join(__dirname, 'toast-preload.js'), nodeIntegration: false,
    contextIsolation: true, sandbox: true, webSecurity: true, navigateOnDragDrop: false
  } });
  toastView.setBackgroundColor('#00000000');
  toastView.setVisible(false);
  mainWindow.contentView.addChildView(toastView);
  toastView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  toastView.webContents.on('will-navigate', event => event.preventDefault());
  toastView.webContents.loadFile(path.join(__dirname, 'renderer', 'toast.html')).then(() => {
    toastReady = true;
    sendToast();
  }).catch(() => { toastReady = false; });
  mainWindow.once('closed', () => {
    clearTimeout(toastFadeTimer);
    clearTimeout(toastHideTimer);
    if (!toastView.webContents.isDestroyed()) toastView.webContents.close();
    toastView = null;
    toastReady = false;
    toastMessage = null;
  });
}

function allowedNavigation(url) {
  try { return ['http:', 'https:'].includes(new URL(url).protocol); }
  catch { return false; }
}

function configurePage(wc, id) {
  // Remote pages receive only the private storage preload, with no Node.js,
  // shell API, or local-file access.
  wc.profileId = id;
  wc.on('will-navigate', (event, url) => { if (!allowedNavigation(url)) event.preventDefault(); });
  wc.on('will-redirect', (event, url) => { if (!allowedNavigation(url)) event.preventDefault(); });
  wc.on('will-frame-navigate', event => {
    // about:blank/srcdoc are normal iframe documents; no local-file navigation.
    const allowedFrameDocument = !event.isMainFrame && /^(about:blank|about:srcdoc|blob:|data:)/.test(event.url);
    if (!allowedNavigation(event.url) && !allowedFrameDocument) event.preventDefault();
  });
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta)) return;
    if (['t', 'l', 'w'].includes(input.key.toLowerCase())) {
      event.preventDefault(); mainWindow.webContents.focus();
      mainWindow.webContents.send('browser:shortcut', input.key.toLowerCase());
    }
  });
  wc.setWindowOpenHandler(details => {
    if (quitting || !popupPages || (!allowedNavigation(details.url) && details.url !== 'about:blank') || blockedVaults.has(id)) return { action: 'deny' };
    if (!needsPopup(details, wc)) {
      const { url, referrer } = details;
      // A regular link reuses the originating page, even if the user switches
      // environments before the next turn of the event loop.
      setImmediate(() => {
        if (quitting || wc.isDestroyed()) return;
        wc.loadURL(url, { httpReferrer: referrer }).catch(() => {});
      });
      return { action: 'deny' };
    }
    return { action: 'allow', outlivesOpener: true,
      overrideBrowserWindowOptions: { webPreferences: {
        session: getSession(id), preload: path.join(__dirname, 'remote-preload.js'),
        nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
        contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, navigateOnDragDrop: false
      } },
      createWindow: options => popupPages.open(id, wc, details, options)
    };
  });
}

function getSession(id) {
  if (sessions.has(id)) return sessions.get(id);
  const ownSession = session.fromPartition(partitionFor(id), { cache: true });
  sessions.set(id, ownSession);
  const diagnosticFilter = { urls: ['https://zhihu.com/*', 'https://*.zhihu.com/*'] };
  ownSession.webRequest.onCompleted(diagnosticFilter, details => diagnostics.recordCompleted(id, details));
  ownSession.webRequest.onErrorOccurred(diagnosticFilter, details => diagnostics.recordError(id, details));
  documentStates.set(id, {});
  const restoration = vault.restore(id, ownSession).then(documents => {
    documentStates.set(id, documents);
  }).catch(error => {
    blockedVaults.add(id);
    return error;
  });
  restores.set(id, restoration);
  // Chromium default certificates, sandbox and web security remain enabled.
  const allowedPermissions = new Set(['fullscreen', 'clipboard-sanitized-write']);
  const grantedPermissions = new Set();
  ownSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    let origin;
    try { origin = new URL(requestingOrigin).origin; } catch { return false; }
    return allowedPermissions.has(permission) || grantedPermissions.has(`${origin}:${permission}`);
  });
  ownSession.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    if (allowedPermissions.has(permission)) return callback(true);
    if (!['media', 'notifications', 'clipboard-read'].includes(permission) || !wc || wc.isDestroyed()) return callback(false);
    let origin;
    try { origin = new URL(details.requestingUrl || wc.getURL()).origin; }
    catch { return callback(false); }
    const labels = { media: '摄像头或麦克风', notifications: '桌面通知', 'clipboard-read': '读取剪贴板' };
    try {
      const result = await dialog.showMessageBox(BrowserWindow.fromWebContents(wc) || mainWindow, {
        type: 'question',
        title: '网站权限',
        message: `${store.get(id).name} 请求使用${labels[permission]}`,
        detail: `网站：${origin}\n授权仅用于此环境，请仅允许你信任的网站。`,
        buttons: ['拒绝', '允许'],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      });
      const granted = result.response === 1 && !wc.isDestroyed();
      if (granted) grantedPermissions.add(`${origin}:${permission}`);
      callback(granted);
    } catch { callback(false); }
  });
  ownSession.on('will-download', async (_event, item, wc) => {
    item.pause();
    try {
      const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(wc) || mainWindow, {
        title: `${store.get(id).name} · 保存下载`,
        defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename()))
      });
      if (result.canceled || !result.filePath) return item.cancel();
      item.setSavePath(result.filePath);
      item.resume();
    } catch { item.cancel(); }
  });
  return ownSession;
}

async function flushSession(id) {
  const ownSession = sessions.get(id);
  if (!ownSession) return;
  await restores.get(id);
  ownSession.flushStorageData();
  await ownSession.cookies.flushStore();
  if (!blockedVaults.has(id)) vault.save(id, await ownSession.cookies.get({}), documentStates.get(id) ?? {});
}

async function captureDocumentState(id) {
  const mainContents = views.get(id)?.view.webContents;
  // Login popups have their own native sessionStorage namespace; they must not
  // replace the saved main tab's state, even when they use the same origin.
  if (mainContents && !mainContents.isDestroyed()) {
    const wc = mainContents;
    for (const frame of wc.mainFrame.framesInSubtree) {
      if (!allowedNavigation(frame.url)) continue;
      const origin = new URL(frame.url).origin;
      let deadline;
      try {
        const entries = await Promise.race([
          frame.executeJavaScript('Object.entries(window.sessionStorage)'),
          new Promise((_resolve, reject) => { deadline = setTimeout(() => reject(new Error('Document checkpoint timed out')), 1500); })
        ]);
        if (!Array.isArray(entries) || !entries.every(entry => Array.isArray(entry) && entry.length === 2 && entry.every(item => typeof item === 'string'))) continue;
        const documents = documentStates.get(id) ?? {};
        if (entries.length) documents[origin] = entries;
        else delete documents[origin];
        documentStates.set(id, documents);
      } catch { /* Keep its last checkpoint if the frame disappeared or stalled. */ }
      finally { clearTimeout(deadline); }
    }
  }
}

async function createView(id) {
  if (views.has(id)) return views.get(id);
  const profile = store.get(id);
  const view = new WebContentsView({
    webPreferences: {
      session: getSession(id),
      preload: path.join(__dirname, 'remote-preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      navigateOnDragDrop: false
    }
  });
  const entry = { view, error: null };
  views.set(id, entry);
  view.setBackgroundColor('#ffffff');
  mainWindow.contentView.addChildView(view);
  view.setVisible(false);
  const wc = view.webContents;
  configurePage(wc, id);
  const notify = () => { updateViews(); emitState(); };
  wc.on('did-start-loading', () => { entry.error = null; notify(); });
  wc.on('did-stop-loading', notify);
  wc.on('page-title-updated', notify);
  wc.on('did-navigate', (_event, url) => {
    if (allowedNavigation(url)) store.touchUrl(id, url);
    notify();
  });
  wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame && allowedNavigation(url)) store.touchUrl(id, url);
    notify();
  });
  wc.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // A replaced navigation is not a failed page.
    entry.error = `页面加载失败：${description}（${code}）`;
    notify();
  });
  wc.on('render-process-gone', (_event, details) => {
    entry.error = `页面进程已停止（${details.reason}），请重新加载。`;
    notify();
  });
  const restoration = await restores.get(id);
  if (restoration instanceof Error) {
    entry.error = restoration.message;
    notify();
    return entry;
  }
  // Restore each origin only once for this newly opened main tab. Subsequent
  // documents use Chromium's live storage, including any website removals.
  pendingDocumentRestores.set(id, { ...(documentStates.get(id) ?? {}) });
  wc.loadURL(profile.lastUrl).catch(error => {
    if (!views.has(id) || wc.isDestroyed() || error.code === 'ERR_ABORTED') return;
    entry.error = `页面加载失败：${error.message}`;
    notify();
  });
  return entry;
}

async function closeView(id) {
  if (diagnostics.targetId === id) stopDiagnostics('profile-closed');
  await captureDocumentState(id);
  popupPages?.closeEnvironment(id);
  const entry = views.get(id);
  if (entry) {
    views.delete(id);
    mainWindow.contentView.removeChildView(entry.view);
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close({ waitForBeforeUnload: false });
  }
  await flushSession(id);
  pendingDocumentRestores.delete(id);
}

function activePage() {
  const activeId = store.getState().activeId;
  const entry = popupPages?.active(activeId, views.get(activeId)) || views.get(activeId);
  if (!entry || entry.view.webContents.isDestroyed()) throw new Error('请先打开一个环境');
  if (blockedVaults.has(activeId)) throw new Error('此环境的会话数据暂时无法解密，请使用原系统用户重新启动应用');
  return entry;
}

function activeArticle(id) {
  const entry = activePage();
  if (landingPage !== 'environment' || entry.article?.id !== id) throw new Error('请先打开此任务的百家号创作页。');
  return { entry, task: articleQueue.task(id) };
}

function fillArticleEntry(entry, task, automatic = false) {
  if (entry.articleFill) return entry.articleFill;
  const wc = entry.view.webContents;
  const isCurrent = () => !quitting && !wc.isDestroyed() && entry.article?.id === task.id;
  const isActive = () => isCurrent() && landingPage === 'environment' &&
    store.getState().activeId === entry.environmentId && popupPages.activePopup(entry.environmentId) === entry && !overlayVisible;
  if (!isActive()) return 'wrong-page';
  entry.article.filling = true;
  emitState();
  entry.articleFill = (async () => {
    let result = 'wrong-page';
    for (let attempt = 0; attempt < (automatic ? 9 : 1) && isActive(); attempt += 1) {
      result = await prefillBaijiahao(wc, task);
      if (result !== 'missing' || !automatic) break;
      await new Promise(resolve => setTimeout(resolve, 220));
    }
    if (isCurrent() && result === 'filled') {
      articleQueue.markPrepared(task.id);
      const matched = task.topics.length ? await matchBaijiahaoTopics(wc, task.topics, isActive) : [];
      if (isActive()) entry.article.remainingTopics = task.topics.filter(topic => !matched.includes(topic));
    }
    if (isCurrent()) entry.article.fillStatus = result;
    return result;
  })().finally(() => {
    entry.articleFill = null;
    if (isCurrent()) {
      entry.article.filling = false;
      emitState();
    }
  });
  return entry.articleFill;
}

function autoFillArticle(entry) {
  const wc = entry.view.webContents;
  if (quitting || !entry.article || wc.isDestroyed() || wc.getURL() !== EDITOR_URL || wc.isLoadingMainFrame()) return;
  const task = articleQueue.task(entry.article.id);
  Promise.resolve(fillArticleEntry(entry, task, true)).catch(() => {
    if (quitting || entry.article?.id !== task.id) return;
    entry.article.fillStatus = 'unverified';
    emitState();
  });
}

function articleProfilesFor(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || new Set(ids).size !== ids.length) {
    throw new Error('每篇稿件需分配给 1–50 个不同的百家号环境。');
  }
  const profiles = ids.map(id => store.get(id));
  if (!profiles.every(isBaijiahaoProfile)) throw new Error('请选择百家号环境。');
  return profiles;
}

function registerIPC() {
  const managerRequest = event => {
    if (quitting || !mainWindow || event.sender !== mainWindow.webContents ||
        event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('此页面无权修改界面布局');
  };
  ipcMain.handle('browser:ui-preferences', (event, next) => {
    managerRequest(event);
    return uiPreferences.update(next);
  });
  ipcMain.handle('browser:toast', (event, next) => {
    if (quitting || !mainWindow || event.sender !== mainWindow.webContents ||
        event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('此页面无权显示提示');
    if (!next || typeof next !== 'object') throw new Error('无效的提示');
    if (next.bounds) {
      if (!['x', 'y', 'width'].every(key => Number.isFinite(next.bounds[key]) && next.bounds[key] >= 0 && next.bounds[key] < 50000)) throw new Error('无效的提示位置');
      toastBounds = Object.fromEntries(['x', 'y', 'width'].map(key => [key, Math.round(next.bounds[key])]));
    }
    if (Object.hasOwn(next, 'message')) {
      if (typeof next.message !== 'string' || !next.message.trim() || next.message.length > 1000 || !['success', 'error', 'info'].includes(next.type)) throw new Error('无效的提示内容');
      clearTimeout(toastFadeTimer);
      clearTimeout(toastHideTimer);
      toastMessage = { message: next.message, type: next.type, sequence: ++toastSequence, leaving: false };
      sendToast();
      const sequence = toastSequence;
      toastFadeTimer = setTimeout(() => {
        if (toastMessage?.sequence !== sequence) return;
        toastMessage.leaving = true;
        sendToast();
      }, 2500);
      toastHideTimer = setTimeout(() => {
        if (toastMessage?.sequence !== sequence) return;
        toastMessage = null;
        updateToastView();
      }, 2700);
    } else updateToastView();
    return true;
  });
  ipcMain.on('browser:toast-size', (event, size) => {
    if (!toastView || event.sender !== toastView.webContents || event.senderFrame !== toastView.webContents.mainFrame ||
        !toastMessage || size?.sequence !== toastMessage.sequence || !Number.isFinite(size.height) || size.height < 30 || size.height > 144) return;
    toastHeight = Math.ceil(size.height);
    updateToastView();
  });
  // A website can restore only its own origin in its own Session. These IPC
  // channels are private to the sandboxed preload, never exposed through DOM.
  const documentContext = event => {
    const ownSession = event.sender.session;
    const id = [...sessions.keys()].find(key => sessions.get(key) === ownSession);
    if (!id || event.sender !== views.get(id)?.view.webContents ||
        !store.getState().profiles.some(profile => profile.id === id) || blockedVaults.has(id) || !allowedNavigation(event.senderFrame.url)) return null;
    return { id, origin: new URL(event.senderFrame.url).origin };
  };
  ipcMain.on('browser:document-restore', event => {
    try {
      const context = documentContext(event);
      const pending = context ? pendingDocumentRestores.get(context.id) : null;
      const entries = pending?.[context?.origin] ?? [];
      if (pending) delete pending[context.origin];
      event.returnValue = entries;
    } catch { event.returnValue = []; }
  });
  ipcMain.on('browser:document-checkpoint', (event, origin, entries) => {
    try {
      const context = documentContext(event);
      if (!context || context.origin !== origin || !Array.isArray(entries) || !entries.every(entry => Array.isArray(entry) && entry.length === 2 && entry.every(item => typeof item === 'string'))) return;
      const documents = documentStates.get(context.id) ?? {};
      if (entries.length) documents[context.origin] = entries;
      else delete documents[context.origin];
      documentStates.set(context.id, documents);
    } catch { /* A closing frame cannot checkpoint after it is detached. */ }
    finally { event.returnValue = true; }
  });
  const serialized = new Set(['create', 'update', 'move', 'open', 'close', 'delete', 'overview', 'workspace', 'navigate', 'back', 'forward', 'reload',
    'toggle-popup', 'diagnostics-start', 'diagnostics-stop', 'diagnostics-save', 'article-add', 'article-add-batch',
    'article-reassign', 'article-open', 'article-remove']);
  const handle = (name, action) => ipcMain.handle(`browser:${name}`, async (event, ...args) => {
    if (quitting || !mainWindow || event.sender !== mainWindow.webContents ||
        event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('此页面无权管理环境');
    const execute = () => {
      if (quitting) throw new Error('浏览器正在关闭');
      return action(...args);
    };
    let result;
    if (serialized.has(name)) {
      const pending = mutationQueue.then(execute);
      mutationQueue = pending.catch(() => {});
      result = await pending;
    } else {
      result = await execute();
    }
    updateViews();
    // Layout changes leave the session snapshot intact.
    if (name !== 'bounds') emitState();
    return result === undefined ? snapshot() : result;
  });
  handle('state', () => snapshot());
  handle('create', async input => {
    const profile = store.create(input);
    store.open(profile.id);
    landingPage = 'environment';
    suspendedEnvironmentId = null;
    await createView(profile.id);
  });
  handle('update', (id, input) => { store.update(id, input); });
  handle('move', (id, beforeId) => { store.move(id, beforeId); });
  handle('open', async id => {
    store.open(id);
    landingPage = 'environment';
    suspendedEnvironmentId = null;
    await createView(id);
  });
  handle('toggle-popup', id => {
    if (id !== store.getState().activeId) throw new Error('请先切换到此环境');
    popupPages.toggle(id);
  });
  handle('close', async id => {
    store.get(id);
    await closeView(id);
    store.close(id);
  });
  handle('delete', async id => {
    store.get(id);
    await closeView(id);
    const ownSession = getSession(id);
    await ownSession.clearStorageData();
    await ownSession.clearCache();
    await ownSession.clearAuthCache();
    await ownSession.closeAllConnections();
    await flushSession(id);
    vault.remove(id);
    blockedVaults.delete(id);
    documentStates.delete(id);
    store.remove(id);
  });
  handle('overview', (page = 'environment') => {
    if (!['home', 'environment', 'publishing', 'settings'].includes(page)) throw new Error('无效的导航页面');
    const { activeId } = store.getState();
    if (activeId) store.activate(null);
    if (page === 'environment') suspendedEnvironmentId = null;
    else if (landingPage === 'environment') suspendedEnvironmentId = activeId;
    landingPage = page;
  });
  handle('workspace', () => {
    if (landingPage === 'environment') return;
    // Re-select an existing view, including its current history and temporary page.
    if (store.getState().openIds.includes(suspendedEnvironmentId)) store.activate(suspendedEnvironmentId);
    suspendedEnvironmentId = null;
    landingPage = 'environment';
  });
  handle('article-list', () => articleQueue.list());
  handle('article-add', input => articleQueue.add(input, articleProfilesFor(input?.profileIds)));
  handle('article-add-batch', batch => {
    const { id, entries } = batch || {};
    if (typeof id !== 'string' || !id.trim() || id.length > 64) throw new Error('无效的分配批次。');
    if (!Array.isArray(entries) || !entries.length || entries.length > 100) throw new Error('请选择 1–100 篇稿件。');
    return articleQueue.addBatch(entries.map(input => ({ input, profiles: articleProfilesFor(input?.profileIds) })), id);
  });
  handle('article-reassign', (id, profileId) => {
    const task = articleQueue.task(id);
    if (store.getState().profiles.some(profile => profile.id === task.profileId)) {
      throw new Error('原环境仍可使用，请按照已确认的分配处理。');
    }
    const [profile] = articleProfilesFor([profileId]);
    return articleQueue.reassign(id, profile);
  });
  handle('article-open', async id => {
    const task = articleQueue.task(id);
    const profile = store.get(task.profileId);
    if (!isBaijiahaoProfile(profile)) throw new Error('此任务需要百家号环境。');
    if (blockedVaults.has(profile.id)) throw new Error('此环境的会话数据暂时无法解密。');
    const root = await createView(profile.id);
    if (quitting || blockedVaults.has(profile.id)) throw new Error('暂时无法打开百家号环境。');
    store.open(profile.id);
    landingPage = 'environment';
    suspendedEnvironmentId = null;
    const existing = popupPages.forEnvironment(profile.id).find(popup => popup.article?.id === id);
    if (existing) {
      popupPages.select(existing.id);
      autoFillArticle(existing);
    }
    else {
      const wc = popupPages.open(profile.id, root.view.webContents, { url: EDITOR_URL, disposition: 'foreground-tab' }, {});
      const entry = popupPages.entries.get(wc.pageTabId);
      entry.article = { id, title: task.title, topics: task.topics, remainingTopics: task.topics, filling: false };
      wc.on('did-stop-loading', () => autoFillArticle(entry));
    }
  });
  handle('article-fill', id => {
    const { entry, task } = activeArticle(id);
    return fillArticleEntry(entry, task);
  });
  handle('article-copy', (id, field) => {
    if (!['title', 'body', 'topics'].includes(field)) throw new Error('无效的文章字段。');
    const { entry, task } = activeArticle(id);
    clipboard.writeText(field === 'topics' ? entry.article.remainingTopics.join('、') : task[field]);
    return true;
  });
  handle('article-remove', async id => {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question', buttons: ['取消', '移除'], defaultId: 0, cancelId: 0,
      message: '移除这篇本机稿件？', detail: '本机稿件和关联任务将被移除。百家号网页里的内容会保留。'
    });
    if (response === 1 && !quitting) {
      const removed = new Set(articleQueue.remove(id));
      for (const entry of popupPages.entries.values()) {
        if (removed.has(entry.article?.id)) delete entry.article;
      }
    }
    return articleQueue.list();
  });
  handle('navigate', url => {
    const target = normalizeUrl(url);
    const entry = activePage();
    entry.error = null;
    entry.view.webContents.loadURL(target).catch(() => {}); // did-fail-load reports failures.
  });
  handle('back', () => {
    const wc = activePage().view.webContents;
    if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  });
  handle('forward', () => {
    const wc = activePage().view.webContents;
    if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  });
  handle('reload', () => {
    const entry = activePage();
    entry.error = null;
    entry.view.webContents.reload();
  });
  handle('bounds', next => {
    if (!next || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(next[key]) && next[key] >= 0 && next[key] < 50000)) {
      throw new Error('无效的页面尺寸');
    }
    bounds = Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, Math.round(next[key])]));
    return true;
  });
  handle('overlay', visible => {
    if (typeof visible !== 'boolean') throw new Error('无效的窗口状态');
    overlayVisible = visible;
    return true;
  });
  handle('diagnostics-start', async () => {
    const entry = activePage();
    const id = store.getState().activeId;
    const ua = entry.view.webContents.getUserAgent();
    diagnosticGeneration += 1;
    diagnostics.start(id, {
      appVersion: app.getVersion(), electronVersion: process.versions.electron,
      chromiumVersion: process.versions.chrome, platform: process.platform, browserMode: 'web',
      identity: {
        ascii: /^[\x20-\x7e]+$/.test(ua), hasApplicationProduct: /\sQiye\//.test(ua),
        hasElectronProduct: /\sElectron\//.test(ua), chromeVersionMatches: ua.includes(`Chrome/${process.versions.chrome}`)
      }
    });
    await sampleDiagnosticsPage();
    return diagnostics.getReport();
  });
  handle('diagnostics-get', async () => { await sampleDiagnosticsPage(); return diagnostics.getReport(); });
  handle('diagnostics-stop', async () => {
    await sampleDiagnosticsPage();
    stopDiagnostics('user');
    return diagnostics.getReport();
  });
  handle('diagnostics-save', async () => {
    await sampleDiagnosticsPage();
    stopDiagnostics('user');
    const report = diagnostics.getReport();
    if (!report) throw new Error('请先开始一次登录诊断');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存登录诊断报告', defaultPath: path.join(app.getPath('downloads'), 'Qiye-Login-Diagnostics.json'),
      filters: [{ name: 'JSON 诊断报告', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return { saved: false };
    await fs.promises.writeFile(result.filePath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    return { saved: true };
  });
}

function saveWindowLayout() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
  const { width, height } = mainWindow.getNormalBounds();
  try { uiPreferences.update({ windowSize: { width, height }, windowMaximized: mainWindow.isMaximized() }); }
  catch { /* UI preferences must not prevent the live window from operating. */ }
}

async function createWindow() {
  // Work-area sizes are device-independent pixels, so a scaled display must
  // not receive a window or minimum size larger than its available desktop.
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const size = uiPreferences.get().windowSize;
  mainWindow = new BrowserWindow({
    width: Math.min(size?.width || 1440, workArea.width),
    height: Math.min(size?.height || 940, workArea.height),
    minWidth: Math.min(900, workArea.width),
    minHeight: Math.min(600, workArea.height),
    title: '栖页 · 多账号浏览器',
    icon: applicationIcon,
    backgroundColor: windowChrome.color,
    ...(process.platform === 'win32' && { titleBarStyle: 'hidden', titleBarOverlay: windowChrome }),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      navigateOnDragDrop: false
    }
  });
  mainWindow.setMenu(null);
  popupPages = new PopupPages({ window: mainWindow, WebContentsView, sessionFor: getSession, configure: configurePage,
    changed: () => { updateViews(); emitState(); }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.on('resize', updateViews);
  mainWindow.on('resize', () => {
    clearTimeout(windowSizeTimer);
    windowSizeTimer = setTimeout(saveWindowLayout, 180);
  });
  mainWindow.once('ready-to-show', () => {
    if (uiPreferences.get().windowMaximized) mainWindow.maximize();
    mainWindow.show();
    saveWindowLayout();
  });
  mainWindow.on('close', event => {
    if (!canQuit) { event.preventDefault(); app.quit(); }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  createToastView();
  const state = store.getState();
  for (const id of state.openIds) await createView(id);
  updateViews();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(async () => {
    try {
      store = new ProfileStore(app.getPath('userData'));
      articleQueue = new ArticleQueue(app.getPath('userData'));
      uiPreferences = new UIPreferences(app.getPath('userData'));
      if (store.getState().activeId) landingPage = 'environment';
      vault = new CookieVault(app.getPath('userData'), safeStorage);
      registerIPC();
      const startup = mutationQueue.then(() => createWindow());
      mutationQueue = startup.catch(() => {});
      await startup;
    } catch (error) {
      dialog.showErrorBox('无法读取账号环境', `${error.message}\n数据位置：${app.getPath('userData')}\n请先备份原目录，再检查 profiles.json；原有数据未被覆盖。`);
      canQuit = true;
      app.quit();
    }
  });
  app.on('before-quit', event => {
    if (canQuit) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    clearTimeout(windowSizeTimer);
    stopDiagnostics('app-exit');
    (async () => {
      // Checkpoint even the last scroll/search gesture, before delayed renderer
      // saves stop. It only updates the separate optional UI preference file.
      try {
        if (mainWindow && !mainWindow.isDestroyed()) {
          const next = await mainWindow.webContents.executeJavaScript('window.getNavigationPreferences?.()');
          if (next) uiPreferences.update(next);
          saveWindowLayout();
        }
      } catch { /* UI state must not prevent browser data from being flushed. */ }
      await mutationQueue;
      for (const id of sessions.keys()) popupPages?.closeEnvironment(id);
      await Promise.all([...sessions.keys()].map(id => captureDocumentState(id)));
      const results = await Promise.allSettled([...sessions.keys()].map(id => flushSession(id)));
      const failed = results.filter(item => item.status === 'rejected');
      if (failed.length) dialog.showErrorBox('保存登录数据失败', '部分环境未能完成磁盘写入，请检查磁盘空间与目录权限。');
      canQuit = true;
      app.quit();
    })();
  });
  app.on('window-all-closed', () => app.quit());
}
