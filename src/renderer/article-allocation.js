'use strict';

window.createArticleAllocation = ({ element, button, createProfile, commitBatch }) => {
  const $ = id => document.getElementById(id);
  const title = $('article-title');
  const body = $('article-body');
  const topics = $('article-topics');
  const files = $('article-files');
  const { analyzeArticle, normalizeTopics, BODY_LIMIT } = window.articleMetadata;
  const profileList = $('article-profiles');
  const mode = $('article-distribution');
  const preview = $('article-preview');
  const confirm = $('article-confirm');
  const drafts = [];
  let profiles = new Map();
  let editing = -1;
  let titleEdited = false;
  let topicsEdited = false;
  let analysisTimer;
  let plan = null;
  let busy = false;
  let importing = false;

  const selected = () => [...profileList.querySelectorAll('input:checked')].map(input => input.value);
  const hasFormText = () => Boolean(title.value.trim() || body.value.trim() || topics.value.trim());
  const validPlan = () => plan && plan.assignments.every(ids => ids.length && ids.every(id => profiles.has(id)));

  function status(id, message, error = false) {
    const node = $(id);
    node.hidden = !message;
    node.textContent = message;
    node.classList.toggle('is-error', error);
  }

  function syncControls() {
    const working = busy || importing;
    preview.disabled = working || !drafts.length || !selected().length;
    confirm.disabled = working || !validPlan();
    $('article-add').disabled = working;
    $('article-import').disabled = working;
    for (const control of document.querySelectorAll('#article-form input, #article-form textarea, #article-edit-cancel, #article-draft-list button, #article-profiles input, #article-plan-rows select, #article-plan-rows input, #article-distribution')) {
      control.disabled = working || control.dataset.unavailable === 'true';
    }
  }

  function resetForm() {
    editing = -1;
    titleEdited = false;
    topicsEdited = false;
    clearTimeout(analysisTimer);
    $('article-form').reset();
    $('article-add-label').textContent = '加入待分配稿件';
    $('article-edit-cancel').hidden = true;
  }

  function renderDrafts() {
    $('article-drafts').hidden = drafts.length === 0;
    $('article-drafts-title').textContent = `待分配稿件（${drafts.length}）`;
    $('article-draft-list').replaceChildren(...drafts.map((draft, index) => {
      const item = element('li', 'article-draft-item');
      const content = element('div', 'article-draft-row');
      const edit = button('text-button', '编辑', () => {
        if (hasFormText()) {
          status('article-draft-status', '请先保存当前填写的稿件。', true);
          return;
        }
        editing = index;
        titleEdited = true;
        topicsEdited = true;
        title.value = draft.title;
        body.value = draft.body;
        topics.value = draft.topics.join('、');
        $('article-add-label').textContent = '保存修改';
        $('article-edit-cancel').hidden = false;
        status('article-draft-status', '');
        title.focus();
      });
      const remove = button('text-button', '移出', () => {
        if (editing === index) resetForm();
        else if (editing > index) editing -= 1;
        drafts.splice(index, 1);
        invalidatePlan();
        renderDrafts();
      });
      edit.setAttribute('aria-label', `编辑稿件 ${draft.title}`);
      remove.setAttribute('aria-label', `移出稿件 ${draft.title}`);
      const details = element('div', 'article-draft-title');
      details.append(element('div', '', draft.title));
      if (draft.topics.length) details.append(element('div', 'home-panel-caption', draft.topics.map(topic => `#${topic}`).join(' ')));
      content.append(details, edit, remove);
      item.append(content);
      return item;
    }));
    syncControls();
  }

  function updateSummary() {
    const counts = new Map([...plan.names.keys()].map(id => [id, 0]));
    for (const ids of plan.assignments) {
      for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
    }
    const total = plan.assignments.reduce((sum, ids) => sum + ids.length, 0);
    $('article-plan-summary').textContent = `${drafts.length} 篇稿件 · ${total} 条任务`;
    $('article-plan-counts').textContent = [...counts].map(([id, count]) =>
      `${profiles.get(id) || plan.names.get(id)} ${count} 篇`).join(' · ');
    status('article-plan-status', validPlan() ? '' : '请为所有稿件选择仍可用的百家号环境。', true);
    syncControls();
  }

  function renderPlan() {
    $('article-plan').hidden = !plan;
    if (!plan) {
      $('article-plan-rows').replaceChildren();
      syncControls();
      return;
    }
    const { names, assignments, expanded } = plan;
    $('article-plan-rows').replaceChildren(...drafts.map((draft, index) => {
      const item = element('li', 'article-plan-item');
      const content = element('div', 'article-plan-row');
      content.append(element('strong', 'article-draft-title', draft.title));
      const assignment = element(expanded ? 'div' : 'select', expanded ? 'article-plan-options' : 'article-target-select');
      assignment.setAttribute('aria-label', `${draft.title} 的目标账号`);
      if (expanded) assignment.setAttribute('role', 'group');
      for (const [id, originalName] of names) {
        const label = profiles.get(id) || `${originalName}（环境已删除）`;
        if (expanded) {
          const choice = element('label', 'article-profile');
          const input = element('input');
          input.type = 'checkbox';
          input.checked = assignments[index].includes(id);
          input.dataset.unavailable = String(!profiles.has(id) && !input.checked);
          input.addEventListener('change', () => {
            assignments[index] = [...names.keys()].filter(key => key === id ? input.checked : assignments[index].includes(key));
            if (!profiles.has(id)) input.dataset.unavailable = 'true';
            plan.id = crypto.randomUUID();
            updateSummary();
          });
          choice.append(input, element('span', '', label));
          assignment.append(choice);
        } else {
          const option = element('option', '', label);
          option.value = id;
          option.disabled = !profiles.has(id);
          assignment.append(option);
        }
      }
      if (!expanded) {
        assignment.value = assignments[index][0];
        assignment.addEventListener('change', () => {
          assignments[index] = [assignment.value];
          plan.id = crypto.randomUUID();
          updateSummary();
        });
      }
      content.append(assignment);
      item.append(content);
      return item;
    }));
    updateSummary();
  }

  function invalidatePlan() {
    status('article-plan-status', plan ? '稿件或账号选择有变化，请重新生成分配预览。' : '');
    plan = null;
    renderPlan();
  }

  function analyzedForm() {
    const automatic = analyzeArticle(body.value, { title: titleEdited ? title.value.trim() || undefined : undefined });
    return { ...automatic, topics: topicsEdited ? normalizeTopics(topics.value) : automatic.topics };
  }

  function updateSuggestions() {
    const draft = analyzedForm();
    if (!titleEdited) title.value = draft.title;
    if (!topicsEdited) topics.value = draft.topics.join('、');
  }

  function scheduleSuggestions() {
    clearTimeout(analysisTimer);
    analysisTimer = setTimeout(updateSuggestions, 100);
  }

  body.addEventListener('input', scheduleSuggestions);
  title.addEventListener('input', () => { titleEdited = Boolean(title.value.trim()); scheduleSuggestions(); });
  topics.addEventListener('input', () => { topicsEdited = true; });

  async function importDrafts(event) {
    const selectedFiles = [...event.currentTarget.files];
    files.value = '';
    if (busy || importing || !selectedFiles.length) return;
    if (drafts.length + selectedFiles.length > 100) {
      status('article-draft-status', '一批最多准备 100 篇稿件，请减少导入数量。', true);
      return;
    }
    importing = true;
    syncControls();
    const rejected = [];
    const imported = [];
    for (const file of selectedFiles) {
      try {
        if (!/\.(?:md|markdown|txt)$/i.test(file.name) || file.size > 512 * 1024) throw new Error('需要 512 KB 以内的 Markdown 或 TXT');
        const bytes = new Uint8Array(await file.arrayBuffer());
        let text;
        if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le', { fatal: true }).decode(bytes);
        else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be', { fatal: true }).decode(bytes);
        else {
          try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
          catch { text = new TextDecoder('gb18030', { fatal: true }).decode(bytes); }
        }
        const draft = analyzeArticle(text, { filename: file.name });
        if (!draft.body || !draft.title || text.includes('\0')) throw new Error('缺少可读取的稿件内容');
        if (draft.body.length > BODY_LIMIT) throw new Error('正文超过 40000 字');
        imported.push(draft);
      } catch (error) { rejected.push(`${file.name}（${error.message || '无法读取'}）`); }
    }
    importing = false;
    if (imported.length) {
      drafts.push(...imported);
      invalidatePlan();
      renderDrafts();
    }
    const details = rejected.length ? `。${rejected.length} 份未导入：${rejected.slice(0, 3).join('、')}${rejected.length > 3 ? '等' : ''}` : '';
    status('article-draft-status', `已导入 ${imported.length} 篇稿件${details}`, Boolean(rejected.length));
    syncControls();
  }

  $('article-import').addEventListener('click', () => files.click());
  files.addEventListener('change', importDrafts);

  $('article-form').addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    const draft = analyzedForm();
    if (!draft.title || !draft.body) {
      status('article-draft-status', '请粘贴完整稿件。无法提取标题时，可在标题栏补充。', true);
      return;
    }
    if (draft.body.length > BODY_LIMIT) {
      status('article-draft-status', '正文最多 40000 字。', true);
      return;
    }
    if (editing < 0 && drafts.length >= 100) {
      status('article-draft-status', '一批最多准备 100 篇稿件。', true);
      return;
    }
    drafts[editing < 0 ? drafts.length : editing] = draft;
    resetForm();
    status('article-draft-status', '');
    invalidatePlan();
    renderDrafts();
    title.focus();
  });

  $('article-edit-cancel').addEventListener('click', () => { resetForm(); status('article-draft-status', ''); });
  profileList.addEventListener('change', invalidatePlan);
  mode.addEventListener('change', invalidatePlan);
  $('article-create-profile').addEventListener('click', createProfile);

  function savedForm() {
    if (editing === -1 && !hasFormText()) return true;
    status('article-plan-status', '请先保存左侧正在填写的稿件。', true);
    return false;
  }

  preview.addEventListener('click', () => {
    if (!savedForm()) return;
    const ids = selected();
    if (ids.length > 50) {
      status('article-plan-status', '一批最多选择 50 个百家号环境。', true);
      return;
    }
    const expanded = mode.value === 'all';
    plan = { id: crypto.randomUUID(), expanded, names: new Map(ids.map(id => [id, profiles.get(id)])),
      assignments: drafts.map((_draft, index) => expanded ? [...ids] : [ids[index % ids.length]]) };
    renderPlan();
  });

  confirm.addEventListener('click', async () => {
    if (busy || !validPlan() || !savedForm()) return;
    const entries = drafts.map((draft, index) => ({ ...draft, profileIds: plan.assignments[index] }));
    if (await commitBatch({ id: plan.id, entries })) {
      const tasks = entries.reduce((sum, entry) => sum + entry.profileIds.length, 0);
      drafts.length = 0;
      plan = null;
      renderDrafts();
      renderPlan();
      status('article-plan-status', `已加入 ${entries.length} 篇稿件，共 ${tasks} 条任务。`);
    }
  });

  return {
    setProfiles(nextProfiles) {
      const current = new Set(selected());
      profiles = new Map(nextProfiles.map(({ id, name }) => [id, name]));
      profileList.replaceChildren(...nextProfiles.map(({ id, name }) => {
        const label = element('label', 'article-profile');
        const input = element('input');
        input.type = 'checkbox';
        input.value = id;
        input.checked = current.has(id);
        label.append(input, element('span', '', name));
        return label;
      }));
      $('article-no-profiles').hidden = profiles.size > 0;
      renderPlan();
    },
    setBusy(value) { busy = value; syncControls(); }
  };
};
