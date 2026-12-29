'use strict';

// Library selection in a modal is tentative until the user clicks 确认选择.
// Keep its page/search state separate from the plan and from library CRUD.
window.createPlanViews = ui => {
  const {get,esc,option,sub,pad,btn,primary,link,attr,check,row,count,icon,dialog,
    openModal,footer,empty,paginate,badge,loadThumbnails,search,date,status,go,selected,items,apply} = ui;
  let name='', selection, page=0, matches=[];
  const field=()=>`<label class="pv-name">计划名称<input id="qs-plan-name" maxlength="60"
    value="${esc(name)}" placeholder="选填，默认使用第一篇文章的标题"></label>`;
  function render() {
    const list=selected();
    get('head').innerHTML=pad('<div><h2>新建发布计划</h2>'+sub('从文章库选择内容，再设置账号、封面和发布时间。')+'</div>'+
      (list.length?primary('pv-open',icon('plus')+'选择素材') : ''))+
      '<div class="qs-rule">'+field()+'</div>';
    get('filters').innerHTML=list.length?pad('<h3>本计划文章 · '+list.length+'</h3>'+sub('按选择顺序分配账号和封面')):'';
    paginate(list,x=>`<div class="qs-entry">${badge('article',x.cover)}
      <div class="qs-copy"><span class="qs-name">${esc(x.title)}</span>${sub((x.folder||'未分组')+' · '+x.characters+' 字')}</div>
      ${link('pv-drop','移出计划',x.id)}</div>`,
      empty('尚未选择文章','支持单选、多选和跨页选择。'+(!items().length?'请先前往素材库导入文章。':''),
        primary('pv-open',icon('plus')+'选择素材')+(!items().length?link('mode','前往素材库','library'):'')));
    footer('已选 '+count(list.length)+' 篇文章',primary('accounts','选择平台与账号'+icon('go'),!list.length));
  }
  function open() {
    selection=new Set(selected().map(x=>x.id));
    const folders=[...new Set(items().map(x=>x.folder).filter(Boolean))].sort();
    openModal('选择素材 · 文章库',`<div class="qs-full">
      <div class="qs-row pv-fields"><input id="qs-pick-search" type="search" maxlength="200" aria-label="搜索文章" placeholder="搜索标题、话题或编号">
      <select id="qs-pick-folder" aria-label="按分组选择">${option('','全部分组','')+folders.map(x=>option(x,x,'')).join('')}</select>
      ${check('pick-selected','只看已选',false)}</div><div id="qs-pick-list"></div></div>`,
      '<span id="qs-pick-count"></span>'+btn('dismiss','取消')+primary('pv-apply','确认选择'));
    listing(0);
    get('pick-search').focus();
  }
  function listing(at=page) {
    const query=get('pick-search').value.trim().toLowerCase(), folder=get('pick-folder').value;
    matches=items().filter(x=>(!folder||x.folder===folder) &&
      (!get('pick-selected').checked||selection.has(x.id)) &&
      (!query||[x.id,x.title,...x.topics].join(' ').toLowerCase().includes(query)));
    const size=12, pages=Math.max(1,Math.ceil(matches.length/size));
    page=Math.max(0,Math.min(at,pages-1));
    get('pick-count').textContent='已选择 '+selection.size+' 篇';
    get('pick-list').innerHTML=`<div class="qs-summary">${link('pv-all','选择全部 '+matches.length+' 条结果')+link('pv-clear','清空选择')}</div>
      <div class="pv-results">${matches.slice(page*size,(page+1)*size).map(x=>`<label class="qs-entry">
       <input type="checkbox" data-material="${esc(x.id)}" ${selection.has(x.id)?'checked':''}>${badge('article',x.cover)}
       <span class="qs-copy"><span class="qs-name">${esc(x.title)}</span>${sub((x.folder||'未分组')+' · '+x.characters+' 字')}</span>
       </label>`).join('')||sub('没有符合条件的文章。')}</div>`+
       (pages>1?row(btn('pv-page','上一页','qs-link',attr(page-1)+(page?'':' disabled'))+sub((page+1)+' / '+pages)+
       btn('pv-page','下一页','qs-link',attr(page+1)+(page+1<pages?'':' disabled'))):'');
    loadThumbnails();
  }
  function input(el) {
    if (el===get('plan-name')) { name=el.value; return true; }
    if (el===get('pick-search')) { listing(0);return true; }
    return false;
  }
  function change(el) {
    if (el===get('pick-folder') || el===get('pick-selected')) {listing(0);return true;}
    const id=el.dataset.material;
    if (!id) return false;
    if (el.checked) selection.add(id); else selection.delete(id);
    get('pick-count').textContent='已选择 '+selection.size+' 篇';
    if (get('pick-selected').checked) listing();
    return true;
  }
  function action(key,id) {
    switch(key) {
      case 'pv-open': return open();
      case 'pv-all': for(const x of matches) selection.add(x.id); return listing();
      case 'pv-clear': selection.clear();return listing();
      case 'pv-page': return listing(+id);
      case 'pv-apply': dialog.close();return apply(selection);
      case 'pv-drop': return apply(new Set(selected().map(x=>x.id).filter(key=>key!==id)));
      case 'pv-more': return go(id);
    }
  }
  const title=b=>b.name || (b.firstTitle?b.firstTitle.slice(0,60)+(b.articles>1?' 等 '+b.articles+' 篇':''):'发布计划 '+b.id.slice(0,8));
  const phase=b=> b.sent+b.cancelled===b.total?(b.cancelled?'已结束':b.timed?'平台已接收':'全部已提交'):
    b.paused?'已暂停':b.running?'执行中':b.blocked+b.uncertain?'待处理':'排队中';
  function history(batches,only,match) {
    const visible=batches.filter(b=>(!only||b.blocked+b.uncertain)&&match(title(b),b.id));
    get('head').innerHTML=pad('<div><h2>发布记录</h2>'+sub('按计划查看进度，点击计划查看每篇文章的发布结果。')+'</div>'+primary('new-batch','新建发布'));
    if(get('filters').dataset.history!=='plans') {
      get('filters').dataset.history='plans';
      get('filters').innerHTML='<div class="qs-row qs-tools">'+search('搜索计划名称或编号')+check('only','只看异常计划',only)+'</div>';
    }
    paginate(visible,b=>{
      const issues=b.blocked+b.uncertain;
      return `<button type="button" data-do="pv-more" ${attr(b.id)} class="qs-entry pv-record">
        ${badge(b.timed?'calendar':'article')}<span class="qs-copy"><span class="qs-name">${esc(title(b))}</span>
        ${sub(date(b.created)+' · '+b.id.slice(0,8)+' · '+(b.timed?'平台定时':'立即发布')+' · '+b.articles+' 篇文章 · '+b.accounts+' 个账号')}</span>
        <span class="pv-meter">已提交 ${b.sent} / ${b.total} 条<progress value="${b.sent}" max="${b.total}"></progress></span>
        <span>${status(phase(b),issues?'qs-problem':b.sent===b.total?'':'qs-muted')}
        ${sub(issues?'待处理 '+b.blocked+' · 待核实 '+b.uncertain:b.cancelled?'已取消 '+b.cancelled+' 条':'')}</span>
        <span class="qs-row pv-link">查看详情${icon('next')}</span></button>`;
    },batches.length?empty('没有符合条件的计划','',link('reset','清空筛选')):empty('暂无发布计划','确认发布后，可在这里查看每条计划的进度。'));
    footer('共 '+count(visible.length)+' 条计划',sub('已提交表示平台接收了稿件，公开状态以百家号为准。'));
  }
  return {render,input,change,action,field,title,phase,history,name:()=>name.trim(),reset:()=>{name='';}};
};
