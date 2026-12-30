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
  const steps = ['选择素材', '选择账号', '文章信息', '发布排期', '确认发布'];
  const timing = window.qiyeSchedule;
  const icons = {
    check:'m5 12 4 4L19 6', trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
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
  const {platforms}=window.qiyePreflight;
  const platformName=id=>id==='mixed'?'百家号 + 今日头条':platforms[id]?.name || '发布平台';
  const logo=id=>'<span class="qs-platform"><img alt="" src="../assets/platforms/'+esc(id)+'.png">'+platformName(id)+'</span>';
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
  const picks = { library:new Set(), article: new Set(), photos: new Set(), video: new Set() };
  const targets = new Set(), edits = new Map();
  let spread = 'round', overrides = {}, addTopics = false, ai = {}, preview, explicitSpread=false;
  let platform='baijiahao';
  const declaration = plan => {
    if (plan.platform==='mixed') return Object.keys(platforms).filter(id=>plan[id+'AI']!=null)
      .map(id=>platformName(id)+' AI 声明'+(plan[id+'AI']?'已开启':'未开启')).join(' · ');
    const choice=plan[plan.platform+'AI'];
    return choice==null ? '' : choice ? 'AI 声明已开启' : 'AI 声明未开启';
  };
  const preflight=window.qiyePreflight;
  const covers=window.createCoverTools({root,esc,btn,attr,link,sub,thumb,row,request,guarded,commit:changePool});
  let common=covers.fresh(), issueFilter='', skipped=new Set();
  let batch = '', modal, importKind, coverTarget, outstanding = 0;
  const chosen = () => step === 1 && mode === 'send' ? targets : mode==='library' && kind==='article' ? picks.library : picks[kind];
  const selectedArticles = () => [...picks.article].map(id => library.get(id));
  const thumbnails = new Map();
  const panel = window.createSchedulePanel({get,esc,row,btn,link,primary,attr,option,check,sub,pad,footer,
    openModal,request,notify,dialog,icon,search,listCalendar,platformName});
  let jobRows = new Map(), batchRows = new Map(), historyView;
  let removed=new Set(), approved=new Set(), deferred=new Set(), reviewFilter='', lastRemoval=[];
  const plans=window.createPlanViews({get,esc,option,sub,pad,btn,primary,link,attr,check,row,count,icon,dialog,
    openModal,footer,empty,paginate,badge,loadThumbnails,search,date,status,platformName,
    selected:selectedArticles,items:()=>[...library.values()].filter(x=>x.kind==='article'),
    apply:selection=>{
      for (const id of picks.article) if (!selection.has(id)) setPicked(id,false);
      picks.article=new Set(selection);
      page=0; draw();
    },
    go:id=>{
      historyView={page,query,only,scroll:pane.scrollTop};
      batch=id;show('history');
    }
  });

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
  const accountsFor = id => [...accounts.values()].filter(p=>p.platform===id);
  const selectedAccounts=()=>[...targets].map(id=>accounts.get(id)).filter(Boolean);
  const selectedPlatforms=()=>[...new Set(selectedAccounts().map(p=>p.platform))];
  const distribution=()=>preflight.distribute(selectedAccounts(),spread,overrides);
  function syncSpread() {
    const mixed=selectedPlatforms().length>1;
    if (targets.size<2 || (spread==='platform' && !mixed)) explicitSpread=false;
    const next=explicitSpread ? spread : mixed?'platform':'round';
    if (spread!==next) overrides={};
    spread=next;
  }
  function spreadMenu() {
    if (targets.size<2) return '';
    const mixed=selectedPlatforms().length>1;
    return '<select id="qs-spread" aria-label="分配方式">'+
      (mixed?option('platform','每个平台各发一次，平台内轮流',spread):'')+
      option('round',mixed?'每篇只发一次，跨平台轮流':'轮流分配',spread)+
      option('all','每个账号发全部文章',spread)+'</select>';
  }
  function resetDestination(id) {
    platform=id; ai={}; explicitSpread=false; preview=null; overrides={}; spread='round';
    targets.clear(); panel.reset(); removed.clear(); approved.clear(); deferred.clear();
    lastRemoval=[]; reviewFilter=''; skipped.clear();
  }
  function resetBatch() {
    resetDestination('baijiahao');
    plans.reset(); edits.clear(); common=covers.fresh(); addTopics=false;
  }
  function updateCount(batches) {
    outstanding = batches.filter(b=>b.queued+b.running>0).length;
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
    const previous=accounts;
    accounts = byId(profiles);
    for (const set of Object.values(picks)) for (const id of set) if (!library.has(id)) set.delete(id);
    for (const id of targets) if (!accounts.has(id) || accounts.get(id).platform!==previous.get(id)?.platform) targets.delete(id);
    for (const [id, profileId] of Object.entries(overrides)) if (!targets.has(profileId)) delete overrides[id];
    syncSpread();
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
    const pending = '<small id="qs-outstanding" title="排队及执行中的计划" ' + (outstanding ? '' : 'hidden') + '>' + outstanding + '</small>';
    const nav = Object.keys(modes).map(key => btn('mode', icon(key) + modes[key] + (key === 'history' ? pending : ''), '',
      attr(key) + (mode === key ? ' aria-current="page"' : ''))).join('');
    const path=[0,1,2,3,4];
    const bar = path.map((i,index)=>i<step ? btn('to-step','<i>'+icon('check')+'</i>'+steps[i],'qs-step',attr(i)) :
      `<span class="qs-step" ${i===step?'aria-current="step"':''}><i>${index+1}</i>${steps[i]}</span>`).join('<span class="qs-connector"></span>');
    get('nav').innerHTML = nav;
    get('steps').innerHTML = mode === 'send' ? bar : '';
    historyToken++;
    if (mode === 'history') return void history().catch(errorMessage);
    get('filters').dataset.history = '';
    if (mode === 'calendar') {
      const token=historyToken;
      return void panel.calendar(()=>token===historyToken,query).catch(errorMessage);
    }
    if (step===0 && mode==='send') plans.render();
    else if (step===0) libraryPage();
    else if (step === 1) accountsPage();
    else if (step === 2) informationPage();
    else if (step === 3) {
      const {assign}=distribution();
      panel.render(included().flatMap(({id,position})=>assign(id,position).map(p=>({profileId:p.id,platform:p.platform,
        mediaId:id,removed:removed.has(id+'@'+p.id)}))),spread);
    } else reviewPage();
    loadThumbnails();
  }
  function paging(total) {
    if (!total) return '';
    const last = Math.ceil(total / pageSize);
    if (last === 1) return '';
    const controls = btn('previous', icon('prev') + '上一页', 'button-secondary', page ? '' : 'disabled') +
      `<span>${page + 1} / ${last}</span>` + btn('next', '下一页' + icon('next'), 'button-secondary', page + 1 < last ? '' : 'disabled');
    return `<div class="qs-pages">共 ${total.toLocaleString('zh-CN')} 条${row(controls)}</div>`;
  }
  function paginate(list, render, placeholder, selection = false) {
    filtered = list;
    page = Math.min(page, Math.max(0, Math.ceil(list.length / pageSize) - 1));
    rows = list.slice(page * pageSize, (page + 1) * pageSize);
    const selected = chosen();
    const picked = rows.filter(x => selected.has(x.id)).length;
    const multiplePages = list.length > pageSize;
    const selectPage = check('page', multiplePages ? '本页全选' : '全选', picked === rows.length);
    const bulk = selection && rows.length ? `<div class="qs-bulk">${row(selectPage +
      (multiplePages ? link('all', '全选 ' + list.length + ' 条') : ''))}</div>` : '';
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
    const intro = '<div class="qs-tabs">'+tabs+'</div>';
    const importText = { article: '导入 Word / 文本', photos: '导入一组图片', video: '导入视频' };
    get('head').innerHTML = pad(intro + row((kind === 'article' ? btn('new', icon('plus') + '写文章') : '') +
      primary('import', icon('up') + importText[kind])));
    const folders = [...new Set(media.map(x => x.folder))].sort();
    if (!folders.includes(folder)) folder = '';
    get('filters').innerHTML = `<div class="qs-row qs-tools">${search('搜索标题、话题、分组或编号')}
      <select id="qs-folder-filter" aria-label="按分组筛选">${option('', '全部分组', folder) + folders.map(x => option(x, x, folder)).join('')}</select>
      ${check('only', '只看已选', only)}</div>`;
    const selection = chosen();
    const hints = { article: '支持 Word（.docx）、TXT 和 Markdown 批量导入。', photos: '每次导入一组，按文件名排序。', video: '可一次导入多个视频。' };
    const blank = media.length ? empty('没有符合条件的素材', '', link('reset', '清空筛选')) : empty(kinds[kind] + '暂无素材', hints[kind], link(kind === 'article' ? 'new' : 'import', kind === 'article' ? '写第一篇文章' : importText[kind]));
    paginate(media.filter(x => (!folder || folder === x.folder) && (!only || selection.has(x.id)) &&
      matches(x.id, x.title, ...x.topics, x.folder)), x => {
      const size = kind === 'article' ? x.characters + ' 字' + structure(x.headingCount) : kind === 'photos' ? x.fileCount + ' 张图片' : '视频文件';
      const desc = [size, ...x.topics.map(t => '#' + t)].join('  ·  ');
      return `<div class="qs-entry" title="编号 ${esc(x.id)}">${selectable(x, desc, badge(kind, x.cover))}
        <small class="qs-file">${esc(x.folder)}</small><small class="qs-time">${date(x.updated)}</small>${link('edit', '编辑', x.id)}</div>`;
    }, blank, true);
    let summary = '已选 ' + count(selection.size) + ' 条' + (selection.size ? link('clear', '清空') : '');
    if (kind !== 'article') summary += sub('仅保存本机路径，暂不支持发布。');
    const tools = selection.size ? link('move','移动分组') + btn('remove', '移除所选', 'qs-link qs-danger') : '';
    footer(summary, tools + (kind !== 'article' ? '' : primary('accounts', '去发布' + icon('go'), !selection.size)));
  }

  function accountsPage() {
    syncSpread();
    const list=only?selectedAccounts():accountsFor(platform);
    const width=targets.size?distribution().width:0;
    const total=width*picks.article.size;
    const choices=Object.keys(platforms).map(id=>btn('platform',logo(id)+'<small>'+accountsFor(id).filter(p=>targets.has(p.id)).length+'/'+accountsFor(id).length+'</small>',
      'qs-destination',attr(id)+' aria-pressed="'+(id===platform)+'"')).join('');
    get('head').innerHTML = pad('<h2>选择账号</h2>' + sub('切换平台可继续选账号，已选账号会保留。'))+
      '<div class="qs-rule"><div class="qs-summary"><div class="qs-destinations" role="group" aria-label="发布平台">'+
      choices+'</div>'+plans.field()+'</div></div>';
    get('filters').innerHTML = `<div class="qs-row qs-tools">${search('搜索环境名、备注或编号')}${row(spreadMenu()+check('only','只看已选',only))}</div>`;
    paginate(list.filter(x => (!only || targets.has(x.id)) && matches(platformName(x.platform),x.name,x.notes,x.id)), x =>
      `<div class="qs-entry">${selectable(x, [platformName(x.platform),x.id.slice(0, 8), x.notes].filter(Boolean).join(' · '), badge('user'))}${link('open', '查看环境', x.id)}</div>`,
      list.length || only ? empty('没有匹配的环境', '', link('reset', '清空筛选')) :
        empty('还没有'+platformName(platform)+'环境', '先创建'+(platform==='toutiao'?'头条号':'百家号')+'环境并登录。', link('environments', '前往环境')), true);
    footer('已选 ' + count(picks.article.size) + ' 篇文章 · ' + count(targets.size) + ' 个账号' + (targets.size ?
      ' · '+count(total)+' 条任务'+(total>10000?'（最多 10,000 条）':'')+link('clear','清空账号') : ''),
      btn('back','上一步') + primary('information','文章信息' + icon('go'), !targets.size || total>10000));
  }

  // Allocate before filtering and paging. Unchecking an exception or moving
  // a scheduled task must not advance the shared picture for another article.
  function preparedArticles() {
    const items=selectedArticles().map(x=>{
      const edit=edits.get(x.id);
      return edit ? {...x,...edit,coverMissing:edit.cover===x.cover && x.coverMissing,headingCount:edit.headings?.length ?? x.headingCount} : x;
    });
    const {assign}=distribution();
    return covers.allocate(items,common).map((draft,i)=>{
      const audience=assign(draft.id,i).filter(p=>!removed.has(draft.id+'@'+p.id));
      const required=audience.some(p=>p.requiresCover);
      const limitPlatform=audience.some(p=>p.platform==='toutiao')?'toutiao':'baijiahao';
      const check=preflight.inspect(draft,{addTopics,required,platform:limitPlatform});
      return {...draft,...check,position:i,titleLimit:platforms[limitPlatform].titleLimit};
    });
  }
  const included=()=>preparedArticles().filter(x=>!skipped.has(x.id));
  const issueTags=issues=>'<div class="cv-issues">'+issues.map(x=>status(x.label,x.warning?'qs-problem':'cv-error')).join('')+'</div>';
  function informationPage() {
    const selected=selectedPlatforms();
    const limits=selected.map(id=>platformName(id)+' 2–'+platforms[id].titleLimit+' 字').join('，');
    const articles=preparedArticles();
    const counts={all:0,title:0,body:0,cover:0};
    for (const x of articles) {
      if (x.issues.length) counts.all++;
      for (const type of new Set(x.issues.map(i=>i.type))) counts[type]++;
    }
    const clean=articles.length-counts.all;
    const blocked=articles.filter(x=>x.blocked).length;
    const filters=[['','全部文章',articles.length],['all','只看异常',counts.all],['title','标题',counts.title],
      ['body','正文',counts.body],['cover','封面',counts.cover]];
    get('head').innerHTML=pad('<div><h2>文章信息</h2>'+
      sub('标题 '+limits+'，正文及话题最多 40,000 字。')+'</div>'+
      row((clean?status(clean+' 篇通过'):'')+(counts.all?status(counts.all+' 篇需留意','qs-problem'):''))) +
      '<div class="qs-rule">'+covers.render(common,articles)+
      '<div class="qs-platform-settings" role="group" aria-label="平台设置">'+
      selected.map(id=>'<div class="qs-declaration"><strong>'+logo(id)+'</strong>'+
        check(id+'-ai',platforms[id].declaration,ai[id])+'</div>').join('')+
      check('topics','在文末添加 #话题#',addTopics)+'</div>'+
      (selected.includes('toutiao') && articles.some(x=>x.headingCount)?sub('头条可能统一小标题样式，素材库保留原层级。'):'')+'</div>';
    get('filters').innerHTML=`<div class="qs-row qs-tools">${search('搜索标题、话题或编号')}
      ${row(filters.filter(([key,,n])=>n || !key || key===issueFilter).map(([key,name,n])=>btn('info-filter',name+' '+n,'cv-filter',
        attr(key)+' aria-pressed="'+(key===issueFilter)+'"')).join(''))}</div>`;
    const visible=articles.filter(x=>(!issueFilter || x.issues.some(t=>issueFilter==='all'||t.type===issueFilter)) &&
      matches(x.id,x.title,...x.topics));
    paginate(visible,x=>{
      const picture=x.coverMissing||!x.cover?'':x.slot==null?'独立封面':'批量封面 '+covers.number(x.slot);
      const meta=[x.titleSize+'/'+x.titleLimit+' 字',x.size+' 字正文'+structure(x.headingCount),picture,...x.topics.map(t=>'#'+t)];
      return `<div class="qs-entry cv-article">
        <div class="qs-item">${badge('article',x.coverMissing?'':x.cover)}
        <div class="qs-copy"><span class="qs-name">${esc(x.title)}</span>${sub(meta.filter(Boolean).join(' · '))}</div></div>
        ${x.issues.length?issueTags(x.issues):status(edits.has(x.id)?'已调整':'通过')}
        <div class="qs-actions">${x.issues.some(t=>t.type==='cover')?link('cover-one','补封面',x.id):''}${link('tune','调整',x.id)}</div></div>`;
    },empty('没有符合条件的文章','',link('reset','显示全部')));
    const hint=blocked?sub(blocked+' 篇需修改'):counts.cover?sub('无图发布取决于账号权限。'):'';
    footer('共 '+count(articles.length)+' 篇 · '+targets.size+' 个账号'+hint,btn('back','上一步')+
      (counts.all && clean?btn('timeline-clean','仅排期通过项 '+clean+' 篇'):'')+
      primary('timeline','发布排期'+icon('go'),!!blocked||!articles.length));
  }
  async function makePreview(keepFilter = false) {
    const input = {
      articles: included().map(({id,revision,position,cover,slot}) => ({id,revision,position,edit:edits.get(id),batchCover:slot==null?'':cover })),
      accounts: [...targets], mode: spread, overrides, addTopics,
      ...Object.fromEntries(selectedPlatforms().map(id=>[id+'AI',!!ai[id]])),
      schedule:panel.current(), removed:[...removed],name:plans.name()
    };
    preview = await request('preview', input);
    if (keepFilter) draw();
    else { panel.resetReview(); reviewFilter=''; show('send', 4); }
  }
  const pendingRepeat=t=>t.repeatToken && !approved.has(t.repeatToken);
  const hard=t=>t.issue || t.requiresCover;
  const needsReview=t=>hard(t)||pendingRepeat(t);
  function reviewPage() {
    const {tasks,removed:omitted}=preview;
    const total=tasks.length, used=new Set(tasks.map(t=>t.profileId)).size;
    const repeats=tasks.filter(t=>t.repeatToken), pending=repeats.filter(pendingRepeat);
    const timed=panel.current().mode!=='now';
    const issues=tasks.filter(t=>t.issue).length, bare=tasks.filter(t=>!t.cover).length;
    const required=tasks.filter(t=>t.requiresCover).length;
    const ready=tasks.filter(t=>!needsReview(t)).length;
    const blocked=tasks.some(hard);
    const pictures=byId(included());
    const assignment=spreadMenu();
    const accountsByPlatform=new Map(selectedPlatforms().map(id=>[id,selectedAccounts().filter(p=>p.platform===id).length]));
    const detail=targets.size>used?(targets.size-used)+' 个账号未分配任务':'';
    const coverCount=common.files.length;
    const coverAction=bare&&!coverCount ? btn('cover-default',icon('plus')+'添加封面','button-secondary','data-pool="review"') : '';
    const method=timed?'平台定时':'立即发布';
    const heading=plans.name()||method;
    const meta=[platformName(preview.platform),plans.name() && method,timed && '北京时间',declaration(preview),
      required?required+' 条需补图':bare?bare+' 条无封面':'',detail].filter(Boolean).join(' · ');
    get('head').innerHTML=pad('<div><h2>'+esc(heading)+'</h2>'+(meta?sub(meta):'')+'</div>'+row(coverAction+assignment))+
      (skipped.size?note('已跳过 '+skipped.size+' 篇。'):'')+
      (coverCount?'<div class="qs-rule"><details class="cv-review"><summary>批量封面 · '+coverCount+' 张</summary>'+
        covers.render(common,[...pictures.values()],'review')+'</details></div>':'')+
      (repeats.length?'<div class="qs-warn qs-summary"><span>'+
        (pending.length?pending.length+' 条重复待确认':'已允许 '+repeats.length+' 条重复发布')+'</span>'+
        row(link('rv-skip','跳过全部重复')+(pending.length?link('rv-allow','允许全部重复'):link('rv-reset','撤回允许')))+'</div>':'')+
      (issues?note(issues+' 条时间异常，请按标记调整。'):'')+
      (omitted.length?'<div class="qs-bulk">'+row('已移出 '+omitted.length+' 条'+
        (lastRemoval.some(k=>removed.has(k))?link('rv-undo','撤销'):'')+link('rv-restore-all','全部恢复'))+'</div>':'');
    const removedView=reviewFilter==='removed';
    const filters=[['','全部任务',total],['ready','可提交',ready],['repeat','重复',repeats.length],
      ...(timed?[['time','时间异常',issues]]:[]),['cover','缺封面',bare],['removed','已移出',omitted.length]];
    get('filters').innerHTML=`<div class="qs-row qs-tools">${search('搜索文章、账号或编号')}${panel.review(tasks,omitted,timed)}
      ${check('only','只看异常',only)}</div>`;
    const categories=row(filters.filter(([key,,n])=>n || !key || key===reviewFilter)
      .map(([key,label,n])=>btn('rv-filter',label+' '+n,'cv-filter',attr(key)+' aria-pressed="'+(key===reviewFilter)+'"')).join(''));
    const matchesCategory=t=>reviewFilter==='repeat'?t.repeatToken:reviewFilter==='ready'?!needsReview(t):
      reviewFilter==='time'?t.issue:reviewFilter==='cover'?!t.cover:true;
    const visible=(removedView?omitted:tasks).filter(t=>(removedView||((!only||needsReview(t)||!t.cover)&&matchesCategory(t))) &&
      matches(t.mediaId,t.title,platformName(t.platform),t.profileName,t.profileId));
    let previous='';
    const shown=panel.filter(visible);
    paginate(shown,t=>{
      const r=panel.reviewRow(t,previous);
      previous=r.d;
      const problems=[];
      if(t.repeatToken) problems.push({label:pendingRepeat(t)?'重复任务':'已允许重复',warning:true});
      if(t.issue) for(const label of t.issue.split(' · ')) problems.push({label});
      if(!t.cover) problems.push({label:t.requiresCover?'需要补图':'缺少封面',warning:!t.requiresCover});
      const slot=pictures.get(t.mediaId)?.slot;
      const picture=slot!=null?'单图 '+covers.number(slot):t.cover?'独立单图':'';
      const actions=removedView?link('rv-restore','恢复任务',t.key):
        (r.actions||'')+link('inspect','预览',t.mediaId)+
        (spread!=='all' && (spread==='platform'?accountsByPlatform.get(t.platform)>1:targets.size>1)?link('assign','改账号',t.key):'')+
        link('rv-options','编辑',t.key)+link('rv-remove','移出',t.key);
      return `${r.heading||''}<div class="qs-entry cv-article rv-row" data-task="${esc(t.key)}">
        ${removedView?'':r.tick}<div class="qs-item">${badge('article',t.coverId)}<div class="qs-copy">
        <span class="qs-name" title="账号编号 ${esc(t.profileId)}">${esc(t.title)}</span>
        ${sub([platformName(t.platform),t.profileName,t.size+' 字'+structure(t.headingCount),picture].filter(Boolean).join(' · '))}
        ${problems.length?issueTags(problems):''}
        ${t.repeatToken?row(link('rv-record','重复记录',t.key)+
          (pendingRepeat(t)?link('rv-allow-one','仍然发布',t.key):link('rv-revoke','撤回允许',t.key))):''}</div></div>
        <div class="qs-actions">${actions}</div></div>`;
    },empty(removedView?'没有已移出的任务':!total?'本批任务已全部移出':'没有匹配的任务','',
      !total && omitted.length?link('rv-restore-all','全部恢复'):link('reset','清空筛选')));
    get('list').insertAdjacentHTML('afterbegin','<div class="rv-filters">'+categories+panel.selection(timed,omitted,removedView)+'</div>');
    footer('共 '+count(total)+' 条任务 · '+used+' 个账号'+(blocked?sub('请先修改异常项'):shown.length<total||removedView||panel.picked.size?sub('确认将提交全部未移出的任务。'):''),
      btn('back','上一步')+(ready && ready<total?btn('rv-only','仅保留通过项 '+ready+' 条'):'')+
      primary('confirm',icon('send')+(timed?'确认平台定时 ':'确认发布 ')+total+' 条',blocked||!total));
  }

  async function changeRemoved(keys,restore=false) {
    if(!keys.length) return;
    const before=removed, prior=lastRemoval, filter=reviewFilter;
    removed=new Set(before);
    for (const key of keys) { if(restore) removed.delete(key);else removed.add(key); }
    if(!restore) lastRemoval=keys;
    if(!restore || !removed.size) reviewFilter='';
    try { await makePreview(true); }
    catch(error) {removed=before;lastRemoval=prior;reviewFilter=filter;throw error;}
    for(const k of keys) deferred.delete(k);
    panel.picked.clear();
    if(dialog.open) dialog.close();
    draw();
  }
  async function reviewAction(key,id) {
    if (mode!=='send' || step!==4 || !preview) return;
    const {tasks}=preview;
    const task=tasks.find(t=>t.key===id);
    const selected=tasks.filter(t=>panel.picked.has(t.key));
    const keys=items=>items.map(t=>t.key);
    const repeats=tasks.filter(t=>t.repeatToken);
    switch(key) {
      case 'rv-filter':
        reviewFilter=id; only=false;page=0;query='';panel.clearFilters();break;
      case 'rv-allow': case 'rv-allow-selected': case 'rv-allow-one':
        for (const t of key==='rv-allow-one'?[task]:key==='rv-allow'?repeats:selected) {
          if(t?.repeatToken) approved.add(t.repeatToken);
        }
        break;
      case 'rv-revoke': approved.delete(task.repeatToken);break;
      case 'rv-reset': approved.clear();break;
      case 'rv-remove': return changeRemoved([id]);
      case 'rv-remove-selected': return changeRemoved(keys(selected));
      case 'rv-skip-selected': return changeRemoved(keys(selected.filter(t=>t.repeatToken)));
      case 'rv-skip': return changeRemoved(keys(repeats));
      case 'rv-only': {
        const hold=tasks.filter(needsReview);
        await changeRemoved(keys(hold));
        for (const t of hold) deferred.add(t.key);
        return;
      }
      case 'rv-restore': return changeRemoved([id],true);
      case 'rv-undo': return changeRemoved(lastRemoval,true);
      case 'rv-restore-all': return changeRemoved([...removed],true);
      case 'rv-record': {
        const prev=task.previous;
        const prior=prev?'<p>历史任务 #'+prev.id+' · '+(prev.scheduledAt?scheduledNames:jobNames)[prev.state]+
          '</p>'+sub('最后更新 '+date(prev.updated)+(prev.scheduledAt?' · 定时 '+timing.format(prev.scheduledAt).replace('T',' '):'')):'';
        return openModal('重复记录','<div class="qs-full"><strong>'+esc(task.title)+'</strong>'+sub(platformName(task.platform)+' · '+task.profileName)+
          (task.sameBatch?'<p>本计划中已选过相同标题和正文的稿件。</p>':'')+prior+
          sub('继续发布将新增一条任务。')+'</div>',btn('dismiss','返回核对'));
      }
      case 'rv-options':
        return openModal('调整本批文章','<div class="qs-full"><strong>'+esc(task.title)+'</strong>'+
          sub('修改将应用到本计划中该文章的所有账号。')+'</div>',
          btn('rv-edit','编辑文章','button-secondary',attr(task.mediaId))+
          btn('rv-cover','更换封面','button-secondary',attr(task.mediaId)));
      case 'rv-edit': dialog.close();return edit(id,true);
      case 'rv-cover': dialog.close();return click('cover-one',id);
      case 'rv-accept':
        for (const t of repeats) approved.add(t.repeatToken);
        dialog.close();return confirmPlan();
    }
    draw();
  }

  async function confirmPlan() {
    if(step!==4 || mode!=='send' || !preview || !preview.tasks.length || preview.tasks.some(hard)) return;
    const todo=preview.tasks.filter(pendingRepeat);
    if(todo.length) {
      return openModal('确认重复发布','<p class="qs-full">本计划有 '+todo.length+' 条同账号重复任务待确认。'+
        '继续后将立即向'+platformName(preview.platform)+'提交本计划全部 '+preview.tasks.length+' 条任务，包含这些重复稿件。</p>',
        btn('dismiss','返回核对')+btn('rv-only','跳过重复项')+primary('rv-accept','允许重复并提交 '+preview.tasks.length+' 条'));
    }
    const sent=new Set(preview.tasks.map(t=>t.mediaId));
    try { await request('confirm',{id:preview.id,approvals:[...approved]}); }
    catch(err) {
      try {await makePreview(true);} catch { /* back navigation stays available */ }
      throw err;
    }
    for (const id of sent) picks.library.delete(id);
    const pending=new Set(skipped);
    const onHold=preview.removed.filter(t=>deferred.has(t.key));
    for (const t of onHold) pending.add(t.mediaId);
    const remaining=[...edits].filter(([id])=>pending.has(id));
    const bindings=new Map(onHold.map(t=>[t.mediaId,t.coverId]));
    for(const id of picks.article) if(!pending.has(id)) picks.article.delete(id);
    resetBatch();
    for(const [id,value] of remaining) edits.set(id,value);
    for(const [id,cover] of bindings) if(cover) edits.set(id,{...edits.get(id),cover});
    get('filters').innerHTML=get('head').innerHTML=get('foot').innerHTML='';
    get('list').innerHTML=empty('正在读取计划进度…');
    batch='';historyView=null;show('history');
    if (pending.size) notify('未提交的 '+pending.size+' 篇文章已在新建发布中保留，请重新核对目标账号。');
  }

  const jobNames = { queued:'等待中', preparing:'准备中', submitting:'提交中', submitted:'已提交', verify:'结果未知', blocked:'未提交', cancelled:'已取消' };
  const scheduledNames = { ...jobNames, queued:'待提交', preparing:'定时设置中', submitting:'定时提交中', scheduled:'已定时',
    published:'已发布', blocked:'定时失败' };
  function jobStatus(x) {
    const name = x.needsCover ? '缺封面' : (x.scheduledAt ? scheduledNames : jobNames)[x.state];
    return status(name, ['blocked','verify'].includes(x.state) ? 'qs-problem' :
      ['submitted','scheduled','published'].includes(x.state) ? '' : 'qs-muted');
  }
  const timeActions = x => x.scheduledAt && (x.state==='blocked' || x.state==='queued' && x.paused) ? link('retime','改时间',x.id) :
    x.state==='scheduled' ? link('sync-result','更新状态',x.id) : '';
  function listCalendar(data) {
    jobRows=byId(data);
    page=Math.min(page,Math.max(0,Math.ceil(data.length/pageSize)-1));
    get('cal-list').innerHTML=(data.slice(page*pageSize,(page+1)*pageSize).map(x=>
      `<div class="qs-entry"><div class="sc-clock">${timing.format(x.scheduledAt).slice(5).replace('T',' ')}</div>
        <div class="qs-copy"><span class="qs-name">${esc(x.title)}</span>${sub(platformName(x.platform)+' · '+x.profileName+' · '+x.profileId.slice(0,8))}</div>
        ${jobStatus(x)}<div class="qs-actions">${timeActions(x)}${link('open','查看账号',x.profileId)}${link('batch-detail','查看计划',x.batch)}</div></div>`
    ).join('') || empty('暂无排期')) + paging(data.length);
  }
  function historyRow(x) {
    const failed=x.state==='blocked', unknown=x.state==='verify';
    const when=x.scheduledAt?timing.format(x.scheduledAt).replace('T',' '):'';
    const action=failed ? (x.needsCover?link('repair','补封面',x.id):link('retry','重试',x.id)) : '';
    const tools=timeActions(x)+action+((failed||unknown)&&x.hasReport?link('report','诊断',x.id):'')+
      (failed||unknown?link('job-options','更多',x.id):link('open','查看账号',x.profileId));
    const reason=unknown?'未收到有效回执，未自动重发。':failed?x.needsCover?'此账号需要封面。':x.note:'';
    return `<div class="qs-entry pv-job"><div class="qs-copy"><span class="qs-name">${esc(x.title)}</span>
      ${sub([platformName(x.platform),x.profileName,when].filter(Boolean).join(' · '))}${reason?sub(reason):''}</div>
      <span title="${esc(x.receipt||'')}">${jobStatus(x)}</span><div class="qs-actions">${tools}</div></div>`;
  }
  async function history() {
    const token = ++historyToken;
    const { batches, fault } = await request('batches');
    if (token !== historyToken) return;
    updateCount(batches);
    batchRows=byId(batches);
    const current=batchRows.get(batch);
    if (!current) {
      batch='';
      jobRows.clear();
      plans.history(batches,only,matches);
      if (fault) get('head').insertAdjacentHTML('beforeend',note(fault));
      if (historyView?.restore) { pane.scrollTop=historyView.scroll; historyView=null; }
      return;
    }
    const result = await request('jobs', { batch, page, search: query, problems: only });
    if (token !== historyToken) return;
    page = result.page;
    jobRows=byId(result.rows);
    const left=plans.pending(current);
    const {paused}=current;
    get('head').innerHTML = pad(row(link('plans',icon('prev')+'全部计划')+'<h2>'+esc(plans.title(current))+'</h2>'+
      plans.state(current))+plans.deletion(current))+
      '<div class="qs-rule"><div class="qs-summary">'+plans.meter(current)+
      sub(plans.results(current))+'</div></div>'+(fault?note(fault):'');
    if (!get('filters').querySelector('#qs-query') || get('filters').dataset.history !== batch) {
      get('filters').dataset.history = batch;
      get('filters').innerHTML = `<div class="qs-row qs-tools">${search('搜索标题或账号')}${check('only','只看异常',only)}</div>`;
    }
    get('list').innerHTML = (result.rows.map(historyRow).join('') || empty('没有符合条件的任务', '', link('reset','清空筛选'))) + paging(result.total);
    footer(sub([platformName(current.platform),current.timed?'平台定时 · 北京时间':'立即发布',declaration(current)].filter(Boolean).join(' · ')), left ? btn('cancel','取消未提交')+
      btn(paused?'resume':'pause',paused?'继续执行':'暂停计划',paused?'button-primary':'button-secondary')
      : primary('new-batch',icon('plus')+'新建发布'));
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
      <small id="qs-format-help">行首 # 至 ###### 对应 H1 至 H6。</small></div>`;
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
    const title = tune ? '调整文章' : id ? '编辑素材' : article ? '写文章' : '添加图文';
    const fields = field('title-input','标题',x.title,article && !id ? '留空自动提取' : '输入标题',article?150000:500,tune) +
      (tune ? '' : field('folder','素材分组',x.folder,'未分组',50)) +
      (article ? articleEditor(x) : `<label class="qs-field qs-full">${x.kind === 'photos' ? '配文' : '视频描述'}
        <textarea id="qs-body" rows="8" maxlength="150000" placeholder="选填">${esc(x.body)}</textarea></label>`) +
      field('tags','话题 · 可选，最多 5 个',x.topics.join('，'), '用逗号分隔',250,true) +
      (article ? '<div id="qs-editor-cover" class="qs-full qs-row"></div>' : '') +
      (files ? `<div class="qs-full">${files}</div>` : '') +
      (tune ? '<small class="qs-full">仅修改本计划，保留库内原稿。</small>' : '');
    openModal(title,fields,(tune && edits.has(id) ? link('inherit','恢复原稿') : '') +
      btn('dismiss','取消') + primary('save',tune ? '保存本次调整' : '保存到素材库'), { item:x,tune,before:edits.get(id) });
    if (article) {
      coverControl();
      const limit=tune ? preparedArticles().find(x=>x.id===id)?.titleLimit ?? TITLE_LIMIT : TITLE_LIMIT;
      const updateSize=()=>{
        const n=titleLength(get('title-input').value);
        const counter=get('title-count');
        const invalid=n<2 || n>limit;
        counter.classList.toggle('cv-error',invalid && (n>0 || !!id));
        counter.textContent=n+' / '+limit+(invalid && (n>0 || !!id)?' · 发布前请调整':'');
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
    if (modal.tune && step===4) {
      try { await makePreview(true); }
      catch(err) {
        if(modal.before) edits.set(x.id,modal.before); else edits.delete(x.id);
        throw err;
      }
      dialog.close();return;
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
    const matches = selectedAccounts().filter(p => (spread!=='platform' || p.platform===modal.platform) &&
      [platformName(p.platform),p.name,p.notes,p.id].join(' ').toLowerCase().includes(text.trim().toLowerCase()));
    get('options').innerHTML = matches.slice(0,100).map(p => btn('choose',logo(p.platform)+esc(p.name) + ' · ' + p.id.slice(0,8),
      '', attr(p.id) + ` aria-pressed="${p.id === modal.profileId}"`)).join('') +
      (matches.length > 100 ? sub('仅显示前 100 个账号，请搜索缩小范围。') : !matches.length ? sub('未找到账号') : '');
  }
  function decide(title, info, buttons, id) {
    openModal(title, `<p class="qs-full">${esc(info)}</p>`, btn('dismiss','返回') + buttons, { batch, id: Number(id) });
  }
  function collectorAccounts() {
    const q = get('collector-search').value.trim().toLowerCase();
    const profiles = [...accounts.values()].filter(p => [platformName(p.platform),p.name,p.notes,p.id].join(' ').toLowerCase().includes(q));
    get('options').innerHTML = profiles.slice(0,100).map(p => btn('collect',
      logo(p.platform) + esc(p.name) + ' · ' + p.id.slice(0,8), '', attr(p.id))).join('') +
      (profiles.length > 100 ? sub('仅显示前 100 个环境，请输入名称缩小范围。') : !profiles.length ? sub('没有匹配的环境。') : '');
  }
  async function openReport(id) {
    const report = await request('report',Number(id));
    const name=platformName(report.platform);
    const steps = { navigation:'进入页面', prepare:'准备稿件', submit:'等待平台回执' };
    const stages = {
      'find-schedule':'未找到平台定时入口','open-schedule':'打开平台定时设置','set-schedule':'选择定时日期和时间',
      'verify-schedule':'核对平台时间','confirm-schedule':'提交定时任务','schedule-receipt':'等待平台定时回执',
      'existing-draft':'已有稿件保护，未提交', 'cover-required':'此页面要求封面，未提交',
      'check-headings':'正文或标题层级与核对稿不一致', 'check-body':'正文与核对稿不一致',
      'fill-title':'填写标题', 'fill-body':'填写正文', 'check-cover':'核对封面模式',
      'set-ai-declaration':'设置'+name+' AI 声明','verify-ai-declaration':'核对'+name+' AI 声明',
      'open-cover':'打开封面弹窗','select-cover':'选择已上传的单图','upload-cover':'等待封面上传','check-cover-preview':'等待裁剪预览',
      'check-cover-confirm':'等待单图确认按钮','confirm-cover':'等待封面回显','check-cover-result':'核对已应用的封面',
      'check-publish':'核对发布条件',
      'open-preview':'打开文章预览','confirm-publish':'确认发布'
    };
    const nav = report.navigation;
    const last = report.actions?.at(-1);
    const upload = report.page?.coverUpload;
    const coverIssue = report.platform==='toutiao' && ['upload-cover','check-cover-confirm','check-cover-result'].includes(last?.step) && {
      'file-input':'未能交给本地上传控件',size:'封面尺寸不符合要求',upload:'头条提示上传失败',busy:'图片仍在处理',quantity:'选图数量异常',
      empty:'图片已传入控件，头条未显示预览或确认操作',disabled:'按钮不可用',missing:'未识别确认按钮',ambiguous:'弹窗或确认按钮不唯一',changed:'弹窗发生变化',
      stale:'未检测到新图',pending:'确认后弹窗未关闭',result:'未检测到已应用的单图封面'
    }[last.reason];
    const bodyIssue = report.platform==='toutiao' && ['check-body','check-headings'].includes(last?.step) && {
      text:'文字不一致',count:'非空段落数不一致',structure:'无法识别段落结构',media:'出现额外媒体或链接',
      'missing-heading':'小标题变成了普通段落','extra-heading':'普通段落变成了小标题',level:'小标题级别不符'
    }[last.reason];
    const submission = report.submission;
    const receiptStatus = {
      none:'未观察到发布请求', unavailable:'未能读取发布响应', pending:'未收到发布响应',
      reading:'未收到完整回执', http:'发布接口响应异常', interrupted:'请求中断',
      unreadable:'无法解析平台回执', rejected:'平台返回失败状态', conflict:'平台状态或时间与排期冲突',
      'no-time':'平台已接收请求，未能核实定时时间'
    };
    const scheduleField = {date:'日期',hour:'小时',minute:'分钟',time:'时间',combined:'日期和时间'}[last?.field];
    const loadErrors = {
      'not-editor':'已拦截非新建文章页，请检查登录或验证状态', network:'页面连接失败',
      timeout:'等待页面稳定超时', unavailable:'编辑页无法读取', loop:'页面反复刷新或跳转',
      http:name+'页面返回异常状态'
    };
    const location = report.phase === 'navigation' ? (loadErrors[nav?.outcome] || '新建文章页未完成加载') :
      nav?.interruptedWhilePreparing ? '编辑页再次跳转，已停止提交' :
      receiptStatus[submission?.api] || stages[last?.step] || report.page?.message || '页面跳转或无法读取';
    const loading = n => [
      n.httpStatus != null && 'HTTP ' + n.httpStatus,
      n.lastNetError != null && '网络错误码 ' + n.lastNetError,
      '跳转 ' + n.redirects + ' 次', '重新加载 ' + n.reloads + ' 次',
      n.loadMs != null && '页面加载 ' + n.loadMs + ' 毫秒',
      n.editorReadyMs != null && '编辑器就绪 ' + n.editorReadyMs + ' 毫秒'
    ].filter(Boolean).join(' · ');
    const field = {empty:'空白',spacing:'仅空白符',placeholder:'占位提示',text:'已有文字',media:'媒体或链接',matches:'与本次稿件相同'};
    const draft = report.draft;
    openModal(name+'任务诊断', '<div class="qs-full"><strong>' + esc(steps[report.phase]) + ' · ' + esc(location) + '</strong>' +
      (coverIssue ? sub([coverIssue,upload && '预览已加载 '+upload.loaded+'/'+upload.previews,
        upload && '确认按钮 '+upload.buttons+' 个'].filter(Boolean).join(' · ')) : '') +
      (bodyIssue ? sub([last.block && '第 '+last.block+' 个非空段落',bodyIssue,
        last.expectedBlocks!=null && '核对稿 '+last.expectedBlocks+' 段、'+last.expectedHeadings+' 个小标题',
        last.actualBlocks!=null && '编辑器 '+last.actualBlocks+' 段、'+last.actualHeadings+' 个小标题'].filter(Boolean).join(' · ')) : '') +
      (submission ? sub([submission.redirected && '编辑页已跳转', submission.form==='matched' && '提交时间与排期一致',
        '未自动重发，请先查看'+name+'作品记录'].filter(Boolean).join(' · ')) : '') +
      (scheduleField ? sub([scheduleField,last.attempt && '第 ' + last.attempt + ' 次选择',last.reason].filter(Boolean).join(' · ')) : '') +
      (report.isolatedEditor ? sub('本次使用独立临时窗口，未读取日常账号的本地草稿。') : '')+
      (report.editorAttempt === 2 ? sub(report.reopenReason === 'load' ?
        '首次加载失败，已另开一个独立窗口重试。' : '首次新建时发现旧稿，已另开一个新建页。以下为第二次检查结果。') : '') +
      (report.previousNavigation ? sub('首次窗口　' + loading(report.previousNavigation)) : '') +
      (nav ? sub('本次窗口　' + loading(nav)) : '') +
      (draft ? sub('稿件检查结果　标题 ' + field[draft.title] + ' · 正文 ' + field[draft.body] + ' · ' +
        (draft.cover ? '页面已有封面' : report.suppliedCover ? '任务已配封面' : '任务未配封面')) : '') +
      sub('记录了当时的页面结构与操作步骤。') +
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
      '<div class="qs-full qs-copy"><strong>'+esc(plan.title)+'</strong>'+sub(platformName(plan.platform)+' · '+plan.profileName+' · '+plan.profileId.slice(0,8))+'</div>'+
      (plan.total>1?'<div class="qs-full">'+check('repair-all','批量补图 · 本批 '+plan.articles.length+' 篇文章，共 '+plan.total+' 条任务',false)+
        sub('按原选文顺序分配。同篇多账号使用同一张图，保留已有封面，跳过其他异常和已提交的任务。')+'</div>':'')+
      '<div class="qs-full" id="qs-repair-cover"></div>'+
      '<div class="qs-full">'+sub(plan.paused?'计划已暂停，补图后可继续执行。':'确认后自动重试所选任务。')+'</div>',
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
      const before=edits.get(id);
      edits.set(id,{...before,cover:pic.id});
      if(step===4) {
        try { await makePreview(true); }
        catch(err) { if(before) edits.set(id,before); else edits.delete(id);throw err; }
      } else draw();
      return;
    }
    await changePool(pool=>covers.add(pool,files,key==='cv-replace'?id:null));
  }
  async function click(key, id) {
    if (key.startsWith('rv-')) return reviewAction(key,id);
    if (key.startsWith('pv-')) return plans.action(key,id);
    if (key.startsWith('cal-')) { panel.calendarAction(key,id); page=0; draw(); return; }
    if (key.startsWith('sc-')) {
      if (step===3) return panel.ruleAction(key,id);
      if (step===4 && key!=='sc-replan') return panel.reviewAction(key,id,makePreview,draw,preview.removed);
      if (step===4) show('send',3);
      return;
    }
    switch (key) {
      case 'delete-history': {
        const record=batchRows.get(id);
        if (!record || plans.pending(record)) return;
        openModal('删除发布记录？','<div class="qs-full pv-delete"><strong>'+esc(plans.title(record))+'</strong>'+
          sub('删除后，本机查重、排期和诊断将不再包含此计划。')+
          sub('保留素材、平台作品及定时任务。此操作无法撤销。')+'</div>',
          btn('dismiss','取消')+btn('confirm-delete-history','删除记录','button-danger'),{batch:id});
        break;
      }
      case 'confirm-delete-history': {
        const target=modal.batch;
        await request('control',{action:'delete-history',batch:target});
        dialog.close();
        notify('已删除本机记录');
        if (batch===target) return click('plans');
        return history();
      }
      case 'job-options': {
        const job=jobRows.get(Number(id));
        if (!job) return;
        const option=job.state==='verify'?link('resolve','更新本机状态',id):link('skip','取消此条',id);
        return openModal('任务详情','<div class="qs-full"><strong>'+esc(job.title)+'</strong>'+
          sub(platformName(job.platform)+' · '+job.profileName+' · '+job.profileId.slice(0,8))+sub(job.state==='verify'?'结果未知，任务不会自动重发。':job.note)+'</div>',
          option+btn('collect','采集页面','button-secondary',attr(job.profileId))+
          btn('open','查看账号','button-secondary',attr(job.profileId)));
      }
      case 'batch-detail': historyView=null; batch=id; show('history'); break;
      case 'plans':
        batch=''; resetSearch();
        if (historyView) {
          ({page,query,only}=historyView); historyView.restore=true;
        }
        pane.scrollTop=0; draw();break;
      case 'retime': {
        const t=jobRows.get(Number(id));
        if (!t) throw new Error('请刷新任务。');
        openModal('修改平台定时时间','<div class="qs-full"><strong>'+esc(t.title)+'</strong>'+sub(platformName(t.platform)+' · '+t.profileName+' · 北京时间')+'</div>'+
          `<label class="qs-field qs-full">新时间<input id="qs-retime" type="datetime-local" value="${timing.format(t.scheduledAt)}"></label>`+
          '<div class="qs-full">'+sub('失败任务改时后需重试。')+'</div>',
          btn('dismiss','取消')+primary('save-retime','保存时间'),{...t,batch:t.batch||batch});
        break;
      }
      case 'save-retime':
        await request('control',{action:'retime',id:modal.id,batch:modal.batch,expected:modal.scheduledAt,time:get('retime').value});
        dialog.close(); draw(); break;
      case 'sync-result': {
        const t=jobRows.get(Number(id));
        openModal('更新本机状态','<div class="qs-full"><strong>'+esc(t.title)+'</strong>'+
          sub(platformName(t.platform)+' · '+t.profileName+' · '+timing.format(t.scheduledAt).replace('T',' '))+
          sub('按平台实际结果标记，仅更新本机记录。')+'</div>',
          btn('dismiss','返回')+btn('withdrawn','标记已取消')+primary('published','标记已发布'),{id:t.id,batch:t.batch||batch});
        break;
      }
      case 'published': case 'withdrawn': return changeJob(key,modal.id,modal.batch);
      case 'collector':
        await refresh();
        openModal('页面采集器',
          '<div class="qs-full">选择要采集的账号环境' +
          sub('仅采集页面结构与操作，不采集登录凭据或输入内容。') +
          '</div><input class="qs-full" id="qs-collector-search" type="search" placeholder="搜索环境名称、备注或编号" aria-label="搜索账号环境"><div class="qs-full" id="qs-options"></div>',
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
        if (id==='history') {batch='';historyView=null;}
        if (mode!==id || id==='history') {await refresh(); show(id);}
        break;
      case 'kind': kind = id; resetSearch(); draw(); break;
      case 'new-batch': await refresh(); show('send'); break;
      case 'reset': resetSearch(); reviewFilter=''; panel.resetReview(); get('filters').dataset.history = ''; draw(); break;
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
      case 'inherit': {
        const itemId=modal.item.id, before=edits.get(itemId);
        edits.delete(itemId);
        if (step===4) {
          try { await makePreview(true); }
          catch(err) { edits.set(itemId,before);throw err; }
        } else draw();
        dialog.close();break;
      }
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
        if (step===1) resetDestination(platform);
        else if (kind === 'article' && mode==='send') resetBatch();
        draw();
        break;
      case 'open': if (dialog.open) dialog.close(); return action('openProfile',id);
      case 'environments': return action('showOverview','environment');
      case 'accounts':
        await refresh();
        if(mode==='library') {
          if ([...picks.library].join()!==[...picks.article].join()) resetBatch();
          picks.article=new Set(picks.library);
        }
        if (!accountsFor(platform).length && accounts.size) platform=accounts.values().next().value.platform;
        if (picks.article.size) show('send',1);
        break;
      case 'platform':
        if (step!==1 || platform===id || !Object.hasOwn(platforms,id)) return;
        platform=id;
        show('send',1);
        break;
      case 'information':
        if (targets.size && picks.article.size*distribution().width<=10000) show('send',2);
        break;
      case 'timeline-clean': case 'timeline': {
        const all=preparedArticles();
        const clean=key==='timeline-clean';
        if (!all.length || !clean && all.some(x=>x.blocked)) return;
        skipped=new Set(clean?all.filter(x=>x.issues.length).map(x=>x.id):[]);
        if (skipped.size===all.length) return;
        await panel.refresh(); show('send',3); break;
      }
      case 'to-step': case 'back': {
        // Back navigation never runs form validation or starts a preview.
        const next=key==='back'?step-1:Number(id);
        if (mode==='send' && next>=0 && next<step) show('send',next);
        break;
      }
      case 'review': return makePreview();
      case 'inspect': {
        const draft = await request('review',{ id:preview.id,mediaId:id });
        openModal(draft.title,(draft.cover ? thumb(draft.cover) : '') + `<article class="qs-body qs-full">${renderBody(draft)}</article>`,btn('dismiss','返回核对'));
        break;
      }
      case 'assign': {
        const task = preview.tasks.find(t => t.key === id);
        openModal('更换目标账号',`<input class="qs-full" type="search" id="qs-find" aria-label="搜索账号" placeholder="搜索账号名称、备注或编号">
          <div id="qs-options" class="qs-full"></div>`,link('restore-assignment','恢复轮流分配'),task);
        options();
        get('find').focus();
        break;
      }
      case 'choose': case 'restore-assignment': {
        const before = overrides;
        overrides = { ...before };
        const slot=preflight.slotKey(spread,modal.mediaId,modal.platform);
        if (key === 'choose') overrides[slot] = id;
        else delete overrides[slot];
        try { await makePreview(true); dialog.close(); }
        catch (err) { overrides = before; throw err; }
        break;
      }
      case 'confirm': return confirmPlan();
      case 'pause': case 'resume': case 'retry': case 'skip': return changeJob(key,id);
      case 'cancel':
        decide('取消未提交的任务？','只取消尚未提交的任务，已发送的请求无法撤回。',
          btn('stop-batch','取消未提交','button-secondary qs-danger'));
        break;
      case 'resolve':
        dialog.close();
        decide('更新本机状态','按平台实际结果标记，更新状态不会重新提交。',
          btn('discard','标记未提交并取消') + primary('acknowledge',jobRows.get(Number(id))?.scheduledAt?'标记已定时':'标记已提交'), id);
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
      if (set===picks.article || set===targets) {
        for(const key of removed) if(key.startsWith(id+'@')||key.endsWith('@'+id)) removed.delete(key);
      }
      if (set === targets) {
        for (const [media, profile] of Object.entries(overrides)) if (profile === id) delete overrides[media];
        syncSpread();
      } else if (set === picks.article) {
        delete overrides[id];
        for(const key of Object.keys(platforms)) delete overrides[preflight.slotKey('platform',id,key)];
        edits.delete(id);
        // Removing every row is reversible inside the picker. Keep plan
        // metadata and account settings until the user explicitly resets.
        if (set.size===0 && mode!=='send') resetBatch();
      }
    }
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-do]');
    if (button && !button.disabled) guarded(() => click(button.dataset.do,button.dataset.id));
  });
  root.addEventListener('input', event => {
    const target = event.target;
    if (plans.input(target)) return;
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
      if (plans.change(field)) return;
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
        case 'qs-toutiao-ai': ai.toutiao=field.checked; return;
        case 'qs-baijiahao-ai': ai.baijiahao=field.checked; return;
        case 'qs-spread': {
          const previous = {spread,overrides,explicitSpread};
          spread=field.value;
          explicitSpread=true;
          overrides={};
          if (step===1) break;
          try { return await makePreview(); }
          catch (error) { ({spread,overrides,explicitSpread}=previous); draw(); throw error; }
        }
        default: return;
      }
      draw();
    });
  });

  return {
    render(currentPage, profiles) {
      if (currentPage !== 'publishing') { active = false; historyToken++; return; }
      const signature = JSON.stringify(profiles.map(p => [p.id,p.name,p.notes,p.platformId,p.startUrl]));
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
