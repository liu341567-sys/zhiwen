'use strict';

const { editors } = require('./plan');
const { platforms } = require('./preflight');

// The publisher drains one article at a time. Bound Chromium's partition
// count by account, not by article. No persistent browser is ever cleared.
const partition = id => 'article-window-' + id;
const configured = new WeakSet();
const busy = new WeakSet();

async function reset(s) {
  await s.closeAllConnections();
  await s.clearStorageData();
  await s.clearAuthCache();
}

async function inEmptyEditor(account, profileId, signal, action, platform = 'baijiahao') {
  const { url } = editors[platform];
  signal.throwIfAborted();
  const { session } = require('electron');
  const scratch = session.fromPartition(partition(profileId), {cache:false});
  if (scratch === account || scratch.isPersistent() || busy.has(scratch)) {
    throw new Error('暂时无法建立独立发布窗口，请稍后重试。');
  }
  busy.add(scratch);
  try {
    if (!configured.has(scratch)) {
      scratch.setPermissionCheckHandler(()=>false);
      scratch.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false));
      scratch.on('will-download',event=>event.preventDefault());
      configured.add(scratch);
    }
    await reset(scratch);
    signal.throwIfAborted();
    // Only cookies that Chromium would send to the new article URL. Do
    // not copy browser storage, sessionStorage, service workers or caches.
    // Cookies never leave the main process or flow back to the account.
    try {
      for (const c of await account.cookies.get({url})) {
        await scratch.cookies.set({
          url,name:c.name,value:c.value,path:c.path,secure:c.secure,
          httpOnly:c.httpOnly,sameSite:c.sameSite,
          ...(!c.hostOnly && {domain:c.domain}),
          ...(!c.session && {expirationDate:c.expirationDate})
        });
      }
    } catch {
      throw new Error('独立发布窗口无法同步' + platforms[platform].name + '登录状态，请在原环境检查登录。');
    }
    signal.throwIfAborted();
    return await action(scratch);
  } finally {
    // Failure during cleanup must not turn a received receipt into a retry.
    // Reset is mandatory again before the next attempt can open a page.
    try { await reset(scratch); } catch { /* checked on next entry */ }
    busy.delete(scratch);
  }
}
module.exports = { inEmptyEditor, partition };
