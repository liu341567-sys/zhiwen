'use strict';

window.createPublishingController = ({ call, notify, element, button, createProfile }) => {
  const $ = id => document.getElementById(id);
  const queue = $('article-queue');
  const fill = $('article-fill');
  let profiles = [];
  let profileKey;
  let articles = null;
  let previousPage;
  let activeTab;
  let loading = false;
  let queueBusy = false;
  let editorBusy = false;
  const allocation = window.createArticleAllocation({ element, button, createProfile, commitBatch: batch => runQueueAction(async () => {
    const result = await call('addArticleBatch', batch);
    const tasks = batch.entries.reduce((sum, entry) => sum + entry.profileIds.length, 0);
    setStatus(`已加入 ${batch.entries.length} 篇稿件，共 ${tasks} 条任务。`);
    return result;
  }, 'article-plan-status') });

  function setStatus(message, error = false, id = 'article-status') {
    const status = $(id);
    status.hidden = !message;
    status.textContent = message;
    status.classList.toggle('is-error', error);
  }

  function syncQueueControls() {
    allocation.setBusy(loading || queueBusy);
    for (const control of queue.querySelectorAll('button, select')) {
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
          element('span', 'article-target-status', name ? (task.prepared ? '已预填 · 待核对' : '待处理') : '环境已删除 · 待重新分配'));
        row.append(caption);
        if (name) {
          const open = button('button button-secondary article-open', '打开创作页', () => runQueueAction(() => call('openArticle', task.id)));
          open.setAttribute('aria-label', `打开 ${name} 的创作页`);
          row.append(open);
        } else {
          const existing = new Set(article.tasks.map(item => item.profileId));
          const choices = profiles.filter(profile => !existing.has(profile.id));
          if (choices.length) {
            const controls = element('div', 'article-reassign');
            const picker = element('select', 'article-target-select');
            picker.setAttribute('aria-label', `为 ${article.title} 选择新的账号`);
            const placeholder = element('option', '', '选择新账号');
            placeholder.value = '';
            picker.append(placeholder, ...choices.map(profile => {
              const option = element('option', '', profile.name);
              option.value = profile.id;
              return option;
            }));
            const reassign = button('button button-secondary article-open', '重新分配', () => runQueueAction(() => call('reassignArticle', task.id, picker.value)));
            reassign.dataset.unavailable = 'true';
            picker.addEventListener('change', () => {
              reassign.dataset.unavailable = String(!picker.value);
              syncQueueControls();
            });
            controls.append(picker, reassign);
            row.append(controls);
          }
        }
        targets.append(row);
      }
      card.append(heading, targets);
      return card;
    }));
    syncQueueControls();
  }

  async function runQueueAction(action, statusId) {
    if (queueBusy || loading) return false;
    setStatus('', false, statusId);
    queueBusy = true;
    syncQueueControls();
    try {
      const result = await action();
      if (Array.isArray(result)) {
        articles = result;
        renderQueue();
      }
      return true;
    } catch (error) { setStatus(error.message || '操作未能完成，请重试。', true, statusId); return false; }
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
    const working = editorBusy || article?.filling;
    const remaining = article?.remainingTopics || [];
    $('article-toolbar').hidden = !article;
    $('article-toolbar-title').textContent = article?.title || '';
    const status = $('article-toolbar-status');
    const statuses = {
      filled: remaining.length ? `已填入 · ${remaining.length} 个话题待核对` : '已填入 · 待核对',
      occupied: '已有稿件 · 请核对',
      missing: '编辑器待核对',
      unverified: '填写结果待核对'
    };
    status.textContent = article?.filling ? '正在填入稿件…' : statuses[article?.fillStatus] || '';
    status.title = remaining.map(topic => `#${topic}`).join(' ');
    fill.disabled = !article || working || activeTab.loading || Boolean(activeTab.error);
    $('article-copy-title').disabled = !article || working;
    $('article-copy-body').disabled = !article || working;
    $('article-copy-topics').disabled = !article || working;
    $('article-copy-topics').hidden = !remaining.length;
    fill.setAttribute('aria-busy', String(Boolean(working)));
  }

  async function runEditorAction(field) {
    if (!activeTab?.article || editorBusy) return;
    const { id } = activeTab.article;
    editorBusy = true;
    syncEditorControls();
    try {
      if (field) {
        await call('copyArticle', id, field);
        notify({ title: '已复制标题', body: '已复制正文', topics: '已复制待核对的话题' }[field]);
        return;
      }
      const status = await call('fillArticle', id);
      const messages = {
        filled: '稿件已填入，请在百家号核对内容并确认发布。',
        occupied: '创作页已有内容。请保留现有稿件，或使用复制按钮手动填写。',
        'wrong-page': '请先登录百家号并打开空白图文创作页，再填入文章。',
        missing: '暂未识别到百家号编辑器。你可以复制标题和正文手动填写。',
        unverified: '请检查页面中的填写结果，必要时复制标题或正文补齐。'
      };
      notify(messages[status] || messages.unverified, status === 'filled' ? 'success' : 'error');
    } catch (error) { notify(error.message || '操作未能完成，请重试。', 'error'); }
    finally { editorBusy = false; syncEditorControls(); }
  }

  fill.addEventListener('click', () => runEditorAction());
  $('article-copy-title').addEventListener('click', () => runEditorAction('title'));
  $('article-copy-body').addEventListener('click', () => runEditorAction('body'));
  $('article-copy-topics').addEventListener('click', () => runEditorAction('topics'));

  return {
    render(page, nextProfiles, tab) {
      activeTab = tab;
      syncEditorControls();
      const entered = page === 'publishing' && previousPage !== page;
      previousPage = page;
      if (page !== 'publishing') return;
      const nextKey = JSON.stringify(nextProfiles);
      if (profileKey !== nextKey) {
        profileKey = nextKey;
        profiles = nextProfiles;
        allocation.setProfiles(profiles);
        renderQueue();
      }
      if (entered) loadQueue();
    }
  };
};
