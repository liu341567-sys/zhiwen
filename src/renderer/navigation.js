'use strict';

window.createNavigationController = ({ api, notify }) => {
  const $ = id => document.getElementById(id);
  const shell = document.querySelector('.app-shell');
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
    if (environmentVisible() && !overview.inert && !restoringEnvironment) preferences.overviewScroll = overview.scrollTop;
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
      $('home-view').inert = page !== 'home';
      $('publishing-view').inert = page !== 'publishing';
      $('settings-view').inert = page !== 'settings';
      $('environment-workspace').inert = !environmentVisible();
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
      return true;
    },
    preferences() {
      collect();
      return preferences ? layoutPreferences() : null;
    },
    environmentVisible,
    restoreDirectoryScroll() {
      if (preferences) overview.scrollTop = preferences.overviewScroll;
    },
  };
};
