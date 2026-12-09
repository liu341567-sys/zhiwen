'use strict';

const fs = require('node:fs');
const path = require('node:path');
const defaults = () => ({ version: 1, sidebarCollapsed: false, environmentSearch: '',
  environmentScroll: 0, overviewScroll: 0, windowSize: null, windowMaximized: false });

// UI preferences deliberately live outside profiles.json and browser Sessions.
class UIPreferences {
  constructor(directory) {
    fs.mkdirSync(directory, { recursive: true });
    this.file = path.join(directory, 'ui-preferences.json');
    this.state = defaults();
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (saved.version !== 1) return;
      // Older versions stored the overview position alongside other pages.
      const { environment } = saved.panelScroll ?? {};
      if (!Object.hasOwn(saved, 'overviewScroll') && Number.isFinite(environment)) saved.overviewScroll = environment;
      delete saved.version;
      const layout = Object.fromEntries(Object.entries(saved).filter(([key]) => Object.hasOwn(this.state, key)));
      this.state = this.validate(layout);
    } catch { /* Missing or invalid optional UI preferences use a safe layout. */ }
  }

  get() { return structuredClone(this.state); }

  validate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('无效的界面配置');
    if (Object.keys(input).some(key => !Object.hasOwn(this.state, key) || key === 'version')) throw new Error('不支持的界面配置');
    const next = { ...this.state };
    for (const key of ['sidebarCollapsed', 'windowMaximized']) {
      if (!Object.hasOwn(input, key)) continue;
      if (typeof input[key] !== 'boolean') throw new Error('无效的界面状态');
      next[key] = input[key];
    }
    if (Object.hasOwn(input, 'environmentSearch')) {
      if (typeof input.environmentSearch !== 'string' || input.environmentSearch.length > 560) throw new Error('无效的搜索条件');
      next.environmentSearch = input.environmentSearch;
    }
    for (const key of ['environmentScroll', 'overviewScroll']) {
      if (!Object.hasOwn(input, key)) continue;
      const value = input[key];
      if (!Number.isFinite(value) || value < 0 || value > 1e8) throw new Error('无效的滚动位置');
      next[key] = value;
    }
    if (Object.hasOwn(input, 'windowSize')) {
      const size = input.windowSize;
      if (size !== null && (!size || !['width', 'height'].every(key => Number.isInteger(size[key]) && size[key] >= 100 && size[key] <= 10000))) throw new Error('无效的窗口尺寸');
      next.windowSize = size === null ? null : { width: size.width, height: size.height };
    }
    return next;
  }

  update(input) {
    const next = this.validate(input);
    const temp = `${this.file}.tmp`;
    const fd = fs.openSync(temp, 'w', 0o600);
    try { fs.writeFileSync(fd, `${JSON.stringify(next, null, 2)}\n`); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temp, this.file);
    this.state = next;
    return this.get();
  }
}

module.exports = { UIPreferences };
