'use strict';

window.createSchedulePanel = ui => {
  const {get,esc,row,btn,link,primary,attr,option,check,sub,pad,footer,openModal,request,notify,dialog,platformName} = ui;
  const time = window.qiyeSchedule;
  const formats = {now:['立即发布','按顺序提交'],once:['统一定时','同一时间发布'],interval:['间隔排期','按分钟或小时'],daily:['按天排期','每日固定时刻']};
  const icons = {
    now:'m21 3-6 18-4-8-8-4ZM11 13 21 3',
    once:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
    interval:'M4 11a8 8 0 1 1 2 7M4 5v6h6m2-4v5l3 2',
    daily:'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-12 4h2m4 0h2m-8 3h2'
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
  const short = at => time.format(at).slice(5).replace('T',' ');
  const week = ['日','一','二','三','四','五','六'];
  const tomorrow = () => time.date(Date.now()+time.day);
  const defaults = () => ({mode:'now',date:tomorrow(),time:'09:00',amount:3,unit:60,from:'09:00',to:'21:00',
    days:1,times:['09:00','14:00','19:00'],weekdays:[1,2,3,4,5,6,0],skip:[],scope:'account',cap:0,together:false,pins:{}});
  const templateKey = 'qiye.bjh.schedules.v1';
  let rule = defaults(), reservations = [], base = [], spread, templates = [], selectedTemplate = '';
  let picked = new Set(), dayFilter='', accountFilter='', matches=[], previewRows=[];
  try {
    const saved = JSON.parse(localStorage.getItem(templateKey)||'[]');
    if (Array.isArray(saved)) templates=saved;
  } catch { /* An unavailable local template never changes a batch. */ }

  function resetReview() {
    picked.clear(); dayFilter=''; accountFilter=''; matches=[]; previewRows=[];
  }
  function reset() { resetReview(); rule=defaults(); selectedTemplate=''; }
  const current = () => ({...rule,minutes:rule.amount*rule.unit});
  const field = (name,contents) => `<label class="qs-field">${name}${contents}</label>`;
  const input = (type,key,value,extra='') => `<input type="${type}" id="sc-${key}" data-rule="${key}" value="${esc(value)}" ${extra}>`;
  const block = (name,contents) => `<div class="sc-block"><div class="sc-label">${name}</div><div>${contents}</div></div>`;
  const clock = (key,name) => field(name,input('time',key,rule[key]));
  const dateField = () => field(rule.mode==='once'?'发布日期':'开始日期',input('date','date',rule.date));
  const controls = () => {
    if (rule.mode==='once') return block('发布时间',row(dateField()+clock('time','发布时刻')))+
      block('同时发布',check('together','允许同账号多篇同时发布',rule.together));
    if (rule.mode==='interval') return block('首次发布',row(dateField()+clock('time','首次时间')))+
      block('循环间隔',row('每'+input('number','amount',rule.amount,'min="1" max="10080" aria-label="间隔数值"')+
        `<select data-rule="unit" aria-label="间隔单位">${option(60,'小时',rule.unit)+option(1,'分钟',rule.unit)}</select>发布下一篇`))+
      block('允许时段',row(clock('from','每日开始')+clock('to','每日结束'))+sub('超出时段自动顺延。'));
    return block('重复周期',row(dateField()+field('每隔几天',input('number','days',rule.days,'min="1" max="365"')))+
      sub('填 1 表示每天。'))+
      block('发布星期',`<div class="sc-week">${[1,2,3,4,5,6,0].map(i=>btn('sc-week',week[i],'sc-chip',attr(i)+
        ' aria-label="星期'+week[i]+'" aria-pressed="'+rule.weekdays.includes(i)+'"')).join('')}</div>`)+
      block('每日时点',row(rule.times.map((v,i)=>`<div class="sc-slot">${input('time','slot'+i,v,'aria-label="时间点 '+(i+1)+'"')}
        ${rule.times.length>1 ? btn('sc-remove-slot','×','qs-link',attr(i)+' aria-label="删除时间点 '+(i+1)+'"') : ''}</div>`).join('')+
        (rule.times.length<48 ? link('sc-slot','＋ 添加时点') : '')))+
      block('跳过日期',row(`<input type="date" id="sc-exclude" aria-label="要跳过的日期">`+link('sc-skip','添加')+
        rule.skip.map(d=>btn('sc-undo-skip',esc(d)+' ×','sc-chip',attr(d))).join('')));
  };
  function estimate() {
    const panel = get('sc-estimate');
    if (!panel) return;
    let tasks;
    try {
      tasks = time.assign(base.map(t=>({...t})),current(),spread,reservations).filter(t=>!t.removed);
      tasks.sort((a,b)=>a.scheduledAt-b.scheduledAt);
    } catch (err) {
      panel.innerHTML = `<div class="sc-error">${esc(err.message)}</div>`;
      get('foot').querySelector('[data-do=review]').disabled=true;
      return;
    }
    get('foot').querySelector('[data-do=review]').disabled=false;
    const dates = new Map(), count = new Set(tasks.map(t=>t.profileId)).size;
    for (const t of tasks) if (t.scheduledAt) {
      const d = time.date(t.scheduledAt);
      dates.set(d,(dates.get(d)||0)+1);
    }
    const problems = tasks.filter(t=>t.issue);
    const info = !tasks.length ? '已全部移出，可在下一步恢复。' : rule.mode==='now' ? '确认一次，按顺序自动提交。' :
      '北京时间 · ' + short(tasks[0].scheduledAt)+' 至 '+short(tasks.at(-1).scheduledAt);
    panel.innerHTML = `<div class="sc-metrics"><div><strong>${tasks.length}</strong>条任务</div>
      <div><strong>${count}</strong>个账号</div>${dates.size?'<div><strong>'+dates.size+'</strong>个发布日</div>':''}</div>
      ${sub(info)}<div class="sc-bars">${[...dates].slice(0,7).map(([d,n])=>`<div><span>${d.slice(5)}</span>
      <progress value="${n}" max="${Math.max(...dates.values())}"></progress><b>${n} 条</b></div>`).join('')}</div>
      ${dates.size>7 ? sub('另有 '+(dates.size-7)+' 个发布日') : ''}
      ${problems.length ? '<div class="sc-error">'+problems.length+' 条需调整 · '+esc(problems[0].issue)+'</div>' : ''}
      ${tasks.some(t=>t.locked) ? sub('已保留 '+tasks.filter(t=>t.locked).length+' 条手动锁定时间。') : ''}`;
  }
  function render(tasks,distribution) {
    base=tasks; spread=distribution;
    const periods=[...new Set(tasks.map(t=>t.platform))].map(id=>platformName(id)+'需提前 '+time.leadHours(id)+' 小时至 7 天。').join('');
    const now = rule.mode==='now';
    const options = option('','选择排期模板',selectedTemplate)+templates.map((t,i)=>option(String(i),t.name,selectedTemplate)).join('');
    get('head').innerHTML=pad('<h2>发布排期</h2>'+
      row(`<select id="sc-template" aria-label="排期模板">${options}</select>`+
        (selectedTemplate!=='' ? link('sc-delete-template','删除模板'):'')+(!now?link('sc-template','存为模板'):'')));
    get('filters').innerHTML=`<div class="sc-choices">${Object.entries(formats).map(([key,[name,help]])=>
      btn('sc-mode',icon(key)+'<span><b>'+name+'</b>'+sub(help)+'</span>','sc-choice',attr(key)+' aria-pressed="'+(key===rule.mode)+'"')).join('')}</div>`;
    const scope = ['account','shared'].map((key,i)=>btn('sc-scope',i?'所有账号共用':'各账号独立','sc-chip',
      attr(key)+' aria-pressed="'+(key===rule.scope)+'"')).join('');
    const form = now ? '' :
      controls() + (rule.mode!=='once' ? block('排期范围',row(scope)+sub(rule.scope==='account'?
        '各账号从同一时间开始排期。':'所有账号共用时间表，每个时点一篇。')):'')+
      block('每日上限',row(input('number','cap',rule.cap,'min="0" max="10000" aria-label="每个账号每日上限"')+'条 / 账号')+
        sub('填 0 不限，计入其他计划的定时任务。'));
    get('list').innerHTML=now?'<div class="sc-now" id="qs-sc-estimate" aria-live="polite"></div>':`<div class="sc-layout"><div>${form}</div><aside><h3>排期预估</h3><div id="qs-sc-estimate" aria-live="polite"></div>
      <div class="sc-safety"><b>平台定时</b>${sub(periods+'平台接收后可关闭栖页。')}</div></aside></div>`;
    footer(now?'立即发布':'平台定时 · 北京时间',btn('back','上一步')+primary('review',(now?'核对任务':'生成排期并核对')+ui.icon('go')));
    estimate();
  }
  function readField(el) {
    const key = el.dataset.rule;
    if (!key) return;
    if (key.startsWith('slot')) rule.times[Number(key.slice(4))]=el.value;
    else rule[key] = ['amount','unit','days','cap'].includes(key) ? Number(el.value) : el.value;
    estimate();
  }
  function change(el) {
    if (el.id==='qs-together') {rule.together=el.checked; estimate(); return true;}
    if (el.id==='sc-template') {
      selectedTemplate=el.value;
      if (selectedTemplate!=='') {
        const config=templates[+selectedTemplate].config;
        rule={...defaults(),...structuredClone(config),date:rule.date,pins:rule.pins};
      }
      render(base,spread); return true;
    }
    if (el.dataset.rule) {readField(el); return true;}
    return false;
  }
  function ruleAction(key,id) {
    switch (key) {
      case 'sc-mode': rule.mode=id; selectedTemplate=''; break;
      case 'sc-scope': rule.scope=id; break;
      case 'sc-week':
        if (rule.weekdays.includes(+id)) rule.weekdays=rule.weekdays.filter(n=>n!==+id);
        else rule.weekdays.push(+id);
        break;
      case 'sc-slot': {
        const used = new Set(rule.times);
        const last = rule.times.at(-1) || '09:00';
        const start = Number(last.slice(0,2));
        for (let i=1;i<=24;i++) {
          const proposed = String((start+i)%24).padStart(2,'0')+last.slice(2);
          if (!used.has(proposed)) {rule.times.push(proposed);break;}
        }
        if (used.size===rule.times.length) rule.times.push('');
        break;
      }
      case 'sc-remove-slot': rule.times.splice(+id,1); break;
      case 'sc-skip': {
        const d=document.getElementById('sc-exclude').value;
        time.parse(d+'T00:00');
        if (!rule.skip.includes(d)) rule.skip.push(d);
        break;
      }
      case 'sc-undo-skip': rule.skip=rule.skip.filter(d=>d!==id); break;
      case 'sc-template':
        openModal('保存排期模板',field('模板名称',input('text','name','','maxlength="36" placeholder="例如 每天早晚各一篇"'))+
          '<div class="qs-full">'+sub('不保存起始日期、跳过日期和单篇改动。')+'</div>',
          btn('dismiss','取消')+primary('sc-store','保存模板'));
        return;
      case 'sc-store': {
        const name=document.getElementById('sc-name').value.trim();
        if (!name || templates.some(t=>t.name===name)) throw new Error('请填写未使用的模板名称。');
        const {date,pins,skip,...config}=rule;
        templates.push({name,config:structuredClone(config)});
        localStorage.setItem(templateKey,JSON.stringify(templates));
        selectedTemplate=String(templates.length-1);
        dialog.close(); notify('已保存排期模板。'); break;
      }
      case 'sc-delete-template':
        openModal('删除排期模板','<div class="qs-full">确定删除「'+esc(templates[+selectedTemplate].name)+'」？已确认的任务不受影响。</div>',
          btn('dismiss','取消')+primary('sc-delete','删除')); return;
      case 'sc-delete':
        templates.splice(+selectedTemplate,1);
        localStorage.setItem(templateKey,JSON.stringify(templates));
        selectedTemplate=''; dialog.close(); break;
    }
    render(base,spread);
  }

  function review(tasks,removed=[],timed=true) {
    previewRows=tasks;
    const all=[...tasks,...removed];
    const accounts = new Map(all.map(t=>[t.profileId,platformName(t.platform)+' · '+t.profileName]));
    const keys=new Set(tasks.map(t=>t.key));
    for (const k of picked) if (!keys.has(k)) picked.delete(k);
    if (!accounts.has(accountFilter)) accountFilter='';
    const days=timed?[...new Set(all.map(t=>time.date(t.scheduledAt)))].sort():[];
    if (!days.includes(dayFilter)) dayFilter='';
    return row(`${timed?`<select id="sc-review-day" aria-label="按日期筛选">${option('','全部日期',dayFilter)+days.map(d=>option(d,d,dayFilter)).join('')}</select>`:''}
      <select id="sc-review-account" aria-label="按账号筛选">${option('','全部账号',accountFilter)+[...accounts].map(([id,n])=>option(id,n+' · '+id.slice(0,6),accountFilter)).join('')}</select>`);
  }
  function filter(tasks) {
    matches=tasks.filter(t=>(!dayFilter||dayFilter===time.date(t.scheduledAt))&&(!accountFilter||t.profileId===accountFilter))
      .sort((a,b)=>a.scheduledAt-b.scheduledAt);
    return matches;
  }
  function selection(timed,removed,removedView) {
    if (removedView) return '';
    const pickedRepeats=previewRows.some(t=>picked.has(t.key)&&t.repeatToken);
    return `<div class="qs-bulk">${row(link('sc-pick','全选 '+matches.length+' 条')+
      (picked.size ? link('sc-unpick','清空选择')+link('rv-remove-selected','移出所选 '+picked.size+' 条')+
        (pickedRepeats?link('rv-allow-selected','允许所选重复发布')+link('rv-skip-selected','跳过所选重复'):'')+
        (timed?link('sc-shift','批量调整 '+picked.size+' 条'):'') : ''))}
      ${timed?row((removed.length?link('sc-fill','自动补位'):'')+
        (previewRows.some(t=>t.issue&&!t.locked)?link('sc-postpone','顺延异常时间'):'')+
        link('sc-replan','重新排期')+(previewRows.some(t=>t.locked)?link('sc-unlock-all','解除全部锁定'):'')):''}</div>`;
  }
  function reviewRow(t,previous) {
    const box=`<input type="checkbox" aria-label="选择 ${esc(t.title)}" data-tick="${esc(t.key)}" ${picked.has(t.key)?'checked':''}>`;
    if(t.scheduledAt==null) return {tick:box};
    const d=time.date(t.scheduledAt), at=time.format(t.scheduledAt).slice(11);
    const heading = d===previous ? '' : `<div class="sc-day-head">${d}　星期${week[time.weekday(t.scheduledAt)]}</div>`;
    const tick = `${box}
      <div class="sc-clock">${at}${t.locked?sub('已锁定'):''}</div>`;
    return {d,heading,tick,actions:link('sc-edit','改时间',t.timeKey)+(t.locked?link('sc-unlock','解锁',t.timeKey):'')};
  }
  function reviewChange(field) {
    if (field.dataset.tick) {
      if (field.checked) picked.add(field.dataset.tick);
      else picked.delete(field.dataset.tick);
      return 'tick';
    }
    if (field.id==='sc-review-day') {dayFilter=field.value;return 'filter';}
    if (field.id==='sc-review-account') {accountFilter=field.value;return 'filter';}
    return '';
  }
  let adjustment;
  async function reviewAction(key,id,regenerate,redraw,removed) {
    const next = {...rule.pins};
    switch (key) {
      case 'sc-pick': for(const t of matches) picked.add(t.key); return redraw();
      case 'sc-unpick': picked.clear(); return redraw();
      case 'sc-edit': {
        const t=previewRows.find(t=>t.timeKey===id);
        adjustment=[id];
        return openModal('修改发布时间',`<div class="qs-full"><strong>${esc(t.title)}</strong>${sub(platformName(t.platform)+' · '+t.profileName+' · 北京时间')}</div>
          <label class="qs-field qs-full">平台定时时间<input id="sc-edit-time" type="datetime-local" value="${time.format(t.scheduledAt)}"></label>
          <div class="qs-full">${sub('手动调整后自动锁定。')}</div>`,btn('dismiss','取消')+primary('sc-apply-time','保存时间'));
      }
      case 'sc-apply-time': {
        const v=document.getElementById('sc-edit-time').value;
        time.validate(time.parse(v),Date.now(),previewRows.find(t=>t.timeKey===adjustment[0])?.platform); next[adjustment[0]]=v; break;
      }
      case 'sc-shift':
        adjustment=previewRows.filter(t=>picked.has(t.key));
        return openModal('批量调整 '+adjustment.length+' 条任务',`<div class="qs-full qs-row">
          <select id="sc-direction" aria-label="移动方向"><option value="1">延后</option><option value="-1">提前</option></select>
          <input type="number" id="sc-delta" aria-label="偏移量" min="1" max="10080" value="1">
          <select id="sc-duration" aria-label="偏移单位"><option value="60">小时</option><option value="1">分钟</option><option value="1440">天</option></select>
          </div><div class="qs-full">${sub('调整并锁定全部已选项，含筛选外任务。')}</div>`,btn('dismiss','取消')+primary('sc-apply-shift','应用调整'));
      case 'sc-apply-shift': {
        const value=key=>Number(document.getElementById('sc-'+key).value);
        const minutes=value('delta')*value('duration');
        if (!Number.isInteger(value('delta')) || minutes<1 || minutes>10080) throw new Error('请选择 1 分钟至 7 天的偏移量。');
        for (const t of adjustment) next[t.timeKey]=time.format(t.scheduledAt+value('direction')*minutes*time.minute);
        break;
      }
      case 'sc-fill': case 'sc-postpone': {
        const fill=key==='sc-fill';
        const changes=fill?time.compact(previewRows,removed,current(),await request('reservations')):
          time.postpone(previewRows,current(),await request('reservations'));
        const n=Object.keys(changes).length;
        if(!n) throw new Error(fill?'没有可前移的未锁定任务。':'没有可顺延的时段，请手动改时间或调整排期规则。');
        Object.assign(next,changes);
        notify('已'+(fill?'补位':'顺延')+n+' 条，调整结果已锁定，请核对后提交。');
        break;
      }
      case 'sc-unlock': delete next[id]; break;
      case 'sc-unlock-all': for (const k of Object.keys(next)) delete next[k]; break;
    }
    const before=rule.pins;
    rule.pins=next;
    try { await regenerate(true); } catch(err) { rule.pins=before; throw err; }
    if (dialog.open) dialog.close();
  }

  let focus=time.date(Date.now()), view='month', calendarAccount='', selectedDate='', periodRows=[];
  function calendarRange() {
    const at=time.parse(focus+'T00:00');
    const start=view==='week' ? at-(time.weekday(at)+6)%7*time.day : time.parse(focus.slice(0,7)+'-01T00:00');
    const first=view==='month' ? start-(time.weekday(start)+6)%7*time.day : start;
    const end=first+(view==='week'?7:view==='list'?32:42)*time.day;
    return {start,first,end};
  }
  function calendarAction(key,id) {
    if (key==='cal-date') {selectedDate=selectedDate===id?'':id;return;}
    if (key==='cal-account') {calendarAccount=id;return;}
    if (key==='cal-today') focus=time.date(Date.now());
    else if (key==='cal-view') view=id;
    else if (key==='cal-period') {
      const {start}=calendarRange();
      focus=time.date(start+(view==='week'?7*Number(id):Number(id)===1?32:-1)*time.day);
    }
    selectedDate='';
  }
  async function calendar(isCurrent,searchText) {
    const {start,first,end}=calendarRange();
    const list=await request('calendar',{start:first,end});
    if (!isCurrent()) return;
    const accounts=new Map(list.map(t=>[t.profileId,platformName(t.platform)+' · '+t.profileName]));
    if (!accounts.has(calendarAccount)) calendarAccount='';
    const month=time.date(start).slice(0,7);
    const period=view==='week'?time.date(first)+' 至 '+time.date(end-time.day):month.replace('-',' 年 ')+' 月';
    const views=['month','week','list'].map((v,i)=>btn('cal-view',['月','周','列表'][i],'sc-chip',attr(v)+' aria-pressed="'+(view===v)+'"')).join('');
    get('head').innerHTML=pad(row(btn('cal-period',ui.icon('prev'),'qs-link',attr('-1')+' aria-label="上一期"')+
      '<h2>'+period+'</h2>'+btn('cal-period',ui.icon('next'),'qs-link',attr('1')+' aria-label="下一期"')+link('cal-today','今天'))+row(views));
    get('filters').innerHTML=`<div class="qs-row qs-tools">${ui.search('搜索标题、账号或编号')}
      <select id="sc-cal-account" aria-label="日历账号">${option('','全部账号',calendarAccount)+[...accounts].map(([id,n])=>option(id,n,calendarAccount)).join('')}</select>
      <small>北京时间</small></div>`;
    const today=time.date(Date.now());
    const byDate=new Map();
    const data=list.filter(t=>(!calendarAccount || t.profileId===calendarAccount) &&
      [t.title,platformName(t.platform),t.profileName,t.profileId].join(' ').toLowerCase().includes(searchText.toLowerCase()));
    for(const t of data) {
      const d=time.date(t.scheduledAt);
      if (!byDate.has(d)) byDate.set(d,[]);
      byDate.get(d).push(t);
    }
    let grid='';
    if (view!=='list') {
      grid='<div class="sc-grid">'+[1,2,3,4,5,6,0].map(i=>'<span>周'+week[i]+'</span>').join('');
      for(let at=first;at<end;at+=time.day) {
        const d=time.date(at), jobs=byDate.get(d)||[];
        const issues=jobs.filter(j=>['verify','blocked'].includes(j.state)).length;
        const within=view==='week'||d.startsWith(month);
        const accepted=jobs.filter(j=>['scheduled','published'].includes(j.state)).length;
        grid+=btn('cal-date','<b>'+parseInt(d.slice(8),10)+'</b>'+(jobs.length?
          '<small>'+jobs.length+' 条 · '+(issues?issues+' 异常':accepted+' 已确认')+'</small>':''),
        'sc-cell'+(within?'':' sc-out')+(d===today?' sc-today':'')+(issues?' sc-attention':''),attr(d)+' aria-pressed="'+(d===selectedDate)+'"');
      }
      grid+='</div>';
    }
    periodRows=data.filter(t=>selectedDate?time.date(t.scheduledAt)===selectedDate:view==='week'||time.date(t.scheduledAt).startsWith(month));
    get('list').innerHTML=grid+'<div class="sc-day-head">'+(selectedDate||'本期排期')+' · '+periodRows.length+' 条'+
      (selectedDate?link('cal-date','显示本期',selectedDate):'')+'</div><div id="qs-cal-list"></div>';
    ui.listCalendar(periodRows);
    footer(sub('已定时的作品请在对应平台修改或撤销。'),primary('new-batch',ui.icon('plus')+'新建发布'));
  }
  return {picked,clearFilters:()=>{dayFilter='';accountFilter='';},reset,resetReview,current,render,readField,change,ruleAction,review,filter,selection,reviewRow,reviewChange,reviewAction,
    calendar,calendarAction,refresh:async()=>{reservations=await request('reservations');}};
};
