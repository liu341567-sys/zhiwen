'use strict';

// This function is serialized into the isolated world. The only final button
// it can return belongs to a verified Baijiahao scheduling dialog.
async function openSchedule(inspector, target, {until,check,mark,delay,unique,notices,validate}) {
  const {find,label,visible,enabled,dialogs,scheduleButtons} = inspector;
  const [ymd,hm] = target.split('T');
  const [year,month,day] = ymd.split('-').map(Number);
  const [hour,minute] = hm.split(':').map(Number);
  const exact = value => /^定时(发布|发文)$/.test(value);
  const matchesDate = value => {
    const s = value.replace(/\s+/g,'').replace(/^(今天|明天|后天)[(（]?/,'').replace(/[)）]$/,'');
    const parts = s.match(/^(?:(\d{4})[-/.年])?(\d{1,2})[-/.月](\d{1,2})日?$/);
    return !!parts && (!parts[1] || Number(parts[1])===year) && +parts[2]===month && +parts[3]===day;
  };
  const matches = (kind,text) => {
    if (!text) return false;
    if (kind==='date') return matchesDate(text);
    const parts = text.trim().match(kind==='hour' ? /^(\d{1,2})(点|时)?$/ : /^(\d{1,2})分?$/);
    return !!parts && Number(parts[1])===(kind==='hour' ? hour : minute);
  };
  mark('open-schedule');
  const opener = await until(()=>!dialogs().length && unique(scheduleButtons().filter(enabled)),
    '未识别唯一可用的百家号「定时发布」入口，请检查账号权限或采集页面。',5500);
  validate();
  opener.click();
  const modal = await until(()=>{
    const m = unique(dialogs());
    return m && /定时(发布|发文)/.test(label(m)) && m;
  },'未找到百家号定时发文弹窗，已停止。',6500);

  function guard() {
    check();
    if (unique(dialogs()) !== modal || !visible(modal)) throw new Error('百家号定时窗口已改变，已停止。');
  }
  function controls() {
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
    const item = unique(find('.cheetah-select-selection-item,.ant-select-selection-item',el));
    return item ? label(item) || item.title : '';
  }
  function setNative(el,value) {
    if (!enabled(el)) throw new Error('定时输入框不可用。');
    const proto = el.matches('select') ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
    if (!el.checkValidity()) throw new Error('目标时间超出账号允许范围。');
  }
  function blocked(el) {
    return !enabled(el) || !!el.closest('[aria-disabled=true],[class*="cell-disabled"],[class*="option-disabled"],[class*="select-disabled"]');
  }
  async function pickDate(el) {
    if (el.type === 'date') return setNative(el,ymd);
    el.focus();
    el.click();
    const picker = await until(()=>unique(find('.cheetah-picker-dropdown,.ant-picker-dropdown,.cheetah-calendar-picker-container')),
      '未识别日期面板，请检查平台定时范围。',3500);
    for (let i=0;i<2;i++) {
      guard();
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
      const next = unique(find('.cheetah-picker-header-next-btn,.ant-picker-header-next-btn',picker));
      if (i || !next || blocked(next)) break;
      next.click();
      await delay(350);
    }
    throw new Error('目标日期不可选，未提交定时任务。');
  }
  async function pick(kind) {
    guard();
    const el = controls()[kind];
    const failure = '百家号未提供所选' + ({date:'日期',hour:'小时',minute:'分钟'})[kind] + '，请调整时间或检查平台限制。';
    if (!el) throw new Error('未识别唯一的定时控件。');
    if (blocked(el) && !(el.readOnly && !el.disabled && el.getAttribute('aria-disabled')!=='true' && kind==='date')) throw new Error(failure);
    if (matches(kind,selected(el))) return;
    if (el.matches('select')) {
      const option = unique([...el.options].filter(n=>!n.disabled && matches(kind,n.textContent)));
      if (!option) throw new Error(failure);
      setNative(el,option.value);
    } else if (kind==='date' && el.matches('input:not([role=combobox])')) {
      await pickDate(el);
    } else {
      const handle = el.querySelector('.cheetah-select-selector,.ant-select-selector') || el;
      for (const event of ['mousedown','mouseup','click']) handle.dispatchEvent(new MouseEvent(event,{bubbles:true,button:0,cancelable:true}));
      const dropdown = await until(()=>unique(find('.cheetah-select-dropdown,.ant-select-dropdown').filter(n=>
        !n.matches('[class*="dropdown-hidden"]'))) || unique(find('[role=listbox]')),
      '未能打开定时时间选项。',3200);
      const scroller = dropdown.querySelector('.rc-virtual-list-holder,.cheetah-select-virtual-list-holder,[class*="virtual-list-holder"]:not([class*="inner"])');
      if (scroller) { scroller.scrollTop=0; await delay(100); }
      let chosen;
      for (let i=0;i<65;i++) {
        guard();
        const options = find('.cheetah-select-item-option,.ant-select-item-option',dropdown);
        chosen = unique((options.length ? options : find('[role=option],li',dropdown)).filter(n=>
          !blocked(n) && matches(kind,label(n))));
        if (chosen || !scroller || scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-1) break;
        scroller.scrollTop += Math.max(24,scroller.clientHeight-24);
        await delay(90);
      }
      if (!chosen) throw new Error(failure);
      chosen.click();
    }
    await until(()=>matches(kind,selected(controls()[kind])),failure,3000);
    await delay(230);
  }

  mark('set-schedule');
  await until(()=>controls().combined || controls().date,'未识别定时日期输入框。',3500);
  if (controls().combined) setNative(controls().combined,target);
  else {
    await pick('date');
    if (controls().time) setNative(controls().time,hm);
    else { await pick('hour'); await pick('minute'); }
  }
  function verifiedButton() {
    guard();
    validate();
    const c = controls();
    const good = c.combined ? selected(c.combined)===target :
      matches('date',selected(c.date)) && (c.time ? selected(c.time)===hm :
        matches('hour',selected(c.hour)) && matches('minute',selected(c.minute)));
    const button = unique(find('button',modal).filter(n=>exact(label(n)) && enabled(n)));
    if (!good || !button || find('[aria-invalid=true],.cheetah-form-item-explain-error,input:invalid',modal).length ||
        /验证码|安全验证|立即发布|声明原创|授权协议/.test(label(modal))) {
      throw new Error('定时日期、时分或确认按钮无法核实，未提交。');
    }
    return button;
  }
  mark('verify-schedule');
  await delay(450);
  const original = verifiedButton();
  return async () => {
    const button = verifiedButton();
    if (button !== original) throw new Error('定时确认按钮已变化。');
    const before = new Map(notices().map(n=>[n,label(n)]));
    mark('confirm-schedule');
    button.click();
    mark('schedule-receipt');
    return until(()=>{
      for (const n of notices()) {
        const value = label(n);
        if (before.get(n)===value || !/^(?:文章)?(?:定时(?:发布|发文|任务)?(?:设置|提交)?成功|已成功设置定时发布|已设置定时发布|已定时发布)(?:$|[！!，,。：:])/.test(value)) continue;
        if (/失败|未成功|取消|异常|错误|立即发布|不支持/.test(value)) continue;
        const times = value.matchAll(/(\d{1,2})[:：点时](\d{1,2})分?/g);
        const dates = value.matchAll(/(?:\d{4}[-/.年])?\d{1,2}[-/.月]\d{1,2}日?/g);
        if ([...times].some(t=>+t[1]!==hour || +t[2]!==minute) || [...dates].some(d=>!matchesDate(d[0]))) continue;
        return {receipt:'百家号已确认定时发布'};
      }
    },'未收到百家号明确的定时回执。',24000);
  };
}

module.exports = { openSchedule };
