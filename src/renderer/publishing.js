'use strict';

window.createPublishingController = ({ call, notify, element, button, createProfile }) => {
  const $ = id => document.getElementById(id);
  const form = $('article-form');
  const profileList = $('article-profiles');
  const queue = $('article-queue');
  const add = $('article-add');
  const fill = $('article-fill');
  let profiles = [];
  let profileKey;
  let articles = null;
  let previousPage;
  let activeTab;
  let loading = false;
  let queueBusy = false;
  let editorBusy = false;

  function setStatus(message, error = false) {
    const status = $('article-status');
    status.hidden = !message;
    status.textContent = message;
    status.classList.toggle('is-error', error);
  }

  function syncQueueControls() {
    add.disabled = loading || queueBusy || !profileList.querySelector('input:checked');
    for (const control of queue.querySelectorAll('button')) {
      control.disabled = loading || queueBusy || control.dataset.unavailable === 'true';
    }
  }

  function renderQueue() {
    const available = new Map(profiles.map(profile => [profile.id, profile.name]));
    $('article-queue-empty').hidden = articles?.length !== 0;
    queue.replaceChildren(...(articles || []).map(article => {
      const card = element('li', 'article-queue-item');
      const heading = element('div', 'article-queue-heading');
      const remove = button('text-button article-remove', '移除', () => runQueueAction(() => call('removeArticle', article.id)));
      remove.setAttribute('aria-label', `移除本机稿件 ${article.title}`);
      heading.append(element('h3', '', article.title), remove);
      const targets = element('ul', 'article-targets');
      for (const task of article.tasks) {
        const name = available.get(task.profileId);
        const row = element('li', 'article-target');
        const caption = element('div', 'article-target-caption');
        caption.append(element('strong', '', name || task.profileName),
          element('span', 'article-target-status', name ? (task.prepared ? '已预填 · 待核对' : '待处理') : '环境已删除'));
        const open = button('button button-secondary article-open', '打开创作页', () => runQueueAction(() => call('openArticle', task.id)));
        open.setAttribute('aria-label', `打开 ${name || task.profileName} 的创作页`);
        if (!name) open.dataset.unavailable = 'true';
        row.append(caption, open);
        targets.append(row);
      }
      card.append(heading, targets);
      return card;
    }));
    syncQueueControls();
  }

  async function runQueueAction(action) {
    if (queueBusy || loading) return;
    setStatus('');
    queueBusy = true;
    syncQueueControls();
    try {
      const result = await action();
      if (Array.isArray(result)) {
        articles = result;
        renderQueue();
      }
    } catch (error) { setStatus(error.message || '操作未能完成，请重试。', true); }
    finally { queueBusy = false; syncQueueControls(); }
  }

  async function loadQueue() {
    if (loading || queueBusy) return;
    loading = true;
    setStatus('正在读取本机队列…');
    syncQueueControls();
    try {
      articles = await call('listArticles');
      renderQueue();
      setStatus('');
    } catch (error) { setStatus(error.message || '无法读取本机队列。', true); }
    finally { loading = false; syncQueueControls(); }
  }

  function syncEditorControls() {
    const article = activeTab?.article;
    $('article-toolbar').hidden = !article;
    $('article-toolbar-title').textContent = article?.title || '';
    fill.disabled = !article || editorBusy || activeTab.loading || Boolean(activeTab.error);
    $('article-copy-title').disabled = !article || editorBusy;
    $('article-copy-body').disabled = !article || editorBusy;
    fill.setAttribute('aria-busy', String(editorBusy));
  }

  async function runEditorAction(field) {
    if (!activeTab?.article || editorBusy) return;
    const { id } = activeTab.article;
    editorBusy = true;
    syncEditorControls();
    try {
      if (field) {
        await call('copyArticle', id, field);
        notify(field === 'title' ? '已复制标题' : '已复制正文');
        return;
      }
      const status = await call('fillArticle', id);
      const messages = {
        filled: '标题和正文已填入，请在百家号核对内容并确认发布。',
        occupied: '创作页已有内容。请保留现有稿件，或使用复制按钮手动填写。',
        'wrong-page': '请先登录百家号并打开空白图文创作页，再填入文章。',
        missing: '暂未识别到百家号编辑器。你可以复制标题和正文手动填写。',
        unverified: '请检查页面中的填写结果，必要时复制标题或正文补齐。'
      };
      notify(messages[status] || messages.unverified, status === 'filled' ? 'success' : 'error');
    } catch (error) { notify(error.message || '操作未能完成，请重试。', 'error'); }
    finally { editorBusy = false; syncEditorControls(); }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const title = $('article-title');
    const body = $('article-body');
    const profileIds = [...profileList.querySelectorAll('input:checked')].map(input => input.value);
    runQueueAction(async () => {
      const result = await call('addArticle', { title: title.value, body: body.value, profileIds });
      title.value = '';
      body.value = '';
      title.focus();
      setStatus(`已为 ${profileIds.length} 个百家号环境添加任务。`);
      return result;
    });
  });
  profileList.addEventListener('change', syncQueueControls);
  $('article-create-profile').addEventListener('click', createProfile);
  fill.addEventListener('click', () => runEditorAction());
  $('article-copy-title').addEventListener('click', () => runEditorAction('title'));
  $('article-copy-body').addEventListener('click', () => runEditorAction('body'));

  return {
    render(page, nextProfiles, tab) {
      activeTab = tab;
      syncEditorControls();
      const entered = page === 'publishing' && previousPage !== page;
      previousPage = page;
      if (page !== 'publishing') return;
      const nextKey = JSON.stringify(nextProfiles);
      if (profileKey !== nextKey) {
        const selected = new Set([...profileList.querySelectorAll('input:checked')].map(input => input.value));
        profileKey = nextKey;
        profiles = nextProfiles;
        profileList.replaceChildren(...profiles.map(({ id, name }) => {
          const label = element('label', 'article-profile');
          const input = element('input');
          input.type = 'checkbox';
          input.value = id;
          input.checked = selected.has(id);
          label.append(input, element('span', '', name));
          return label;
        }));
        $('article-no-profiles').hidden = profiles.length > 0;
        renderQueue();
      }
      if (entered) loadQueue();
    }
  };
};
