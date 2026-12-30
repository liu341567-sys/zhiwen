'use strict';

// This function is serialized into the isolated world. The only final button
// it can return belongs to a verified platform scheduling dialog.
async function openSchedule(inspector, target, {until,check,mark,delay,unique,notices,validate,confirmPreview}) {
  const {find,label,visible,enabled,dialogs,scheduleButtons} = inspector;
  const toutiao=inspector.platform==='toutiao';
  const name=toutiao?'今日头条':'百家号';
  const [ymd,hm] = target.split('T');
  const [year,month,day] = ymd.split('-').map(Number);
  const [hour,minute] = hm.split(':').map(Number);
  const exact = value => /^定时(发布|发文)$/.test(value);
  const matchesDate = value => {
    const s = value.replace(/\s+/g,'').replace(/^(今天|明天|后天)[(（]?/,'').replace(/[(（]?(?:星期|周)[一二三四五六日天][)）]?$/,'').replace(/[)）]$/,'');
    const parts = s.match(/^(?:(\d{4})[-/.年])?(\d{1,2})[-/.月](\d{1,2})日?$/);
    return !!parts && (!parts[1] || Number(parts[1])===year) && +parts[2]===month && +parts[3]===day;
  };
  const clockNumber = (kind,text) => {
    if (kind==='minute' && text==='整点') return 0;
    const parts = text.trim().match(kind==='hour' ? /^(\d{1,2})(点|时)?$/ : /^(\d{1,2})(?:分钟?)?$/);
    return parts ? Number(parts[1]) : null;
  };
  const matches = (kind,text) => !!text && (kind==='date' ? matchesDate(text) :
    clockNumber(kind,text)===(kind==='hour' ? hour : minute));
  mark('open-schedule');
  const opener = await until(()=>!dialogs().length && unique(scheduleButtons().filter(enabled)),
    '未识别唯一可用的'+name+'「定时发布」入口，请检查账号权限或采集页面。',5500);
  validate();
  opener.click();
  const modal = await until(()=>{
    const m = unique(dialogs());
    return inspector.timingPanel(m) && m;
  },'未找到'+name+'定时设置，已停止。',toutiao?12000:6500);

  function guard() {
    check();
    if (unique(dialogs()) !== modal || !visible(modal)) throw new Error(name+'定时窗口已改变，已停止。');
  }
  function controls() {
    if (toutiao) {
      const scope=unique(find('.common-timing-picker',modal)) || modal;
      const groups=find('.byte-select,select',scope).filter(n=>!n.parentElement.closest('.byte-select'));
      const part=(key,i)=>unique(find('.'+key+'-select',scope)) || (groups.length===3 && groups[i]);
      return {date:part('day',0),hour:part('hour',1),minute:part('minute',2),
        combined:unique(find('input[type=datetime-local]',scope)),time:unique(find('input[type=time]',scope))};
    }
    const groups = find('.cheetah-select,.ant-select,select',modal).filter(el=>!el.parentElement.closest('.cheetah-select,.ant-select'));
    const byId = key => {
      const n = modal.querySelector('#select-'+key);
      const el = n?.closest('.cheetah-select,.ant-select') || n;
      return visible(el) ? el : null;
    };
    const date = byId('date') || unique(find('input[type=date],.cheetah-picker input,.ant-picker input,input[placeholder*="日期"]',modal)) ||
      (groups.length===3 ? groups[0] : null) ||
      unique(find('input',modal).filter(n=>!n.closest('.cheetah-select,.ant-select') &&
        !n.matches('[role=combobox],[type=time],[type=datetime-local],#select-hour,#select-minute')));
    const pair = groups.filter(n=>n!==date);
    return {date, hour:byId('hour') || (pair.length===2 && pair[0]),minute:byId('minute') || (pair.length===2 && pair[1]),
      time:unique(find('input[type=time]',modal)), combined:unique(find('input[type=datetime-local]',modal))};
  }
  function selected(el) {
    if (!el || !visible(el)) return '';
    if (el.matches('select')) return el.selectedOptions[0]?.textContent.trim() || '';
    if (el.matches('input')) return el.value;
    if (toutiao) {
      const view=unique(find('.byte-select-view-value',el)) || unique(find('.byte-select-view',el)) || el;
      return label(view) || view.querySelector('input')?.value || view.title;
    }
    const item = unique(find('.cheetah-select-selection-item,.ant-select-selection-item',el));
    return item ? label(item) || item.title : '';
  }
  // Only these local, fixed reasons can be retried or included in a report.
  // Page, login, draft and dialog guards must always abort immediately.
  class SelectionError extends Error {
    constructor(reason,retry = false) {
      super(reason);
      this.retry = retry;
    }
  }
  const fields = {date:'日期',hour:'小时',minute:'分钟',time:'时间',combined:'日期和时间'};
  const maxAttempts = 3;
  const disabled = '[aria-disabled=true],[class*="cell-disabled"],[class*="option-disabled"],[class*="select-disabled"]';
  const blocked = el => !enabled(el) || el.matches(':disabled') || !!el.closest(disabled);
  const unavailable = el => el.matches('input[readonly]:not([role=combobox])') ?
    el.matches(':disabled') || !!el.closest(disabled) :
    blocked(el) || !!el.querySelector('input:disabled,[role=combobox][aria-disabled=true]');
  async function waitFor(read,ms) {
    const end = Date.now()+ms;
    do {
      guard();
      const value = read();
      if (value) return value;
      await delay(100);
    } while (Date.now()<end);
    return null;
  }
  function setNative(el,value) {
    if (blocked(el)) throw new SelectionError('输入框不可用');
    const proto = el.matches('select') ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
    if (!el.checkValidity()) throw new SelectionError('超出账号允许范围');
  }
  async function pickDate(el) {
    if (el.type === 'date') return setNative(el,ymd);
    const panels = () => find('.cheetah-picker-dropdown,.ant-picker-dropdown,.cheetah-calendar-picker-container')
      .filter(n=>!n.matches('[class*="dropdown-hidden"],[class*="-leave"]'));
    const previous = new Set(panels());
    el.focus();
    el.click();
    const picker = await waitFor(()=>unique(panels().filter(n=>!previous.has(n))),3200);
    if (!picker) throw new SelectionError('日期面板未打开',true);
    for (let i=0;i<2;i++) {
      guard();
      if (!await waitFor(()=>find('td[title],[role=gridcell][title],[data-date],.cheetah-picker-cell-in-view,.ant-picker-cell-in-view',picker).length,2500))
        throw new SelectionError('日历未加载完成',true);
      const cells = find('td[title],[role=gridcell][title],[data-date]',picker);
      let candidates = cells.filter(n=>matchesDate(n.title || n.dataset.date));
      // Some versions expose a numeric day only. Never choose between
      // two months just by position or by matching a day number alone.
      if (!candidates.length) {
        const header = unique(find('.cheetah-picker-header-view,.ant-picker-header-view',picker));
        const shown = header && label(header).match(/^(\d{4})年(\d{1,2})月$/);
        if (shown && +shown[1]===year && +shown[2]===month) {
          candidates = find('.cheetah-picker-cell-in-view,.ant-picker-cell-in-view',picker)
            .filter(n=>!n.title && !n.dataset.date && label(n)===String(day));
        }
      }
      const valid = candidates.filter(n=>!blocked(n));
      if (valid.length===1) {
        valid[0].click();
        return;
      }
      if (candidates.length) throw new SelectionError(valid.length ? '日期不唯一' : '目标日期已禁用');
      const next = unique(find('.cheetah-picker-header-next-btn,.ant-picker-header-next-btn',picker));
      if (i || !next || blocked(next)) break;
      next.click();
      await delay(350);
    }
    throw new SelectionError('没有匹配的日期');
  }
  // Cheetah renders popup menus outside the dialog. A zero-height ARIA
  // listbox and its visible virtual list are siblings in the same popup.
  const popup = toutiao ? '.byte-select-popup,.byte-select-popup-inner,.byte-select-dropdown' : '.cheetah-select-dropdown,.ant-select-dropdown';
  const menuSelector = popup+',[role=listbox]';
  const linkAttrs = ['aria-controls','aria-owns','aria-activedescendant'];
  const linkSelector = linkAttrs.map(attr=>'['+attr+']').join(',');
  function menus() {
    return find(menuSelector).filter(n=>!n.parentElement.closest(menuSelector) &&
      !n.matches('[class*="dropdown-hidden"],[class*="-leave"]'));
  }
  function references(nodes) {
    const ids = new Set();
    for (const node of nodes) {
      for (const attr of linkAttrs) {
        for (const id of node.getAttribute(attr)?.match(/\S+/g) || []) ids.add(id);
      }
    }
    return ids;
  }
  function linked(menu,ids) {
    if (!ids.size) return false;
    if (ids.has(menu.id) || [...menu.querySelectorAll('[id]')].some(node=>ids.has(node.id))) return true;
    // Some builds put the referenced id on the portal containing the dropdown.
    for (let parent=menu.parentElement;parent && parent!==document.body && !parent.contains(modal);parent=parent.parentElement) {
      if (ids.has(parent.id)) return true;
    }
    return false;
  }
  function resolveMenu(el,previous) {
    const all = menus();
    const expanded = el.matches('.cheetah-select-open,.ant-select-open,.byte-select-open,.byte-select-focused,[aria-expanded=true]') ||
      !!el.querySelector('[aria-expanded=true]');
    const ids = references([el,...el.querySelectorAll(linkSelector)]);
    const result = (relation,menu=null) => ({relation,menu,expanded,count:all.length});
    if (!all.length) return result('absent');
    const direct = all.filter(n=>linked(n,ids) && (expanded || !previous.has(n)));
    // A dangling aria-controls reference is common with recreated portals.
    // Only consider a single newly opened popup, never a surviving sibling.
    const candidates = direct.length ? direct : all.filter(n=>!previous.has(n));
    if (candidates.length>1) return result('ambiguous');
    const menu = candidates[0];
    if (!menu) return result('unmatched');
    const others = references([...document.querySelectorAll(linkSelector)].filter(n=>!el.contains(n) &&
      n.matches('input,[role=combobox],.cheetah-select,.ant-select,.byte-select')));
    if (linked(menu,others)) return result('foreign');
    if (!direct.length && ids.size && !(expanded && menu.matches(popup))) return result('unmatched');
    // In a background window an enter animation can stay at opacity zero.
    // Require positive layout, explicit ownership and an open control then.
    const entering = expanded && direct.length && menu.matches('[class*="-enter"],[class*="-appear"]');
    if (!menu.offsetWidth || !menu.offsetHeight || (!entering && getComputedStyle(menu).opacity==='0')) return result('hidden');
    return result(direct.length?'linked':ids.size?'recovered':'new',menu);
  }
  function toggle(el) {
    const handle = el.querySelector('.cheetah-select-selector,.ant-select-selector,.byte-select-view') || el;
    for (const event of ['mousedown','mouseup','click'])
      handle.dispatchEvent(new MouseEvent(event,{bubbles:true,button:0,cancelable:true}));
  }
  // RC virtual lists may still display the old eight rows after scrollTop
  // changed. Never advance past an unrendered window, especially minute 00.
  function virtualSearch(kind,el,info) {
    const goal = kind==='minute' ? minute : kind==='hour' ? hour : null;
    const last = kind==='minute' ? 59 : 23;
    let holder, movedAt=0, lastRows='', keys=0, scrolls=0, cursor='', stuck=0, walking=false;
    const visited=new Set();
    return (menu,options) => {
      const list=menu.querySelector('[class*="virtual-list-holder"]:not([class*="inner"])');
      if (!list?.clientHeight || !options.length) return 100;
      const now=Date.now();
      const rows=options.map(label);
      const values=goal===null ? [] : rows.map(s=>clockNumber(kind,s)).filter(n=>n!==null);
      for (const n of values) visited.add(n);
      info.scan={distinct:visited.size,scrolls,keys};
      const fingerprint=rows.join('|');
      function move(top) {
        lastRows=fingerprint;
        movedAt=now;
        list.scrollTop=top;
        list.dispatchEvent(new Event('scroll'));
        scrolls++;
      }
      const end=Math.max(0,list.scrollHeight-list.clientHeight);
      if (holder!==list) {
        holder=list;
        walking=false;
        stuck=0;
        // Start near the requested clock value, including both endpoints.
        // This is only a scroll hint. The menu may omit or disable options.
        move(goal===null ? 0 : Math.round(end*goal/last));
        return 100;
      }
      const before=goal===0 || (values.length && goal<Math.min(...values));
      const unchanged=lastRows===fingerprint;
      if (!unchanged && goal!==0 && walking && stuck) { walking=false; stuck=0; }
      if (!walking && unchanged && now-movedAt<650) return 80;
      if (!walking && scrolls<65) {
        const delta=Math.max(1,Math.floor(list.clientHeight*0.65));
        const next=goal===0 ? 0 : goal===last ? end :
          before ? Math.max(0,list.scrollTop-delta) : Math.min(end,list.scrollTop+delta);
        if (Math.abs(next-list.scrollTop)>1 && (!unchanged || scrolls===1 || !values.length)) {
          move(next);
          return 90;
        }
      }
      // Some Cheetah builds only move their rendered window in response to
      // combobox navigation. Walk the real cursor, never assume index=value.
      // Only an exact, enabled, rendered option is clicked by the caller.
      const input=el.querySelector('input[role=combobox],input[id^="select-"]');
      if (!values.length || !info.menu.expanded || !input || keys>=60 || stuck>=3) return 100;
      if (document.activeElement!==input) {
        input.focus({preventScroll:true});
        if (document.activeElement!==input) stuck++;
        return 60;
      }
      const active=input.getAttribute('aria-activedescendant') || '';
      const highlighted=menu.querySelector('.cheetah-select-item-option-active,.ant-select-item-option-active') ||
        (active && document.getElementById(active));
      const value=highlighted && menu.contains(highlighted) ? clockNumber(kind,label(highlighted)) : null;
      if (value===goal) return 80;
      const state=active+'|'+value+'|'+fingerprint;
      if (cursor===state) {
        if (now-movedAt<220) return 60;
        stuck++;
      } else stuck=0;
      cursor=state;
      walking=true;
      movedAt=now;
      const up=value===null ? before : value>goal;
      const key=up?'ArrowUp':'ArrowDown', code=up?38:40;
      for (const type of ['keydown','keyup'])
        input.dispatchEvent(new KeyboardEvent(type,{key,code:key,keyCode:code,which:code,bubbles:true,cancelable:true}));
      keys++;
      return 50;
    };
  }
  async function choose(kind,el,attempt,info) {
    const native = el.matches('select');
    const previous = new Set(native ? [] : menus());
    if (!native && !resolveMenu(el,previous).menu) toggle(el);
    let menu, seen = false;
    const advance=virtualSearch(kind,el,info);
    let fresh, freshSince;
    const read = () => {
      if (controls()[kind]!==el) throw new SelectionError('控件已刷新',true);
      if (unavailable(el)) throw new SelectionError('控件已禁用');
      if (native) return [...el.options];
      const state = resolveMenu(el,previous);
      menu = state.menu;
      info.menu = {relation:state.relation,count:state.count,expanded:state.expanded};
      if (menu!==fresh) { fresh=menu; freshSince=Date.now(); }
      if (!menu || menu.matches('[aria-busy=true]')) return [];
      // Allow the real list link or another pending popup to appear first.
      if (state.relation!=='linked' && Date.now()-freshSince<200) return [];
      const options = find('.cheetah-select-item-option,.ant-select-item-option,.byte-select-option',menu);
      if (options.length) return options;
      return find('[role=option],li',menu).filter(n=>{
        const list = n.closest('[role=listbox]');
        return !list || list.getBoundingClientRect().height>0;
      });
    };
    // Wait for real options, not just the popup shell. Re-read on each
    // poll so replaced menus, partial lists and virtual rows can settle.
    const start = Date.now();
    do {
      guard();
      const options = read();
      if (info.menu) info.menu.options=options.length;
      seen ||= options.length>0;
      const matching = options.filter(n=>matches(kind,label(n)));
      if (matching.length>1) throw new SelectionError('匹配到多个选项');
      if (matching.length) {
        const option = matching[0];
        if (blocked(option)) throw new SelectionError('目标选项已禁用');
        if (native) setNative(el,option.value);
        else option.click();
        return;
      }
      await delay(menu ? advance(menu,options) : 100);
    } while (Date.now()-start<Math.min(9500,3000+(info.scan?.scrolls||0)*300+(info.scan?.keys||0)*60));
    guard();
    if (info.menu?.relation==='ambiguous') throw new SelectionError('无法确定对应的下拉菜单');
    if (info.menu?.relation==='foreign') throw new SelectionError('菜单与其他控件关联');
    if (info.menu?.relation==='hidden') throw new SelectionError('下拉菜单尚不可见',true);
    if (info.menu?.relation==='unmatched') throw new SelectionError('菜单已出现，未能确认与当前控件的关联',true);
    const reason = !native && !menu ? '下拉菜单未打开' : !seen ? '选项未加载完成' : '没有匹配的选项';
    // Close only the current field's popup before retrying. Escape could
    // dismiss the entire dialog. The platform submit is outside this loop.
    if (attempt<maxAttempts && menu && controls()[kind]===el && !unavailable(el) &&
        resolveMenu(el,previous).menu===menu) {
      toggle(el);
      await waitFor(()=>!menus().includes(menu),600);
    }
    throw new SelectionError(reason,true);
  }
  function correct(kind,el) {
    if (!el || unavailable(el)) return false;
    if (el.matches('select') && (!el.selectedOptions.length || blocked(el.selectedOptions[0]))) return false;
    if (kind==='combined') return selected(el)===target;
    if (kind==='time') return selected(el)===hm;
    return matches(kind,selected(el));
  }
  async function pick(kind) {
    for (let attempt=1;attempt<=maxAttempts;attempt++) {
      guard();
      validate();
      const info = {field:kind,attempt};
      mark('set-schedule',info);
      try {
        // Changing the date or hour can temporarily disable the next field.
        const el = await waitFor(()=>{
          const control = controls()[kind];
          return control && !unavailable(control) && control;
        },2000);
        if (!el && controls()[kind]) throw new SelectionError('控件已禁用');
        if (!el) throw new SelectionError('未识别到唯一控件',true);
        if (correct(kind,el)) return;
        if (kind==='combined' || kind==='time') setNative(el,kind==='combined' ? target : hm);
        else if (kind==='date' && el.matches('input:not([role=combobox])')) await pickDate(el);
        else await choose(kind,el,attempt,info);
        if (!await waitFor(()=>correct(kind,controls()[kind]),2500))
          throw new SelectionError('回读与排期不符',true);
        await delay(230);
        return;
      } catch (error) {
        if (!(error instanceof SelectionError)) throw error;
        mark('set-schedule',{...info,reason:error.message});
        if (!error.retry || attempt===maxAttempts)
          throw new Error(name+'定时'+fields[kind]+'选择失败（'+error.message+'），未提交。');
        await delay(250);
      }
    }
  }

  mark('set-schedule');
  const initial = await waitFor(()=>controls().combined || controls().date,3500);
  if (!initial) {
    mark('set-schedule',{field:'date',reason:'未识别到日期控件'});
    throw new Error('未识别定时日期输入框。');
  }
  if (controls().combined) await pick('combined');
  else {
    await pick('date');
    if (controls().time) await pick('time');
    else { await pick('hour'); await pick('minute'); }
  }
  function timeMatches(el) {
    const value=el.innerText || el.textContent;
    const date=value.match(/(?:\d{4}[-/.年])?\d{1,2}[-/.月]\d{1,2}日?/);
    const clock=value.match(/(\d{1,2})[:：点时](\d{1,2})分?/);
    return date && matchesDate(date[0]) && clock && +clock[1]===hour && +clock[2]===minute;
  }
  function verifiedButton() {
    guard();
    validate();
    const c = controls();
    const kinds = c.combined ? ['combined'] : c.time ? ['date','time'] : ['date','hour','minute'];
    const mismatch = kinds.find(kind=>!correct(kind,c[kind]));
    if (mismatch) {
      mark('verify-schedule',{field:mismatch,reason:'提交前回读与排期不符或控件不可用'});
      throw new Error(name+'定时'+fields[mismatch]+'无法核实，未提交。');
    }
    if (toutiao) {
      const summaries=find('.publish-time',modal);
      const inline=modal.matches('.common-timing-picker');
      if ((inline && summaries.length!==1) || summaries.some(n=>!timeMatches(n))) throw new Error('头条显示的定时时间与计划不符，未提交。');
    }
    const previews=inspector.timedPreview();
    const actions=find('button,[role=button]',modal).filter(n=>n!==opener && enabled(n) &&
      (exact(label(n)) || (toutiao && label(n)==='确认定时发布')));
    const button=previews.length ? unique(previews) : unique(actions);
    if (!button || !enabled(button) || find('[aria-invalid=true],.cheetah-form-item-explain-error,input:invalid',modal).length ||
        /验证码|安全验证|立即发布|声明原创|授权协议/.test(label(modal))) {
      throw new Error('定时日期、时分或确认按钮无法核实，未提交。');
    }
    return button;
  }
  mark('verify-schedule');
  await delay(450);
  const original = verifiedButton();
  const action = label(original);
  return async () => {
    const button = verifiedButton();
    if (button !== original || label(button)!==action) throw new Error('定时确认按钮已变化。');
    const before = new Map(notices().map(n=>[n,label(n)]));
    if (toutiao && label(button)==='预览并定时发布') {
      await confirmPreview(button,validate,timeMatches);
    } else {
      mark('confirm-schedule');
      button.click();
    }
    mark('schedule-receipt');
    return until(()=>{
      for (const n of notices()) {
        const value = label(n);
        if (before.get(n)===value || !/^(?:文章)?(?:定时(?:发布|发文|任务)?(?:设置|提交)?成功|已成功设置定时发布|已设置定时发布|已定时发布)(?:$|[！!，,。：:])/.test(value)) continue;
        if (/失败|未成功|取消|异常|错误|立即发布|不支持/.test(value)) continue;
        const times = value.matchAll(/(\d{1,2})[:：点时](\d{1,2})分?/g);
        const dates = value.matchAll(/(?:\d{4}[-/.年])?\d{1,2}[-/.月]\d{1,2}日?/g);
        if ([...times].some(t=>+t[1]!==hour || +t[2]!==minute) || [...dates].some(d=>!matchesDate(d[0]))) continue;
        return {receipt:name+'已确认定时发布'};
      }
    },'未收到'+name+'明确的定时回执。',24000);
  };
}

module.exports = { openSchedule };
