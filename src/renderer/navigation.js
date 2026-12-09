'use strict';

window.createNavigationController = ({ api, icon, changed, beforeChange, blocked, notify }) => {
  const $ = id => document.getElementById(id);
  const shell = document.querySelector('.app-shell');
  const environmentButton = $('environment-navigation');
  const toggleButton = $('sidebar-toggle');
  const sidebar = $('secondary-sidebar');
  const profileList = $('profile-list');
  const profileSearch = $('profile-search');
  const overview = $('overview-view');
  let preferences;
  let home = true;
  let openingOverlay;
  let overlay = false;
  let busy = false;
  let compact = innerWidth < 640;
  let saveTimer;
  let restoreFrame;
  let restoringEnvironment = false;
  let compactTimer;
  const collapsed = () => compact || preferences?.sidebarCollapsed === true;
  const environmentVisible = () => !home && (!collapsed() || overlay);

  function collect() {
    if (!preferences) return;
    if (environmentVisible() && !restoringEnvironment) preferences.environmentScroll = profileList.scrollTop;
    preferences.environmentSearch = profileSearch.value;
    if (!overview.hidden && !restoringEnvironment) preferences.overviewScroll = overview.scrollTop;
  }

  function layoutPreferences() {
    const { sidebarCollapsed, environmentSearch, environmentScroll, overviewScroll } = preferences;
    return { sidebarCollapsed, environmentSearch, environmentScroll, overviewScroll };
  }

  async function save() {
    if (!preferences) return;
    clearTimeout(saveTimer);
    await api.updateUIPreferences(layoutPreferences());
  }

  function scheduleSave() {
    collect();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save().catch(error => notify(error.message || '界面偏好未能保存。', 'error')), 120);
  }

  function render() {
    const savedEnvironmentScroll = preferences.environmentScroll;
    restoringEnvironment = true;
    shell.classList.toggle('home-active', home);
    shell.classList.toggle('sidebar-collapsed', collapsed());
    shell.classList.toggle('sidebar-overlay', !home && overlay);
    sidebar.hidden = home;
    toggleButton.hidden = home;
    const expanded = environmentVisible();
    const toggleLabel = expanded ? '收起侧栏' : '展开侧栏';
    toggleButton.title = compact && !expanded ? `${toggleLabel}（窗口较窄，临时显示）` : toggleLabel;
    toggleButton.setAttribute('aria-label', toggleLabel);
    toggleButton.setAttribute('aria-expanded', String(expanded));
    environmentButton.setAttribute('aria-expanded', String(expanded));
    if (toggleButton.dataset.expanded !== String(expanded)) {
      toggleButton.dataset.expanded = String(expanded);
      const label = document.createElement('span');
      label.textContent = expanded ? '收起' : '展开';
      toggleButton.replaceChildren(icon(expanded ? 'arrow-left' : 'arrow-right'), label);
    }
    $('sidebar-overlay-close').hidden = home || !overlay;
    $('sidebar-overlay-backdrop').hidden = home || !overlay;
    // Restore both before paint and after the first account rows have been created.
    if (expanded) profileList.scrollTop = savedEnvironmentScroll;
    cancelAnimationFrame(restoreFrame);
    restoreFrame = requestAnimationFrame(() => {
      if (environmentVisible()) profileList.scrollTop = savedEnvironmentScroll;
      if (!overlay) overview.scrollTop = preferences.overviewScroll;
      restoringEnvironment = false;
    });
    changed();
  }

  async function closeOverlay() {
    if (!overlay) return;
    collect();
    overlay = false;
    render();
    await api.setNavigationOverlay(false);
    $('navigation-page-frame').hidden = true;
    $('navigation-page-frame').removeAttribute('src');
    if (!blocked()) environmentButton.focus({ preventScroll: true });
    await save();
  }

  async function showOverlay() {
    if (home || overlay || !collapsed()) return;
    beforeChange();
    openingOverlay = api.setNavigationOverlay(true);
    try {
      const result = await openingOverlay;
      if (result.frame) {
        $('navigation-page-frame').src = result.frame;
        $('navigation-page-frame').hidden = false;
      }
      overlay = true;
      render();
      $('sidebar-overlay-close').focus({ preventScroll: true });
    } finally { openingOverlay = undefined; }
  }

  async function toggle() {
    if (overlay) await closeOverlay();
    else if (compact) await showOverlay();
    else {
      collect();
      beforeChange();
      preferences.sidebarCollapsed = !preferences.sidebarCollapsed;
      try { await save(); }
      catch (error) {
        preferences.sidebarCollapsed = !preferences.sidebarCollapsed;
        throw error;
      }
      render();
    }
    toggleButton.focus({ preventScroll: true });
  }

  function guarded(action) {
    return async () => {
      if (!preferences || busy || blocked()) return;
      busy = true;
      try { await action(); }
      catch (error) { notify(error.message || '侧栏状态未能更新。', 'error'); }
      finally { busy = false; }
    };
  }

  const preview = guarded(showOverlay);
  environmentButton.addEventListener('contextmenu', event => {
    event.preventDefault();
    preview();
  });
  environmentButton.addEventListener('keydown', event => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      preview();
    }
  });
  toggleButton.addEventListener('click', guarded(toggle));
  $('sidebar-overlay-close').addEventListener('click', guarded(closeOverlay));
  $('sidebar-overlay-backdrop').addEventListener('click', guarded(closeOverlay));
  profileList.addEventListener('scroll', () => {
    if (preferences && environmentVisible() && !restoringEnvironment) scheduleSave();
  }, { passive: true });
  profileSearch.addEventListener('input', scheduleSave);
  overview.addEventListener('scroll', () => {
    if (preferences && !restoringEnvironment) scheduleSave();
  }, { passive: true });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && overlay && !blocked()) {
      event.preventDefault();
      guarded(closeOverlay)();
    }
  });

  async function adapt() {
    const next = innerWidth < 640;
    if (next === compact) return;
    if (!preferences) { compact = next; return; }
    if (busy) { compactTimer = setTimeout(adapt, 30); return; }
    busy = true;
    try {
      collect();
      beforeChange();
      if (overlay) await closeOverlay();
      compact = next;
      render();
    } catch (error) { notify(error.message || '布局未能更新。', 'error'); }
    finally { busy = false; }
  }
  window.addEventListener('resize', () => { clearTimeout(compactTimer); compactTimer = setTimeout(adapt, 0); });
  window.addEventListener('pagehide', () => { collect(); save().catch(() => {}); });

  return {
    applyLayout(snapshot, showingHome) {
      if (preferences && home === showingHome) return;
      if (!preferences) {
        if (!snapshot.uiPreferences) return;
        preferences = snapshot.uiPreferences;
        profileSearch.value = preferences.environmentSearch;
      } else collect();
      home = showingHome;
      render();
      document.body.classList.remove('navigation-loading');
    },
    preferences() {
      collect();
      return preferences ? layoutPreferences() : null;
    },
    environmentVisible,
    restoreDirectoryScroll() {
      if (preferences) overview.scrollTop = preferences.overviewScroll;
    },
    async environmentAction() {
      collect();
      if (openingOverlay) await openingOverlay.catch(() => {});
      await closeOverlay();
    },
  };
};
