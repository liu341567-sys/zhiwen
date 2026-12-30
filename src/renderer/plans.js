'use strict';

// Library selection in a modal is tentative until the user clicks 确认选择.
// Keep its page/search state separate from the plan and from library CRUD.
window.createPlanViews = ui => {
  const {get,esc,option,sub,pad,btn,primary,link,attr,check,row,count,icon,dialog,
    openModal,footer,empty,paginate,badge,loadThumbnails,search,date,status,go,selected,items,apply} = ui;
  let name='', selection, page=0, matches=[];
  const field=()=>`<label class="pv-name">计划名称<input id="qs-plan-name" maxlength="60"
    value="${esc(name)}" placeholder="选填，默认使用首篇标题"></label>`;
  function render() {
    const list=selected();
    get('head').innerHTML=pad(field()+(list.length?primary('pv-open',icon('plus')+'选择素材') : ''));
    get('filters').innerHTML=list.length?'<div class="qs-bulk">已选文章 · '+list.length+'</div>':'';
    paginate(list,x=>`<div class="qs-entry">${badge('article',x.cover)}
      <div class="qs-copy"><span class="qs-name">${esc(x.title)}</span>${sub((x.folder||'未分组')+' · '+x.characters+' 字')}</div>
      ${link('pv-drop','移出',x.id)}</div>`,
      empty('选择要发布的文章',items().length?'支持多选和跨页选择':'请先导入文章',
        (items().length?primary('pv-open',icon('plus')+'选择素材'):btn('mode','前往素材库','button-primary',attr('library')))));
    footer('已选 '+count(list.length)+' 篇文章',primary('accounts','选择账号'+icon('go'),!list.length));
  }
  function open() {
    selection=new Set(selected().map(x=>x.id));
    const folders=[...new Set(items().map(x=>x.folder).filter(Boolean))].sort();
    openModal('选择文章',`<div class="qs-full">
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
    get('pick-list').innerHTML=`<div class="qs-summary">${link('pv-all','全选 '+matches.length+' 篇')+link('pv-clear','清空选择')}</div>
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
  const pending=b=>b.queued+b.running;
  function phase(b) {
    if (pending(b)) return b.paused?'已暂停':b.running?'执行中':'排队中';
    if (b.cancelled===b.total) return '已取消';
    if (b.blocked+b.uncertain) return '有异常';
    if (b.sent!==b.total) return '已结束';
    if (b.published===b.total) return '全部已发布';
    return b.timed?'平台已接收':'全部已提交';
  }
  function state(b) {
    const color=pending(b)?b.paused?'qs-muted':'qs-active':
      b.blocked+b.uncertain?'qs-problem':b.cancelled?'qs-muted':'';
    return status(phase(b),color);
  }
  function results(b) {
    return [[b.sent-b.scheduled-b.published,'已提交'],[b.scheduled,'已定时'],[b.published,'已发布'],
      [b.blocked,'未提交'],[b.uncertain,'结果未知'],[b.cancelled,'已取消']]
      .filter(([n])=>n).map(([n,label])=>label+' '+n).join(' · ');
  }
  function meter(b) {
    const done=b.total-pending(b);
    return `<span class="pv-meter"><span>已处理 ${done} / ${b.total}</span>
      <progress aria-label="已处理任务" value="${done}" max="${b.total}"></progress></span>`;
  }
  function deletion(b) {
    return btn('delete-history',icon('trash')+'删除','qs-link qs-delete',attr(b.id)+
      (pending(b)?' disabled title="请先等待完成或取消未提交任务"':' title="删除本机记录"'));
  }
  function history(batches,only,match) {
    const visible=batches.filter(b=>(!only||b.blocked+b.uncertain)&&match(title(b),b.id,ui.platformName(b.platform)));
    get('head').innerHTML='';
    if(get('filters').dataset.history!=='plans') {
      get('filters').dataset.history='plans';
      get('filters').innerHTML='<div class="qs-row qs-tools pv-tools">'+search('搜索计划名称、平台或编号')+
        check('only','只看异常',only)+primary('new-batch',icon('plus')+'新建发布')+'</div>';
    }
    paginate(visible,b=>{
      const info=[ui.platformName(b.platform),date(b.created), b.timed?'平台定时':'立即发布',b.articles+' 篇文章',b.accounts+' 个账号'];
      return `<div class="qs-entry pv-record">
        <button type="button" data-do="pv-more" ${attr(b.id)} class="pv-detail" title="查看计划 · ${esc(b.id)}">
          ${badge(b.timed?'calendar':'article')}<span class="qs-copy"><span class="qs-name">${esc(title(b))}</span>
          ${sub(info.join(' · '))}</span>${meter(b)}
          <span class="pv-result">${state(b)}${b.sent===b.total||b.cancelled===b.total?'':sub(results(b))}</span>
          <span class="pv-link">详情${icon('next')}</span>
        </button>${deletion(b)}</div>`;
    },batches.length?empty('未找到计划','',link('reset','清空筛选')):empty('暂无发布记录'));
    footer('共 '+count(visible.length)+' 个计划','');
  }
  return {render,input,change,action,field,title,state,results,meter,pending,deletion,history,name:()=>name.trim(),reset:()=>{name='';}};
};
