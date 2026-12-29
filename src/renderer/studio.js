'use strict';

window.createStudioController = ({ api, notify, action }) => {
  const root = document.getElementById('qiye-studio');
  const pane = document.getElementById('publishing-view');
  const get = key => document.getElementById('qs-' + key);
  const dialog = get('dialog');
  const request = (name, input) => api.studio(name, input);
  const { analyzeArticle, normalizeTopics, parseBody, bodySource, titleLength, TITLE_LIMIT } = window.articleMetadata;
  const kinds = { article: '文章库', photos: '图文库', video: '视频库' };
  const modes = { library: '素材库', send: '新建发布', calendar:'发布日历', history: '发布记录' };
  const steps = ['选素材', '平台与账号', '必填信息', '发布排期', '核对任务'];
  const timing = window.qiyeSchedule;
  const icons = {
    calendar:'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-12 4h2m4 0h2m-8 3h2',
    library: 'M3 4h5v16H3zM8 6h5v14H8zM14 5l4-1 4 15-4 1z', send: 'm21 3-6 18-4-8-8-4ZM11 13 21 3',
    history: 'M3 10a9 9 0 1 1 2 8M3 5v5h5M12 7v5l3 2',
    up: 'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6', plus: 'M5 12h14M12 5v14',
    prev: 'm14 6-6 6 6 6', next: 'm9 6 6 6-6 6', go: 'M4 12h16m-7-7 7 7-7 7',
    search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
    article: 'M5 3h9l5 5v13H5ZM14 3v5h5M9 12h6m-6 4h5', video: 'M8 5v14l11-7Z', photos: 'M4 5h16v14H4ZM4 17l5-6 4 4 3-3 4 4M15 8h1',
    user: 'M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1M16 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z'
  };
  const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
  const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const btn = (key, label, style = 'button-secondary', attrs = '') =>
    `<button type="button" class="button ${style}" data-do="${key}" ${attrs}>${label}</button>`;
  const primary = (key, label, disabled = false) => btn(key, label, 'button-primary', disabled ? 'disabled' : '');
  const attr = id => `data-id="${esc(id)}"`;
  const link = (key, label, id = '') => btn(key, label, 'qs-link', attr(id));
  const count = n => `<span class="qs-num">${n.toLocaleString('zh-CN')}</span>`;
  const sub = s => `<span class="qs-sub">${esc(s)}</span>`;
  const structure = n => n ? ' · ' + n + ' 个分级标题' : '';
  const row = s => `<div class="qs-row">${s}</div>`;
  const pad = s => `<div class="qs-pad">${s}</div>`;
  const note = s => `<div class="qs-warn">${esc(s)}</div>`;
  const check = (key, label, on) => `<label class="qs-flag"><input type="checkbox" id="qs-${key}" ${on ? 'checked' : ''}>${label}</label>`;
  const logo = '<span class="qs-platform"><img alt="" src="../assets/platforms/baijiahao.png">百家号</span>';
  const badge = (key, cover) => `<span class="qs-badge">${cover ? thumb(cover) : icon(key)}</span>`;
  const thumb = id => `<img class="qs-cover-view" draggable="false" data-thumb="${esc(id)}" alt="封面">`;
  const status = (s, cls = '') => `<span class="qs-status ${cls}">${esc(s)}</span>`;
  const date = time => new Date(time).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const option = (id, text, current) => `<option value="${esc(id)}" ${id === current ? 'selected' : ''}>${esc(text)}</option>`;
  const empty = (s, help = '', extra = '') => `<div class="qs-empty">${badge(mode === 'library' ? kind : mode)}
    <h3>${esc(s)}</h3>${help ? sub(help) : ''}${extra}</div>`;
  const search = hint => `<div class="qs-search">${icon('search')}<input id="qs-query" type="search" value="${esc(query)}" maxlength="200"
    placeholder="${hint}" aria-label="${hint}"></div>`;
  const matches = (...values) => !query || values.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const byId = items => new Map(items.map(x => [x.id, x]));
  const fileTypes = { article: '.docx,.txt,.md,.markdown', photos: '.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp', video: '.mp4,.mov,.webm,.mkv,.avi,.m4v,.flv' };
  const pageSize = 15;
  let active = false, busy = false, historyToken = 0, lastProfiles = '';
  let mode = 'library', kind = 'article', step = 0, query = '', page = 0, folder = '', only = false;
  let library = new Map(), accounts = new Map(), rows = [], filtered = [];
  const picks = { article: new Set(), photos: new Set(), video: new Set() };
  const targets = new Set(), edits = new Map();
  let spread = 'round', overrides = {}, addTopics = false, preview;
  const preflight=window.qiyePreflight;
  const covers=window.createCoverTools({root,esc,btn,attr,link,sub,thumb,row,request,guarded,commit:changePool});
  let common=covers.fresh(), issueFilter='', skipped=new Set();
  let batch = '', modal, importKind, coverTarget, outstanding = 0;
  const chosen = () => step === 1 && mode === 'send' ? targets : picks[kind];
  const selectedArticles = () => [...picks.article].map(id => library.get(id));
  const thumbnails = new Map();
  const panel = window.createSchedulePanel({get,esc,row,btn,link,primary,attr,option,check,sub,pad,footer,
    openModal,request,notify,dialog,icon,search,listCalendar});
  let jobRows = new Map();

  function loadThumbnails() {
    for (const img of root.querySelectorAll('[data-thumb]:not([src])')) {
      const id = img.dataset.thumb;
      if (!thumbnails.has(id)) {
        if (thumbnails.size >= 60) thumbnails.delete(thumbnails.keys().next().value);
        thumbnails.set(id, request('thumbnail', id).catch(() => ''));
      }
      thumbnails.get(id).then(src => { if (src && img.isConnected) img.src = src; });
    }
  }
  function errorMessage(err) {
    const message = String(err.message || err).replace(/^Error invoking remote method .*?: (?:Error: )?/, '');
    if (dialog.open) get('errors').textContent = message;
    else {
      get('alert').hidden = false;
      get('alert').textContent = message;
      notify(message, 'error');
    }
  }
  async function guarded(fn) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    get('alert').hidden = true;
    if (dialog.open) get('errors').textContent = '';
    try { await fn(); } catch (err) { errorMessage(err); }
    finally { busy = false; root.removeAttribute('aria-busy'); }
  }
  function resetSearch() { query = ''; issueFilter=''; only = false; page = 0; folder = ''; }
  function resetBatch() {
    panel.reset();
    targets.clear(); edits.clear(); overrides = {}; common=covers.fresh(); skipped.clear(); addTopics = false; spread = 'round'; preview = null;
  }
  function updateCount(batches) {
    outstanding = batches.reduce((sum,b) => sum + b.total - b.sent - b.cancelled, 0);
    const indicator = get('outstanding');
    if (indicator) {
      indicator.hidden = outstanding === 0;
      indicator.textContent = String(outstanding);
    }
  }
  async function refresh() {
    const [media, profiles, data] = await Promise.all([request('list'), request('accounts'), request('batches')]);
    updateCount(data.batches);
    library = byId(media);
    accounts = byId(profiles);
    for (const set of Object.values(picks)) for (const id of set) if (!library.has(id)) set.delete(id);
    for (const id of targets) if (!accounts.has(id)) targets.delete(id);
    for (const [id, profileId] of Object.entries(overrides)) if (!targets.has(profileId)) delete overrides[id];
    if (targets.size < 2) spread = 'round';
  }
  function show(key, next = 0) {
    mode = key;
    step = next;
    if (key === 'send') kind = 'article';
    resetSearch();
    get('alert').hidden = true;
    pane.scrollTop = 0;
    draw();
  }
  function draw() {
    const pending = '<small id="qs-outstanding" title="未完成的任务" ' + (outstanding ? '' : 'hidden') + '>' + outstanding + '</small>';
    const nav = Object.keys(modes).map(key => btn('mode', icon(key) + modes[key] + (key === 'history' ? pending : ''), '',
      attr(key) + (mode === key ? ' aria-current="page"' : ''))).join('');
    const bar = steps.map((s, i) => `<span class="qs-step" ${i === step ? 'aria-current="step"' : ''}><i>${i + 1}</i>${s}</span>`).join(icon('next'));
    get('nav').innerHTML = `<div class="qs-modes">${nav}</div>` + (mode === 'send' ? `<div class="qs-row qs-steps">${bar}</div>` : '');
    historyToken++;
    if (mode === 'history') return void history().catch(errorMessage);
    get('filters').dataset.history = '';
    if (mode === 'calendar') {
      const token=historyToken;
      return void panel.calendar(()=>token===historyToken,query).catch(errorMessage);
    }
    if (step === 0) libraryPage();
    else if (step === 1) accountsPage();
    else if (step === 2) informationPage();
    else if (step === 3) {
      const ids=[...targets];
      panel.render(included().flatMap(({id},i)=>(spread==='all' ? ids : [overrides[id] || ids[i%ids.length]])
        .map(profileId=>({profileId,mediaId:id}))),spread);
    } else reviewPage();
    loadThumbnails();
  }
  function paging(total) {
    if (!total) return '';
    const last = Math.ceil(total / pageSize);
    const controls = last <= 1 ? '' : btn('previous', icon('prev') + '上一页', 'button-secondary', page ? '' : 'disabled') +
      `<span>${page + 1} / ${last}</span>` + btn('next', '下一页' + icon('next'), 'button-secondary', page + 1 < last ? '' : 'disabled');
    return `<div class="qs-pages">共 ${total.toLocaleString('zh-CN')} 条${row(controls)}</div>`;
  }
  function paginate(list, render, placeholder, selection = false) {
    filtered = list;
    page = Math.min(page, Math.max(0, Math.ceil(list.length / pageSize) - 1));
    rows = list.slice(page * pageSize, (page + 1) * pageSize);
    const selected = chosen();
    const picked = rows.filter(x => selected.has(x.id)).length;
    const bulk = selection && rows.length ? `<div class="qs-bulk">${row(check('page', '本页全选', picked === rows.length) +
      link('all', '选择全部 ' + list.length + ' 条结果'))}<span>已选 ${selected.size} 条 · 跨页保留</span></div>` : '';
    get('list').innerHTML = bulk + (rows.length ? rows.map(render).join('') : placeholder) + paging(list.length);
    if (get('page')) get('page').indeterminate = picked > 0 && picked < rows.length;
    loadThumbnails();
  }
  function selectable(item, desc, visual) {
    return `<label class="qs-item"><input type="checkbox" data-pick="${esc(item.id)}" ${chosen().has(item.id) ? 'checked' : ''}>
      ${visual}<span class="qs-copy"><span class="qs-name">${esc(item.name ?? item.title)}</span>${sub(desc)}</span></label>`;
  }
  function footer(summary, actions) {
    get('foot').innerHTML = `<div>${summary}</div>${row(actions)}`;
  }
  function libraryPage() {
    const list = [...library.values()];
    const media = list.filter(x => x.kind === kind);
    const tabs = Object.entries(kinds).map(([id, name]) => btn('kind', icon(id) + name +
      `<small>${list.filter(x => x.kind === id).length}</small>`, 'qs-tab', attr(id) + ` aria-pressed="${kind === id}"`)).join('');
    const intro = mode === 'library' ? row(tabs) : '<div><h2>选择文章</h2>' + sub('从文章库选择一篇或多篇，可跨页勾选。') + '</div>';
    const importText = { article: '导入 Word / 文本', photos: '导入一组图片', video: '导入视频' };
    get('head').innerHTML = pad(intro + row((kind === 'article' ? btn('new', icon('plus') + '写文章') : '') +
      primary('import', icon('up') + importText[kind])));
    const folders = [...new Set(media.map(x => x.folder))].sort();
    if (!folders.includes(folder)) folder = '';
    get('filters').innerHTML = `<div class="qs-row qs-tools">${search('搜索标题、话题、分组或编号')}
      <select id="qs-folder-filter" aria-label="按分组筛选">${option('', '全部分组', folder) + folders.map(x => option(x, x, folder)).join('')}</select>
      ${check('only', '只看已选', only)}</div>`;
    const selection = chosen();
    const hints = { article: '可批量导入 Word（.docx）、TXT 和 Markdown，每个文件生成一篇文章，保留 H1–H6 标题。', photos: '一次导入一组图片，按文件名排序，可添加标题、配文和话题。', video: '支持批量选择视频，每个文件独立入库。' };
    const blank = media.length ? empty('没有符合条件的素材', '', link('reset', '清空筛选')) : empty(kinds[kind] + '还没有素材', hints[kind], link(kind === 'article' ? 'new' : 'import', kind === 'article' ? '粘贴第一篇文章' : importText[kind]));
    paginate(media.filter(x => (!folder || folder === x.folder) && (!only || selection.has(x.id)) &&
      matches(x.id, x.title, ...x.topics, x.folder)), x => {
      const size = kind === 'article' ? x.characters + ' 字' + structure(x.headingCount) : kind === 'photos' ? x.fileCount + ' 张图片' : '视频文件';
      const desc = [x.id.slice(0,8), size, ...x.topics.map(t => '#' + t)].join('  ·  ');
      return `<div class="qs-entry">${selectable(x, desc, badge(kind, x.cover))}
        <small class="qs-file">${esc(x.folder)}</small><small class="qs-time">${date(x.updated)}</small>${link('edit', '编辑', x.id)}</div>`;
    }, blank, true);
    let summary = '已选 ' + count(selection.size) + ' 条' + (selection.size ? link('clear', '清空') : '');
    if (kind !== 'article') summary += sub('图片和视频仅保存本机文件路径，暂不支持自动发布。');
    const tools = mode === 'library' && selection.size ? link('move','移动分组') + btn('remove', '移除所选', 'qs-link qs-danger') : '';
    if (kind === 'article' && !selection.size) summary += sub('支持批量导入 .docx、.txt、.md，保留 H1–H6 标题。');
    footer(summary, tools + (kind !== 'article' ? '' : primary('accounts', (mode === 'library' ? '去发布' : '选择平台与账号') + icon('go'), !selection.size)));
  }

  function accountsPage() {
    get('head').innerHTML = pad('<div><h2>选择平台与账号</h2>' + sub('使用环境中当前登录的百家号。请确认环境名与登录账号一致，发布期间不要切换登录。') + '</div>' + logo);
    get('filters').innerHTML = `<div class="qs-row qs-tools">${search('搜索环境名、备注或编号')}${check('only','只看已选',only)}</div>`;
    paginate([...accounts.values()].filter(x => (!only || targets.has(x.id)) && matches(x.name, x.notes, x.id)), x =>
      `<div class="qs-entry">${selectable(x, [x.id.slice(0, 8), x.notes].filter(Boolean).join(' · '), badge('user'))}${logo}${link('open', '查看环境', x.id)}</div>`,
      accounts.size ? empty('没有匹配的环境', '', link('reset', '清空筛选')) :
        empty('还没有百家号环境', '请在环境中选择百家号预设并登录，再回到这里继续。', link('environments', '前往环境')), true);
    footer('已选 ' + count(picks.article.size) + ' 篇文章 · ' + count(targets.size) + ' 个账号' + (targets.size ? link('clear','清空账号') : ''),
      btn('back','上一步') + primary('information','检查必填信息' + icon('go'), !targets.size));
  }

  // Allocate before filtering and paging. Unchecking an exception or moving
  // a scheduled task must not advance the shared picture for another article.
  function preparedArticles() {
    const items=selectedArticles().map(x=>{
      const edit=edits.get(x.id);
      return edit ? {...x,...edit,coverMissing:edit.cover===x.cover && x.coverMissing,headingCount:edit.headings?.length ?? x.headingCount} : x;
    });
    const ids=[...targets];
    return covers.allocate(items,common).map((draft,i)=>{
      const audience=spread==='all'?ids:[overrides[draft.id]||ids[i%ids.length]];
      const required=audience.some(id=>accounts.get(id)?.requiresCover);
      const check=preflight.inspect(draft,{addTopics,required});
      return {...draft,...check};
    });
  }
  const included=()=>preparedArticles().filter(x=>!skipped.has(x.id));
  const issueTags=issues=>'<div class="cv-issues">'+issues.map(x=>status(x.label,x.warning?'qs-problem':'cv-error')).join('')+'</div>';
  function informationPage() {
    const articles=preparedArticles();
    const counts={all:0,issues:0,title:0,body:0,cover:0};
    for (const x of articles) {
      if (x.issues.length) counts.all++;
      counts.issues+=x.issues.length;
      for (const type of new Set(x.issues.map(i=>i.type))) counts[type]++;
    }
    const clean=articles.length-counts.all;
    const blocked=articles.filter(x=>x.blocked).length;
    const filters=[['','全部文章',articles.length],['all','只看异常',counts.all],['title','标题',counts.title],
      ['body','正文',counts.body],['cover','封面',counts.cover]];
    get('head').innerHTML=pad('<div><h2>核对百家号文章信息</h2>'+
      sub('标题 2–64 字，正文含话题最多 40,000 字。保留正文换行和 H1–H6 标题。')+'</div>'+
      row(status(clean+' 篇通过')+status(counts.all+' 篇需核对 · '+counts.issues+' 项问题',counts.all?'qs-problem':'qs-muted'))) +
      '<div class="qs-rule">'+covers.render(common,articles)+
      check('topics','在正文末尾追加已识别的 #话题# 文本（可选）',addTopics)+
      (counts.cover ? sub('缺图时仅支持无图发布的账号可继续。若平台要求封面，该账号将暂停并提示补图。'):'')+'</div>';
    get('filters').innerHTML=`<div class="qs-row qs-tools">${search('搜索标题、话题或编号')}
      ${row(filters.map(([key,name,n])=>btn('info-filter',name+' '+n,'cv-filter',
        attr(key)+' aria-pressed="'+(key===issueFilter)+'"')).join(''))}</div>`;
    const visible=articles.filter(x=>(!issueFilter || x.issues.some(t=>issueFilter==='all'||t.type===issueFilter)) &&
      matches(x.id,x.title,...x.topics));
    paginate(visible,x=>{
      const picture=x.coverMissing?'图片已失效':!x.cover?'未配图':x.slot==null?'独立封面':'批量封面 '+covers.number(x.slot);
      const meta=[x.titleSize+'/64 字',x.size+' 字正文'+structure(x.headingCount),picture,...x.topics.map(t=>'#'+t)];
      return `<div class="qs-entry cv-article">
        <div class="qs-item">${badge('article',x.coverMissing?'':x.cover)}
        <div class="qs-copy"><span class="qs-name">${esc(x.title)}</span>${sub(meta.join(' · '))}
        ${x.issues.length ? issueTags(x.issues):''}</div></div>
        ${x.issues.length?'':status(edits.has(x.id)?'已调整 · 通过':'校验通过')}
        <div class="qs-actions">${x.issues.some(t=>t.type==='cover')?link('cover-one','补封面',x.id):''}${link('tune','调整',x.id)}</div></div>`;
    },empty('没有符合条件的文章','可以切换异常类型或清空搜索条件。',link('reset','显示全部')));
    const hint=blocked?blocked+' 篇需先修改':counts.all?'可继续核对未配图文章':'全部文章已通过检查';
    footer('共 '+count(articles.length)+' 篇 · '+targets.size+' 个账号'+sub(hint),btn('back','上一步')+
      (counts.all && clean?btn('timeline-clean','仅排期通过项 '+clean+' 篇'):'')+
      primary('timeline','发布排期'+icon('go'),!!blocked||!articles.length));
  }
  async function makePreview(keepFilter = false) {
    const input = {
      articles: included().map(({ id, revision,cover,slot }) => ({ id,revision,edit:edits.get(id),batchCover:slot==null?'':cover })),
      accounts: [...targets], mode: spread, overrides, addTopics, schedule:panel.current()
    };
    preview = await request('preview', input);
    if (keepFilter) draw();
    else { panel.resetReview(); show('send', 4); }
  }
  function reviewPage() {
    const tasks = preview.tasks;
    const total = tasks.length;
    const used = new Set(tasks.map(x => x.profileId)).size;
    const duplicates = tasks.filter(x => x.duplicate).length;
    const timed = tasks[0]?.scheduledAt != null;
    const issues = tasks.filter(x=>x.issue).length;
    const bare = tasks.filter(x => !x.cover).length;
    const required = tasks.filter(x=>x.requiresCover).length;
    const pictures=byId(included());
    const assignment = targets.size > 1 ? `<select id="qs-spread" aria-label="分配方式">
       ${option('round','账号轮流发 · 每篇一次',spread)}${option('all','每个账号都发全部文章',spread)}</select>` : logo;
    const detail = spread === 'all' ? '每个账号都会发布相同的一组文章。请确认平台允许重复分发。' :
      '每篇仅投一个账号。可为单篇更换账号。' + (targets.size > used ? '另有 ' + (targets.size - used) + ' 个账号未分配到文章。' : '');
    get('head').innerHTML = pad('<div><h2>'+(timed?'核对平台定时 · 北京时间':'核对任务')+'</h2>' + sub(detail) + '</div>' + assignment) +
      (skipped.size?note('本次只排期校验通过的文章，已跳过 '+skipped.size+' 篇。'):'')+
      (bare||common.files.length?'<div class="qs-rule">'+
        (bare?sub(bare+' 条未配封面。'+(required?required+' 条需补图。':'账号仅支持单图或三图时会暂停。')):'')+
        (common.files.length?'<details class="cv-review"><summary>管理批量封面 · '+common.files.length+' 张</summary>':'')+
        covers.render(common,[...pictures.values()],'review')+(common.files.length?'</details>':'')+'</div>':'')+
      (duplicates ? note(duplicates + ' 条任务与同一账号的其他稿件重复。请更换账号或返回移除重复素材。') : '') +
      (issues ? note(issues+' 条时间需调整。请修改标记项或重新排期，平台定时需提前 1 小时至 7 天。'):'');
    get('filters').innerHTML = `<div class="qs-row qs-tools">${search('搜索文章、账号或编号')}${timed?panel.review(tasks):''}${check('only','只看异常',only)}</div>`;
    const visible=tasks.filter(t => (!only || t.duplicate || t.issue || !t.cover) && matches(t.mediaId, t.title, t.profileName, t.profileId));
    let previous='';
    paginate(timed ? panel.filter(visible) : visible, t => {
      const r=timed ? panel.reviewRow(t,previous) : {};
      previous=r.d;
      const problems=[];
      if (t.duplicate) problems.push({label:'重复任务'});
      if (t.issue) for (const label of t.issue.split(' · ')) problems.push({label});
      if (!t.cover) problems.push({label:t.requiresCover?'需要补图':'缺少封面',warning:!t.requiresCover});
      const slot=pictures.get(t.mediaId)?.slot;
      const picture=slot!=null?'单图 · 批量封面 '+covers.number(slot):t.cover?'独立单图':'无图';
      return `${r.heading||''}<div class="qs-entry cv-article">${r.tick||''}<div class="qs-item">${badge('article',t.coverId)}<div class="qs-copy"><span class="qs-name">${esc(t.title)}</span>
        ${sub(t.size + ' 字' + structure(t.headingCount) + ' · ' + picture + ' · 百家号 → ' + t.profileName + ' · ' + t.profileId.slice(0,8))}
        ${problems.length?issueTags(problems):''}</div></div>
        <div class="qs-actions">${r.actions||''}${link('inspect','看全文',t.mediaId)}
        ${spread === 'round' && targets.size > 1 ? link('assign','改账号',t.mediaId) : ''}</div></div>`;},
      empty('没有匹配的任务', '', link('reset','清空筛选')));
    if (timed) get('list').insertAdjacentHTML('afterbegin',panel.selection());
    footer('共 ' + count(total) + ' 条任务 · ' + used + ' 个账号' + sub(timed?'勾选只用于调时。确认后立即向百家号设置整批定时。':'确认后立即按整批执行，包含其他页和筛选外的任务。'),
      btn('back','上一步') + primary('confirm',icon('send') + (timed?'确认平台定时 ':'确认并自动发布 ') + total + ' 条',!!duplicates||!!issues||!!required));
  }

  const jobNames = { queued:'等待中', preparing:'准备中', submitting:'提交中', submitted:'已提交', verify:'待核实', blocked:'待处理', cancelled:'已取消' };
  const scheduledNames = { ...jobNames, queued:'待提交', preparing:'定时设置中', submitting:'定时提交中', scheduled:'已定时',
    published:'已发布', blocked:'定时失败' };
  function jobStatus(x) {
    const name = x.needsCover ? '缺封面' : (x.scheduledAt ? scheduledNames : jobNames)[x.state];
    return status(name, ['blocked','verify'].includes(x.state) ? 'qs-problem' :
      ['submitted','scheduled','published'].includes(x.state) ? '' : 'qs-muted');
  }
  const timeActions = x => x.scheduledAt && (x.state==='blocked' || x.state==='queued' && x.paused) ? link('retime','改时间',x.id) :
    x.state==='scheduled' ? link('sync-result','核对结果',x.id) : '';
  function listCalendar(data) {
    jobRows=byId(data);
    page=Math.min(page,Math.max(0,Math.ceil(data.length/pageSize)-1));
    get('cal-list').innerHTML=(data.slice(page*pageSize,(page+1)*pageSize).map(x=>
      `<div class="qs-entry"><div class="sc-clock">${timing.format(x.scheduledAt).slice(5).replace('T',' ')}</div>
        <div class="qs-copy"><span class="qs-name">${esc(x.title)}</span>${sub(x.profileName+' · '+x.profileId.slice(0,8))}</div>
        ${jobStatus(x)}<div class="qs-actions">${timeActions(x)}${link('open','查看账号',x.profileId)}${link('batch-detail','查看批次',x.batch)}</div></div>`
    ).join('') || empty('这段时间暂无排期','已确认的定时任务会显示在这里。')) + paging(data.length);
  }
  function historyRow(x) {
    const issue = ['blocked','verify'].includes(x.state);
    const account = x.profileName + ' · ' + x.profileId.slice(0,8) + (issue ? x.hasCover ? ' · 已配封面' : ' · 未配封面' : '');
    const next = x.needsCover ? link('repair','补封面',x.id) : link('retry','重试',x.id);
    const reason = x.needsCover ? '此账号需要封面，补图后可继续原任务。' : x.note;
    const tools = timeActions(x)+(issue ? link('collect','采集页面',x.profileId) + link('open','查看账号',x.profileId) + (x.state === 'blocked' ?
      next + link('skip','取消此条',x.id) : link('resolve','核实结果',x.id)) : x.scheduledAt ? link('open','查看账号',x.profileId) : '');
    const when = x.scheduledAt ? '平台定时 '+timing.format(x.scheduledAt).replace('T',' ')+' 北京时间' : '';
    return `<div class="qs-entry"><div class="qs-copy"><span class="qs-name">${esc(x.title)}</span>
      ${sub([when,account, x.receipt, reason].filter(Boolean).join(' · '))}${issue && x.hasReport ? link('report','查看诊断报告',x.id) : ''}</div>
      ${jobStatus(x)}
      ${tools ? '<div class="qs-actions">' + tools + '</div>' : ''}</div>`;
  }
  async function history() {
    const token = ++historyToken;
    const { batches, fault } = await request('batches');
    if (token !== historyToken) return;
    updateCount(batches);
    const current = batches.find(b => b.id === batch) || batches[0];
    if (!current) {
      get('head').innerHTML = get('filters').innerHTML = '';
      get('list').innerHTML = empty('暂无发布记录','确认发布后，可在这里查看每篇文章的提交结果。');
      return footer('还没有批次', primary('new-batch','新建发布'));
    }
    batch = current.id;
    const result = await request('jobs', { batch, page, search: query, problems: only });
    if (token !== historyToken) return;
    page = result.page;
    jobRows=byId(result.rows);
    const { sent, total, cancelled, blocked, uncertain, paused, running } = current;
    const left = total - sent - cancelled;
    const issues = blocked + uncertain;
    const phase = !left ? (cancelled ? '已结束' : current.timed ? '平台已接收' : '全部已提交') : paused ? '已暂停' : running ? '执行中' : issues ? '待处理' : '排队中';
    const picker = `<select id="qs-batches" aria-label="选择发布批次">${batches.map(b => option(b.id,
      date(b.created) + ' · ' + b.id.slice(0,6) + ' · ' + b.sent + '/' + b.total + (b.timed?' 定时':' 已提交') + (b.uncertain + b.blocked ? ' · 有异常' : ''), batch)).join('')}</select>`;
    get('head').innerHTML = pad(row('<h2>发布记录</h2>' + status(phase, issues ? 'qs-problem' : '')) + picker) +
      `<div class="qs-rule"><div class="qs-summary"><span>已提交 ${count(sent)} / ${total} 条</span><small>待处理 ${blocked} · 待核实 ${uncertain} · 已取消 ${cancelled}</small></div>
      <progress aria-label="已结束任务" max="${total}" value="${sent+cancelled}"></progress>
      ${current.timed ? sub('已定时 '+current.scheduled+' · 已发布 '+current.published+' · '+(left&&!paused?'暂停批次后可调整排队时间。':'')+'平台接收后独立执行，改期或撤销请前往百家号。'):''}
      ${sub(paused && issues ? '批次已暂停。处理异常后点「继续执行」恢复队列。待核实任务须先检查平台记录。' :
        issues ? '异常账号的后续任务已暂停，其他账号可继续。请先核实平台记录，再处理待核实任务。' :
        !left ? '已提交表示平台接收了稿件，审核及公开状态请以百家号为准。' :
          paused ? '继续后执行尚未提交的任务。' : '请保持栖页运行。若账号在其他批次有未解决的问题，请先处理该批次。')}</div>` + (fault ? note(fault) : '');
    if (!get('filters').querySelector('#qs-query') || get('filters').dataset.history !== batch) {
      get('filters').dataset.history = batch;
      get('filters').innerHTML = `<div class="qs-row qs-tools">${search('搜索标题或账号')}${check('only','只看异常',only)}</div>`;
    }
    get('list').innerHTML = (result.rows.map(historyRow).join('') || empty('没有符合条件的任务', '', link('reset','清空筛选'))) + paging(result.total);
    footer(logo + sub('批次 ' + batch.slice(0,8)), (left ? btn('cancel','取消未提交') +
      btn(paused ? 'resume' : 'pause', paused ? '继续执行' : '暂停批次') : '') + primary('new-batch', '新建发布'));
  }
  let historyTimer;
  api?.onStudioChanged?.(() => {
    if (!active) return;
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => {
      if (!active) return;
      if (mode === 'history') history().catch(errorMessage);
      else if (mode === 'calendar') draw();
      else request('batches').then(({batches}) => updateCount(batches)).catch(errorMessage);
    },100);
  });

  function openModal(title, content, buttons, data = {}) {
    modal = data;
    dialog.innerHTML = pad('<h2 id="qs-dialog-title">' + esc(title) + '</h2>' + btn('dismiss','关闭','qs-link')) +
      `<div class="qs-form">${content}</div><div class="qs-errors" id="qs-errors" role="alert"></div>
       <footer class="qs-pad">${buttons}</footer>`;
    dialog.showModal();
    loadThumbnails();
  }
  function coverControl() {
    get('editor-cover').innerHTML = (modal.item.cover ? thumb(modal.item.cover) + link('erase-cover','移除') : '<small>未指定封面</small>') +
      btn('cover-item', modal.item.cover ? '更换封面' : '添加封面') + '<small>JPG 或 PNG，最大 5 MB</small>';
    loadThumbnails();
  }
  function renderBody({body,headings = []}) {
    const levels = new Map(headings.map(h=>[h.line,h.level]));
    return body.split('\n').map((line,i)=>{
      const level = levels.get(i);
      const tag = Number.isInteger(level) && level >= 1 && level <= 6 ? 'h' + level : 'p';
      return '<' + tag + '>' + (line ? esc(line) : '<br>') + '</' + tag + '>';
    }).join('');
  }
  function articleEditor(x) {
    const tools = [0,1,2,3,4,5,6].map(n => btn('heading',n ? 'H' + n : '正文','qs-level',
      attr(n) + ' title="' + (n ? '设为 ' + n + ' 级标题' : '设为普通段落') + '" aria-pressed="false"')).join('');
    return `<div class="qs-field qs-full qs-writing">
      <div class="qs-summary"><label for="qs-body">文章正文</label>${link('preview-body','预览排版')}</div>
      <div id="qs-format" role="group" aria-label="段落格式">${tools}</div>
      <textarea id="qs-body" rows="9" maxlength="230000" placeholder="粘贴文章，选中一行或多行后设置标题层级。">${esc(bodySource(x))}</textarea>
      <article id="qs-preview" class="qs-body" hidden></article>
      <small id="qs-format-help">行首的 # 代表标题级别，发布时会转换为标题格式。</small></div>`;
  }
  function currentLevel() {
    const field = get('body');
    if (!field || !get('format')) return;
    const start = field.value.slice(0,field.selectionStart).lastIndexOf('\n') + 1;
    const level = field.value.slice(start).match(/^ {0,3}(#{1,6})[ \t]+/)?.[1].length || 0;
    for (const b of get('format').querySelectorAll('button')) {
      b.setAttribute('aria-pressed',String(Number(b.dataset.id) === level));
    }
  }
  function setHeading(level) {
    const field = get('body');
    const {value,selectionStart:a,selectionEnd:b} = field;
    const start = value.slice(0,a).lastIndexOf('\n') + 1;
    const next = value.indexOf('\n',b > a && value[b-1] === '\n' ? b-1 : b);
    const end = next === -1 ? value.length : next;
    const prefix = level ? '#'.repeat(level) + ' ' : '';
    const replacement = value.slice(start,end).split('\n').map(line => {
      if (!line.trim() && a !== b) return line;
      const plain = line.replace(/^ {0,3}#{1,6}[ \t]+/,'');
      return prefix + plain;
    }).join('\n');
    field.focus();
    field.setSelectionRange(start,end);
    // Use the native editing command so Ctrl+Z undoes one toolbar change.
    if (!document.execCommand('insertText',false,replacement)) field.setRangeText(replacement,start,end,'end');
    const caret = Math.max(start,Math.min(start+replacement.length,a+replacement.length-(end-start)));
    if (a === b) field.setSelectionRange(caret,caret);
    else field.setSelectionRange(start,start+replacement.length);
    if (start === 0) modal.keepHeadings = true;
    currentLevel();
  }
  function articleValue() {
    const source = get('body').value;
    return modal.item.id ? parseBody(source) : analyzeArticle(source,{
      title:get('title-input').value.trim() || undefined,keepHeadings:modal.keepHeadings
    });
  }
  function previewBody() {
    const preview = get('preview'), field = get('body');
    const show = preview.hidden;
    if (show) {
      const value = articleValue();
      preview.innerHTML = value.body ? renderBody(value) : sub('暂无正文');
      preview.style.height = (field.offsetHeight + get('format').offsetHeight + get('format-help').offsetHeight) + 'px';
      preview.scrollTop = 0;
    }
    preview.hidden = !show;
    field.hidden = get('format').hidden = get('format-help').hidden = show;
    dialog.querySelector('[data-do=preview-body]').textContent = show ? '返回编辑' : '预览排版';
    if (!show) field.focus();
  }
  async function edit(id, tune = false, item) {
    const original = item || (id ? await request('read', id) : { kind: 'article', title: '', folder, topics: [], body: '', files: [] });
    const x = tune ? { ...original, ...edits.get(id) } : original;
    const article = x.kind === 'article';
    const field = (key, label, value, placeholder, max, full = false) => `<label class="qs-field ${full ? 'qs-full' : ''}">
      ${article && key==='title-input'?'<span class="qs-summary">标题 <span id="qs-title-count" class="cv-count"></span></span>':label}<input id="qs-${key}" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="${max}"></label>`;
    const files = x.files.map((f, i) => `<div class="qs-summary"><small>${esc(f.path)}</small>
      ${id ? link('reveal','显示文件',i) : ''}</div>`).join('');
    const title = tune ? '仅调整本批文章' : id ? '编辑素材' : article ? '写文章' : '添加图文';
    const fields = field('title-input','标题',x.title,article && !id ? '留空自动提取' : '输入标题',article?150000:500,tune) +
      (tune ? '' : field('folder','素材分组',x.folder,'未分组',50)) +
      (article ? articleEditor(x) : `<label class="qs-field qs-full">${x.kind === 'photos' ? '配文' : '视频描述'}
        <textarea id="qs-body" rows="8" maxlength="150000" placeholder="选填">${esc(x.body)}</textarea></label>`) +
      field('tags','话题 · 可选，最多 5 个',x.topics.join('，'), '用逗号分隔',250,true) +
      (article ? '<div id="qs-editor-cover" class="qs-full qs-row"></div>' : '') +
      (files ? `<div class="qs-full">${files}</div>` : '') +
      (tune ? '<small class="qs-full">调整仅适用于本次任务，库内原稿保持不变。</small>' : '');
    openModal(title,fields,(tune && edits.has(id) ? link('inherit','恢复原稿') : '') +
      btn('dismiss','取消') + primary('save',tune ? '保存本次调整' : '保存到素材库'), { item: x, tune });
    if (article) {
      coverControl();
      const updateSize=()=>{
        const n=titleLength(get('title-input').value);
        const counter=get('title-count');
        const invalid=n<2 || n>TITLE_LIMIT;
        counter.classList.toggle('cv-error',invalid && (n>0 || !!id));
        counter.textContent=n+' / '+TITLE_LIMIT+(invalid && (n>0 || !!id)?' · 发布前请调整':'');
      };
      get('title-input').addEventListener('input',updateSize);
      updateSize();
      get('body').addEventListener('selectionchange',currentLevel);
      currentLevel();
    }
    get(!id && article ? 'body' : 'title-input').focus();
  }
  async function saveEdit() {
    const x = modal.item;
    const body = get('body').value.trim();
    const title = get('title-input').value.trim();
    const tags = get('tags').value.trim();
    const extracted = x.kind === 'article' ? articleValue() : null;
    const draft = { title: title || extracted?.title || '', body: extracted?.body ?? body, cover: x.cover || '',
      headings: extracted?.headings || [], topics: tags ? normalizeTopics(tags) : extracted?.topics || [] };
    if (!draft.title || (!draft.body && x.kind === 'article')) throw new Error('请填写标题和正文。');
    if (modal.tune) edits.set(x.id, draft);
    else {
      const next = { ...x, ...draft, folder: get('folder').value.trim() };
      const [id] = await request('save', [next]);
      edits.delete(id);
      if (mode === 'send' && !x.id) picks.article.add(id);
      await refresh();
      if (!x.id) resetSearch();
    }
    dialog.close();
    draw();
  }
  async function importFiles(files) {
    if (!files.length) return;
    if (files.length > 2000) throw new Error('一次最多导入 2,000 份素材。');
    const group = folder;
    const kind = importKind;
    const items = [];
    let objects = false, deep = false;
    const failures=[], attention=[];
    if (kind === 'article') {
      let total=0, fileSize=0;
      for (const file of files) {
        try {
          const word=/\.docx$/i.test(file.name);
          if (/\.doc$/i.test(file.name)) throw new Error('请先将旧版 .doc 另存为 .docx。');
          if (!word && !/\.(txt|md|markdown)$/i.test(file.name)) throw new Error('不支持该文件格式。');
          if (file.size>(word?20:2)*1024*1024) throw new Error(word?'Word 文件最大 20 MB。':'文本文件最大 2 MB。');
          if (fileSize+file.size>64*1024*1024) throw new Error('超过本批 64 MB 限制，请另行导入。');
          fileSize+=file.size;
          const buf=await file.arrayBuffer(), bytes=new Uint8Array(buf);
          let article;
          if (word) article=await request('word',{filename:file.name,bytes});
          else {
            const charset = bytes[0]===255 && bytes[1]===254?'utf-16le':bytes[0]===254 && bytes[1]===255?'utf-16be':'utf-8';
            let source;
            try { source=new TextDecoder(charset,{fatal:true}).decode(buf); }
            catch { source=new TextDecoder('gb18030',{fatal:true}).decode(buf); }
            article=analyzeArticle(source,{filename:file.name});
          }
          if (!article.title?.trim() || article.title.length>150000 || /[\r\n\0]/.test(article.title)) throw new Error('未找到可用的单行标题。');
          if (!article.body?.trim() || article.body.includes('\0')) throw new Error('没有可用正文。');
          if (article.body.length>150000 || (article.headings?.length||0)>10000) throw new Error('正文或标题层级过多，请拆分文档。');
          const size=article.body.length+article.title.length+(article.headings?.length||0)*24;
          if (total+size>64000000) throw new Error('解压后内容总量超限，请另行导入。');
          total+=size;
          const check=preflight.inspect(article);
          if (check.blocked) {
            const details=check.issues.filter(i=>!i.warning).map(i=>i.label).join('、');
            attention.push([file.name,details+(word && check.titleSize>TITLE_LIMIT?'。已保留正文中的首段，请核对后编辑。':'')]);
          }
          objects ||= article.objects;
          deep ||= article.deep;
          items.push({...article,kind,folder:group});
        } catch (err) {
          failures.push([file.name,err.message.replace(/^Error invoking remote method .*?: (?:Error: )?/,'')]);
        }
      }
    } else {
      const media = files.sort((a,b) => a.name.localeCompare(b.name,'zh-CN',{numeric:true})).map(f => {
        const path = api.filePath(f);
        if (!path) throw new Error('未能读取文件路径，请从本机选择。');
        return { path, size:f.size };
      });
      const item = i => ({ kind, folder: group, title: files[i].name.replace(/\.[^.]+$/, ''), body:'', topics:[],
        files: kind === 'photos' ? media : [media[i]] });
      if (kind === 'photos') {
        if (media.length > 200) throw new Error('每组最多 200 张图片。');
        return edit(null,false,item(0));
      }
      items.push(...media.map((_, i) => item(i)));
    }
    const ids = items.length ? await request('save',items) : [];
    if (mode === 'send' && kind === 'article') ids.forEach(id => picks.article.add(id));
    await refresh();
    resetSearch();
    draw();
    const warnings = [objects && '文档中的图片或嵌入对象未导入。',deep && '七至九级标题已按 H6 导入。'].filter(Boolean);
    if (warnings.length) {
      get('alert').hidden = false;
      get('alert').textContent = warnings.join('') + '请在发布前预览排版。';
    }
    if (failures.length || attention.length) {
      const section=(label,list)=>list.length?'<div class="qs-full cv-report"><h3>'+label+' · '+list.length+' 份</h3>'+
        list.map(([name,why])=>'<div><strong>'+esc(name)+'</strong>'+sub(why)+'</div>').join('')+'</div>':'';
      openModal('已导入 '+ids.length+' 份，未导入 '+failures.length+' 份',
        section('未导入',failures)+section('已入库，发布前需调整',attention)+
        (warnings.length?'<div class="qs-full">'+sub(warnings.join(''))+'</div>':''),
        primary('dismiss','知道了'));
    } else notify('已导入 ' + ids.length + ' 条素材。' + warnings.join(''));
  }

  function options(text = '') {
    const matches = [...targets].map(id => accounts.get(id)).filter(p =>
      [p.name, p.notes, p.id].join(' ').toLowerCase().includes(text.trim().toLowerCase()));
    get('options').innerHTML = matches.slice(0,100).map(p => btn('choose',esc(p.name) + ' · ' + p.id.slice(0,8),
      '', attr(p.id) + ` aria-pressed="${p.id === modal.profileId}"`)).join('') +
      (matches.length > 100 ? sub('仅显示前 100 个账号，请搜索缩小范围。') : !matches.length ? sub('未找到账号') : '');
  }
  function decide(title, info, buttons, id) {
    openModal(title, `<p class="qs-full">${esc(info)}</p>`, btn('dismiss','返回') + buttons, { batch, id: Number(id) });
  }
  function collectorAccounts() {
    const q = get('collector-search').value.trim().toLowerCase();
    const profiles = [...accounts.values()].filter(p => [p.name,p.notes,p.id].join(' ').toLowerCase().includes(q));
    get('options').innerHTML = profiles.slice(0,100).map(p => btn('collect',
      logo + esc(p.name) + ' · ' + p.id.slice(0,8), '', attr(p.id))).join('') +
      (profiles.length > 100 ? sub('仅显示前 100 个环境，请输入名称缩小范围。') : !profiles.length ? sub('没有匹配的环境。') : '');
  }
  async function openReport(id) {
    const report = await request('report',Number(id));
    const steps = { navigation:'进入页面', prepare:'准备稿件', submit:'等待平台回执' };
    const stages = {
      'find-schedule':'未找到平台定时入口','open-schedule':'打开平台定时弹窗','set-schedule':'选择定时日期和时间',
      'verify-schedule':'核对平台时间','confirm-schedule':'提交定时任务','schedule-receipt':'等待平台定时回执',
      'existing-draft':'已有稿件保护，未提交', 'cover-required':'此页面要求封面，未提交',
      'check-headings':'正文或标题层级与核对稿不一致', 'fill-title':'填写标题', 'fill-body':'填写正文', 'check-cover':'核对封面模式',
      'open-cover':'打开封面弹窗','upload-cover':'等待封面上传','check-cover-preview':'等待裁剪预览',
      'check-cover-confirm':'等待单图确认按钮','confirm-cover':'等待封面回显','check-publish':'核对发布条件'
    };
    const location = stages[report.actions?.at(-1)?.step] || report.page?.message || '页面跳转或无法读取';
    const field = {empty:'空白',spacing:'仅空白符',placeholder:'占位提示',text:'已有文字',media:'媒体或链接',matches:'与本次稿件相同'};
    const draft = report.draft;
    openModal('百家号任务诊断', '<div class="qs-full"><strong>' + esc(steps[report.phase]) + ' · ' + esc(location) + '</strong>' +
      (report.editorAttempt === 2 ? sub('首次新建时发现旧稿，已另开一个新建页。以下为第二次检查结果。') : '') +
      (draft ? sub('稿件检查结果　标题 ' + field[draft.title] + ' · 正文 ' + field[draft.body] + ' · ' +
        (draft.cover ? '页面已有封面' : report.suppliedCover ? '任务已配封面' : '任务未配封面')) : '') +
      sub('以下是失败当时的后台页面结构和脚本步骤。可直接导出，无需重试发布。') +
      '</div><textarea id="qs-report" class="qs-full" readonly aria-label="任务诊断报告" rows="12"></textarea>',
      btn('copy-report','复制报告') + primary('export-report','导出 JSON'), { reportId:Number(id) });
    get('report').value = JSON.stringify(report,null,2);
  }
  async function changeJob(action, id, targetBatch = batch) {
    await request('control', { action, batch: targetBatch, id: Number(id) });
    if (dialog.open) dialog.close();
    if (mode==='calendar') draw();
    else await history();
  }
  function repairView() {
    const {plan,pool}=modal;
    const all=!!get('repair-all')?.checked;
    const articles=all?plan.articles:[{title:plan.title,id:plan.mediaId}];
    const allocated=covers.allocate(articles,pool);
    const ready=allocated.every(x=>x.cover);
    const pages=Math.ceil(allocated.length/pageSize);
    const current=modal.coverPage=Math.min(modal.coverPage||0,pages-1);
    const visible=allocated.slice(current*pageSize,(current+1)*pageSize);
    const controls=pages<=1?'':row(btn('repair-page','上一页','button-secondary',attr(current-1)+(current?'':' disabled'))+
      sub((current+1)+' / '+pages)+btn('repair-page','下一页','button-secondary',attr(current+1)+(current+1<pages?'':' disabled')));
    get('repair-cover').innerHTML=covers.render(pool,allocated,'repair')+
      (pool.files.length?'<div class="cv-preview">'+visible.map(x=>`<div class="qs-item">
        ${badge('article',x.cover)}<div class="qs-copy">${esc(x.title)}${sub(x.cover?'封面 '+covers.number(x.slot):'待补图')}</div></div>`).join('')+'</div>'+controls:'');
    dialog.querySelector('[data-do=apply-cover]').disabled=!ready;
    loadThumbnails();
  }
  async function repairCover(id) {
    const plan=await request('coverPlan',{batch,id:Number(id)});
    openModal('补充发布封面',
      '<div class="qs-full qs-copy"><strong>'+esc(plan.title)+'</strong>'+sub('百家号 · '+plan.profileName+' · '+plan.profileId.slice(0,8))+'</div>'+
      (plan.total>1?'<div class="qs-full">'+check('repair-all','批量补图 · 本批 '+plan.articles.length+' 篇文章，共 '+plan.total+' 条任务',false)+
        sub('按原选文顺序分配。同篇多账号使用同一张图，保留已有封面，跳过其他异常和已提交的任务。')+'</div>':'')+
      '<div class="qs-full" id="qs-repair-cover"></div>'+
      '<div class="qs-full">'+sub(plan.paused?'批次已暂停。补图后点「继续执行」才会发布。':'确认后自动重试所选任务，并继续执行该账号的队列。')+'</div>',
      btn('dismiss','取消')+primary('apply-cover',plan.paused?'确认补图并排队':'确认补图并重试',true),{plan,pool:covers.fresh()});
    repairView();
  }
  async function applyCover() {
    const {plan,pool}=modal;
    const all=!!get('repair-all')?.checked;
    await request('control',{action:'add-cover',batch:plan.batch,id:plan.id,token:all?plan.token:plan.singleToken,
      coverSet:covers.pack(pool),all});
    dialog.close();
    notify('已为 '+(all?plan.total:1)+' 条任务补图。'+(plan.paused?'请点「继续执行」恢复队列。':'已加入发布队列。'));
    await history();
  }
  async function changePool(transform) {
    const repair=dialog.open && modal?.plan;
    const original=repair?modal.pool:common;
    const container=repair?get('repair-cover'):get('head');
    const scroll=container.querySelector('.cv-images')?.scrollTop||0;
    const next=await transform(original);
    if (repair) {
      if (!dialog.open || modal?.plan!==repair) return;
      modal.pool=next;
      repairView();
    } else {
      common=next;
      if (step===4) {
        try { await makePreview(true); }
        catch (error) { common=original; throw error; }
        const details=container.querySelector('.cv-review');
        if (details) details.open=true;
      } else draw();
    }
    const strip=container.querySelector('.cv-images');
    if (strip) strip.scrollTop=scroll;
  }
  async function selectCovers(files) {
    if (!files.length || !coverTarget) return;
    const {key,id}=coverTarget;
    coverTarget=null;
    if (key==='cover-item' || key==='cover-one') {
      const [pic]=await covers.upload(files);
      if (key==='cover-item') {modal.item.cover=pic.id;coverControl();return;}
      edits.set(id,{...edits.get(id),cover:pic.id});
      draw();
      return;
    }
    await changePool(pool=>covers.add(pool,files,key==='cv-replace'?id:null));
  }
  async function click(key, id) {
    if (key.startsWith('cal-')) { panel.calendarAction(key,id); page=0; draw(); return; }
    if (key.startsWith('sc-')) {
      if (step===3) return panel.ruleAction(key,id);
      if (step===4 && key!=='sc-replan') return panel.reviewAction(key,id,makePreview,draw);
      if (step===4) { await panel.refresh(); show('send',3); }
      return;
    }
    switch (key) {
      case 'batch-detail': batch=id; show('history'); break;
      case 'retime': {
        const t=jobRows.get(Number(id));
        if (!t) throw new Error('请刷新任务。');
        openModal('修改平台定时时间','<div class="qs-full"><strong>'+esc(t.title)+'</strong>'+sub(t.profileName+' · 北京时间')+'</div>'+
          `<label class="qs-field qs-full">新时间<input id="qs-retime" type="datetime-local" value="${timing.format(t.scheduledAt)}"></label>`+
          '<div class="qs-full">'+sub('仅修改尚未提交的时间。失败任务需要单独重试。')+'</div>',
          btn('dismiss','取消')+primary('save-retime','保存时间'),{...t,batch:t.batch||batch});
        break;
      }
      case 'save-retime':
        await request('control',{action:'retime',id:modal.id,batch:modal.batch,expected:modal.scheduledAt,time:get('retime').value});
        dialog.close(); draw(); break;
      case 'sync-result': {
        const t=jobRows.get(Number(id));
        openModal('核对定时结果','<div class="qs-full"><strong>'+esc(t.title)+'</strong>'+
          sub(t.profileName+' · '+timing.format(t.scheduledAt).replace('T',' '))+
          sub('请先核对百家号作品记录。这里只更新栖页记录，不会向平台发送取消或发布请求。')+'</div>',
          btn('dismiss','返回')+btn('withdrawn','已核实平台已取消')+primary('published','已核实作品已发布'),{id:t.id,batch:t.batch||batch});
        break;
      }
      case 'published': case 'withdrawn': return changeJob(key,modal.id,modal.batch);
      case 'collector':
        await refresh();
        openModal('百家号页面采集器',
          '<div class="qs-full">请选择出现问题的账号环境。采集器将单独打开文章页，不会执行发布任务。' +
          sub('可以直接生成页面报告，也可先记录标题、正文、封面等操作。不采集账号名称、登录凭据或输入内容。') +
          '</div><input class="qs-full" id="qs-collector-search" type="search" placeholder="搜索环境名称、备注或编号" aria-label="搜索百家号环境"><div class="qs-full" id="qs-options"></div>',
          btn('dismiss','取消'));
        collectorAccounts();
        get('collector-search').focus();
        break;
      case 'collect':
        await request('collect',id);
        if (dialog.open) dialog.close();
        break;
      case 'report': return openReport(id);
      case 'copy-report':
        await request('copyReport',modal.reportId);
        notify('已复制诊断报告。');
        break;
      case 'export-report':
        if (await request('exportReport',modal.reportId)) {
          if (dialog.open) dialog.close();
          notify('已保存诊断报告。');
        }
        break;
      case 'mode':
        if (mode !== id) { await refresh(); show(id); }
        break;
      case 'kind': kind = id; resetSearch(); draw(); break;
      case 'new-batch': await refresh(); show('send'); break;
      case 'reset': resetSearch(); get('filters').dataset.history = ''; draw(); break;
      case 'previous': case 'next':
        page += key === 'next' ? 1 : -1;
        pane.scrollTop = 0;
        draw();
        break;
      case 'new': case 'edit': case 'tune': return edit(id, key === 'tune');
      case 'heading': return setHeading(Number(id));
      case 'preview-body': return previewBody();
      case 'import':
        importKind = kind;
        get('import').accept = fileTypes[kind];
        get('import').value = '';
        get('import').click();
        break;
      case 'repair': return repairCover(id);
      case 'apply-cover': return applyCover();
      case 'repair-page': modal.coverPage=Number(id); return repairView();
      case 'cv-remove': case 'cv-sort': case 'cv-mode': case 'cv-clear':
        return changePool(pool=>covers.modify(pool,key,id));
      case 'cover-item': case 'cover-one': case 'cover-default': case 'cover-repair': case 'cv-more': case 'cv-replace':
        coverTarget = {key,id};
        get('cover').multiple = !['cover-item','cover-one','cv-replace'].includes(key);
        get('cover').value = '';
        get('cover').click();
        break;
      case 'erase-cover': modal.item.cover = ''; coverControl(); break;
      case 'info-filter': issueFilter=id; page=0; draw(); break;
      case 'reveal': return request('reveal', { id:modal.item.id, index:Number(id) });
      case 'dismiss': dialog.close(); break;
      case 'save': return saveEdit();
      case 'inherit': edits.delete(modal.item.id); dialog.close(); draw(); break;
      case 'move':
        openModal('移动 ' + chosen().size + ' 条素材',
          '<label class="qs-field qs-full">目标分组<input id="qs-move-folder" maxlength="50" placeholder="输入已有分组或新名称，留空移至未分组"></label>',
          btn('dismiss','取消') + primary('move-files','确认移动'));
        get('move-folder').focus();
        break;
      case 'move-files':
        await request('regroup',{ ids:[...chosen()],folder:get('move-folder').value.trim() });
        dialog.close();
        await refresh(); resetSearch(); draw();
        break;
      case 'remove':
        decide('从素材库移除所选内容？','将移除 ' + chosen().size + ' 条素材。原始文件和已确认的发布任务会保留。',
          btn('delete','确认移除','button-secondary qs-danger'));
        break;
      case 'delete':
        await request('remove',[...chosen()]);
        for (const id of chosen()) edits.delete(id);
        chosen().clear();
        dialog.close();
        await refresh(); resetSearch(); draw();
        break;
      case 'all': for (const x of filtered) chosen().add(x.id); draw(); break;
      case 'clear':
        chosen().clear(); only = false;
        if (step === 1) { overrides = {}; spread = 'round'; }
        else if (kind === 'article') resetBatch();
        draw();
        break;
      case 'open': return action('openProfile',id);
      case 'environments': return action('showOverview','environment');
      case 'accounts': await refresh(); if (picks.article.size) show('send',1); break;
      case 'information': show('send',2); break;
      case 'timeline-clean': case 'timeline': {
        const all=preparedArticles();
        const clean=key==='timeline-clean';
        if (!all.length || !clean && all.some(x=>x.blocked)) return;
        skipped=new Set(clean?all.filter(x=>x.issues.length).map(x=>x.id):[]);
        if (skipped.size===all.length) return;
        await panel.refresh(); show('send',3); break;
      }
      case 'back': show('send',step - 1); break;
      case 'review': return makePreview();
      case 'inspect': {
        const draft = await request('review',{ id:preview.id,mediaId:id });
        openModal(draft.title,(draft.cover ? thumb(draft.cover) : '') + `<article class="qs-body qs-full">${renderBody(draft)}</article>`,btn('dismiss','返回核对'));
        break;
      }
      case 'assign': {
        const task = preview.tasks.find(t => t.mediaId === id);
        openModal('更换目标账号',`<input class="qs-full" type="search" id="qs-find" aria-label="搜索账号" placeholder="搜索账号名称、备注或编号">
          <div id="qs-options" class="qs-full"></div>`,link('restore-assignment','恢复轮流分配'),task);
        options();
        get('find').focus();
        break;
      }
      case 'choose': case 'restore-assignment': {
        const before = overrides;
        overrides = { ...before };
        if (key === 'choose') overrides[modal.mediaId] = id;
        else delete overrides[modal.mediaId];
        try { await makePreview(true); dialog.close(); }
        catch (err) { overrides = before; throw err; }
        break;
      }
      case 'confirm':
        if (step !== 4 || mode !== 'send' || !preview || preview.tasks.some(t => t.duplicate || t.issue || t.requiresCover)) break;
        batch = await request('confirm', preview.id);
        for (const id of picks.article) if (!skipped.has(id)) picks.article.delete(id);
        { const pending=[...edits].filter(([id])=>skipped.has(id));
          resetBatch();
          for (const [id,value] of pending) edits.set(id,value);
        }
        get('filters').innerHTML = get('head').innerHTML = get('foot').innerHTML = '';
        get('list').innerHTML = empty('正在读取任务进度…');
        show('history');
        break;
      case 'pause': case 'resume': case 'retry': case 'skip': return changeJob(key,id);
      case 'cancel':
        decide('取消未提交的任务？','整批尚未提交的任务都会取消。已发出的提交请求无法撤回，待核实的任务仍会保留。',
          btn('stop-batch','取消未提交','button-secondary qs-danger'));
        break;
      case 'resolve':
        decide('核实百家号提交结果','请先查看该账号的作品记录。仅在明确没有提交时，才能取消这条任务并重新分配。',
          btn('discard','已核实未提交，取消此条') + primary('acknowledge',jobRows.get(Number(id))?.scheduledAt?'已核实平台定时及时间':'已核实已提交'), id);
        break;
      case 'stop-batch': case 'discard': case 'acknowledge':
        return changeJob(key === 'stop-batch' ? 'cancel' : key, modal.id, modal.batch);
    }
  }

  function setPicked(id, on) {
    const set = chosen();
    if (on) set.add(id);
    else {
      set.delete(id);
      if (set === targets) {
        for (const [media, profile] of Object.entries(overrides)) if (profile === id) delete overrides[media];
        if (targets.size < 2) spread = 'round';
      } else if (set === picks.article) {
        delete overrides[id];
        edits.delete(id);
        if (set.size === 0) resetBatch();
      }
    }
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-do]');
    if (button && !button.disabled) guarded(() => click(button.dataset.do,button.dataset.id));
  });
  root.addEventListener('input', event => {
    const target = event.target;
    if (target.dataset.rule && !dialog.open) return panel.readField(target);
    if (target.id === 'qs-collector-search') return collectorAccounts();
    if (target.id === 'qs-find') return options(target.value);
    if (target.id !== 'qs-query' || busy) return;
    query = target.value;
    const cursor = target.selectionStart;
    page = 0;
    if (mode === 'history') return void history().catch(errorMessage);
    if (mode === 'calendar') {
      const token=++historyToken;
      return void panel.calendar(()=>historyToken===token,query).then(()=>{
        if (historyToken===token) { get('query').focus({preventScroll:true}); get('query').setSelectionRange(cursor,cursor); }
      }).catch(errorMessage);
    }
    draw();
    get('query').focus({preventScroll:true});
    get('query').setSelectionRange(cursor, cursor);
  });
  root.addEventListener('change', event => {
    const field = event.target;
    guarded(async () => {
      if (mode==='calendar' && field.id==='sc-cal-account') { panel.calendarAction('cal-account',field.value); page=0; draw(); return; }
      if (mode==='send' && step===3 && !dialog.open && panel.change(field)) return;
      if (mode==='send' && step===4) {
        const event=panel.reviewChange(field);
        if (event) { if (event==='filter') page=0; draw(); return; }
      }
      if (field.dataset.pick) setPicked(field.dataset.pick, field.checked);
      else switch (field.id) {
        case 'qs-only': only = field.checked; page = 0; break;
        case 'qs-page': for (const x of rows) setPicked(x.id, field.checked); break;
        case 'qs-folder-filter': folder = field.value; page = 0; break;
        case 'qs-import': return importFiles([...field.files]);
        case 'qs-cover': return selectCovers([...field.files]);
        case 'qs-repair-all': return repairView();
        case 'qs-topics': addTopics = field.checked; break;
        case 'qs-spread': {
          const previous = spread;
          spread = field.value;
          try { return await makePreview(); }
          catch (error) { spread = previous; draw(); throw error; }
        }
        case 'qs-batches': batch = field.value; resetSearch(); break;
        default: return;
      }
      draw();
    });
  });

  return {
    render(currentPage, profiles) {
      if (currentPage !== 'publishing') { active = false; historyToken++; return; }
      const signature = JSON.stringify(profiles.map(p => [p.id,p.name,p.notes]));
      if (active && lastProfiles === signature) return;
      active = true;
      lastProfiles = signature;
      guarded(async () => {
        await refresh();
        if (mode === 'send' && step >= 2 && !targets.size) show('send',1);
        else if (mode === 'send' && step === 4) {
          // Returning from an environment must not silently change a reviewed assignment.
          preview = null;
          show('send',2);
        } else draw();
      });
    }
  };
};
