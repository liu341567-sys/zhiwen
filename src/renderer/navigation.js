'use strict';

window.createNavigationController = ({ api, icon, changed, beforeChange, blocked, notify }) => {
  const $ = id => document.getElementById(id);
  const shell = document.querySelector('.app-shell');
  const toggle = $('rail-toggle');
  const sidebar = $('secondary-sidebar');
  const profileList = $('profile-list');
  const profileSearch = $('profile-search');
  const overview = $('overview-view');
  let preferences;
  let page;
  let saveTimer;
  let restoreFrame;
  let restoringEnvironment = false;
  const environmentVisible = () => page === 'environment';

  function collect() {
    if (!preferences) return;
    if (environmentVisible() && !restoringEnvironment) preferences.environmentScroll = profileList.scrollTop;
    preferences.environmentSearch = profileSearch.value;
    if (!overview.hidden && !restoringEnvironment) preferences.overviewScroll = overview.scrollTop;
  }

  function layoutPreferences() {
    const { environmentSearch, environmentScroll, overviewScroll } = preferences;
    return { environmentSearch, environmentScroll, overviewScroll };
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

  function setRailCollapsed(collapsed) {
    const expanded = String(!collapsed);
    if (toggle.getAttribute('aria-expanded') === expanded) return;
    shell.classList.toggle('rail-collapsed', collapsed);
    const label = collapsed ? '展开主导航' : '收起主导航';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', expanded);
    const text = document.createElement('span');
    text.textContent = collapsed ? '展开' : '收起';
    toggle.replaceChildren(icon(collapsed ? 'arrow-right' : 'arrow-left'), text);
  }

  toggle.addEventListener('click', () => {
    if (!preferences || blocked()) return;
    beforeChange();
    setRailCollapsed(!shell.classList.contains('rail-collapsed'));
    changed();
  });

  profileList.addEventListener('scroll', () => {
    if (preferences && environmentVisible() && !restoringEnvironment) scheduleSave();
  }, { passive: true });
  profileSearch.addEventListener('input', scheduleSave);
  overview.addEventListener('scroll', () => {
    if (preferences && !restoringEnvironment) scheduleSave();
  }, { passive: true });
  window.addEventListener('pagehide', () => { collect(); save().catch(() => {}); });

  return {
    applyLayout(snapshot, nextPage) {
      if (page === nextPage) return;
      if (!preferences) {
        if (!snapshot.uiPreferences) return;
        preferences = snapshot.uiPreferences;
        profileSearch.value = preferences.environmentSearch;
      } else collect();
      page = nextPage;
      shell.dataset.page = page;
      sidebar.hidden = !environmentVisible();
      setRailCollapsed(environmentVisible());
      if (environmentVisible()) {
        const scroll = preferences.environmentScroll;
        restoringEnvironment = true;
        // Rows may be populated by the state render immediately after this call.
        profileList.scrollTop = scroll;
        cancelAnimationFrame(restoreFrame);
        restoreFrame = requestAnimationFrame(() => {
          if (environmentVisible()) profileList.scrollTop = scroll;
          restoringEnvironment = false;
        });
      }
      document.body.classList.remove('navigation-loading');
      changed();
    },
    preferences() {
      collect();
      return preferences ? layoutPreferences() : null;
    },
    environmentVisible,
    restoreDirectoryScroll() {
      if (preferences) overview.scrollTop = preferences.overviewScroll;
    },
    collapseRailForEnvironment() {
      if (!environmentVisible()) return;
      setRailCollapsed(true);
      changed();
    },
  };
};
