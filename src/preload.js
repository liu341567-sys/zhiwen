'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('browserAPI', {
  getState: () => ipcRenderer.invoke('browser:state'),
  createProfile: input => ipcRenderer.invoke('browser:create', input),
  updateProfile: (id, input) => ipcRenderer.invoke('browser:update', id, input),
  moveProfile: (id, beforeId = null) => ipcRenderer.invoke('browser:move', id, beforeId),
  openProfile: id => ipcRenderer.invoke('browser:open', id),
  closeProfile: id => ipcRenderer.invoke('browser:close', id),
  togglePopup: id => ipcRenderer.invoke('browser:toggle-popup', id),
  deleteProfile: id => ipcRenderer.invoke('browser:delete', id),
  showOverview: page => ipcRenderer.invoke('browser:overview', page),
  enterWorkspace: () => ipcRenderer.invoke('browser:workspace'),
  listArticles: () => ipcRenderer.invoke('browser:article-list'),
  addArticle: input => ipcRenderer.invoke('browser:article-add', input),
  addArticleBatch: input => ipcRenderer.invoke('browser:article-add-batch', input),
  reassignArticle: (id, profileId) => ipcRenderer.invoke('browser:article-reassign', id, profileId),
  openArticle: id => ipcRenderer.invoke('browser:article-open', id),
  fillArticle: id => ipcRenderer.invoke('browser:article-fill', id),
  copyArticle: (id, field) => ipcRenderer.invoke('browser:article-copy', id, field),
  removeArticle: id => ipcRenderer.invoke('browser:article-remove', id),
  navigate: url => ipcRenderer.invoke('browser:navigate', url),
  goBack: () => ipcRenderer.invoke('browser:back'),
  goForward: () => ipcRenderer.invoke('browser:forward'),
  reload: () => ipcRenderer.invoke('browser:reload'),
  setContentBounds: bounds => ipcRenderer.invoke('browser:bounds', bounds),
  setOverlayVisible: visible => ipcRenderer.invoke('browser:overlay', visible),
  showToast: notification => ipcRenderer.invoke('browser:toast', notification),
  positionToast: bounds => ipcRenderer.invoke('browser:toast', { bounds }),
  updateUIPreferences: preferences => ipcRenderer.invoke('browser:ui-preferences', preferences),
  startLoginDiagnostics: () => ipcRenderer.invoke('browser:diagnostics-start'),
  getLoginDiagnostics: () => ipcRenderer.invoke('browser:diagnostics-get'),
  stopLoginDiagnostics: () => ipcRenderer.invoke('browser:diagnostics-stop'),
  saveLoginDiagnostics: () => ipcRenderer.invoke('browser:diagnostics-save'),
  onShortcut: callback => {
    const listener = (_event, key) => callback(key);
    ipcRenderer.on('browser:shortcut', listener);
    return () => ipcRenderer.removeListener('browser:shortcut', listener);
  },
  onState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('browser:state-changed', listener);
    return () => ipcRenderer.removeListener('browser:state-changed', listener);
  }
});
