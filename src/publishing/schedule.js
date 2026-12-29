'use strict';

// Both the rule editor and the main-process confirmation use Beijing civil time.
// No clock on this computer dispatches a scheduled article at its target time.
(() => {
  const minute = 60000, hour = 60 * minute, day = 24 * hour, offset = 8 * hour;
  const format = at => new Date(at + offset).toISOString().slice(0,16);
  const date = at => format(at).slice(0,10);
  const weekday = at => new Date(at + offset).getUTCDay();
  function parse(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) throw new Error('请完整填写日期和时间。');
    const at = Date.parse(value + ':00+08:00');
    if (!Number.isSafeInteger(at) || format(at) !== value) throw new Error('日期或时间无效。');
    return at;
  }
  function clock(value) {
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('请完整填写时分。');
    return Number(value.slice(0,2))*hour + Number(value.slice(3))*minute;
  }
  function integer(n,min,max,msg) {
    if (!Number.isInteger(n) || n<min || n>max) throw new Error(msg);
    return n;
  }
  function problem(at,now=Date.now()) {
    if (!Number.isSafeInteger(at) || at%minute) return '定时时间无效';
    if (at < now + hour) return '距现在不足 1 小时';
    if (at > now + 7*day) return '超出 7 天预检范围';
    return '';
  }
  function validate(at,now) {
    const error = problem(at,now);
    if (error) throw new Error(error + '，请重新排期。');
  }
  function sequence(rule) {
    const start = parse(rule.date+'T00:00');
    if (rule.mode === 'once') {
      const at = start + clock(rule.time);
      return () => at;
    }
    if (rule.mode === 'interval') {
      const gap = integer(rule.minutes,1,10080,'间隔需为 1 分钟到 7 天。')*minute;
      const from = clock(rule.from), to = clock(rule.to), first = clock(rule.time);
      if (from > to || first < from || first > to) throw new Error('首次时间须在当天允许时段内，结束时间不能早于开始时间。');
      let at = start + first;
      return () => {
        const result = at;
        at += gap;
        const t = (at+offset)%day;
        if (t < from) at += from-t;
        else if (t > to) at += day-t+from;
        return result;
      };
    }
    if (rule.mode !== 'daily') throw new Error('请选择发布方式。');
    const stride = integer(rule.days,1,365,'重复周期须为 1–365 天。');
    if (!Array.isArray(rule.times) || !rule.times.length || rule.times.length>48) throw new Error('每天可设置 1–48 个时间点。');
    const times = rule.times.map(clock).sort((a,b)=>a-b);
    if (new Set(times).size !== times.length) throw new Error('每日时间点不能重复。');
    if (!Array.isArray(rule.weekdays) || !rule.weekdays.length || rule.weekdays.length>7) throw new Error('请至少选择一个星期。');
    const weekdays = new Set(rule.weekdays.map(n=>integer(n,0,6,'星期设置无效。')));
    if (!Array.isArray(rule.skip) || rule.skip.length>366) throw new Error('跳过日期设置无效。');
    const skip = new Set(rule.skip.map(s=>parse(s+'T00:00')));
    if (!Array.from({length:7},(_,i)=>weekday(start+i*day*stride)).some(n=>weekdays.has(n))) {
      throw new Error('起始日和周期无法落在所选星期，请调整。');
    }
    let d = start, index = 0;
    return () => {
      while (skip.has(d) || !weekdays.has(weekday(d))) d += stride*day;
      const result = d + times[index++];
      if (index === times.length) { index=0; d+=stride*day; }
      return result;
    };
  }

  function check(tasks,reserved,cap,now,allowTogether=false) {
    const occupied = new Set(), days = new Map(), same = new Map();
    function add(t) {
      const key = t.profileId+'|'+date(t.scheduledAt);
      let group = days.get(key);
      if (!group) { group={count:0,limit:cap}; days.set(key,group); }
      group.count++;
      if (t.scheduleCap) group.limit=group.limit ? Math.min(group.limit,t.scheduleCap) : t.scheduleCap;
      return t.profileId+'|'+t.scheduledAt;
    }
    function report(task,message) {
      const problems = task.issue ? task.issue.split(' · ') : [];
      if (!problems.includes(message)) task.issue = [...problems,message].join(' · ');
    }
    for (const t of reserved) occupied.add(add(t));
    for (const task of tasks) {
      const key = add(task);
      task.issue = problem(task.scheduledAt,now);
      if (occupied.has(key)) report(task,'与已有任务时间冲突');
      if (same.has(key) && !allowTogether) {
        report(task,'同账号时间重复');
        report(same.get(key),'同账号时间重复');
      }
      same.set(key,task);
    }
    for (const t of tasks) {
      const group = days.get(t.profileId+'|'+date(t.scheduledAt));
      if (group.limit && group.count>group.limit) report(t,'超过账号当日上限 ' + group.limit + ' 条');
    }
    return tasks;
  }

  function assign(tasks,rule,spread,reserved=[],now=Date.now()) {
    if (rule === undefined || rule?.mode === 'now') return tasks;
    if (!rule || !['account','shared'].includes(rule.scope)) throw new Error('请选择排期范围。');
    const cap = integer(rule.cap,0,10000,'账号每日上限须为 0–10,000。');
    const streams = new Map(), pins = rule.pins || {};
    for (const t of tasks) {
      const stream = rule.scope === 'account' ? t.profileId : 'all';
      if (!streams.has(stream)) streams.set(stream,sequence(rule));
      const proposed = streams.get(stream)();
      t.timeKey = spread === 'all' ? t.mediaId+'@'+t.profileId : t.mediaId;
      t.locked = Object.hasOwn(pins,t.timeKey);
      t.scheduledAt = t.locked ? parse(pins[t.timeKey]) : proposed;
      t.scheduleCap = cap;
    }
    return check(tasks,reserved,cap,now,rule.mode==='once' && rule.together===true);
  }
  const api = { assign,check,validate,problem,format,date,weekday,parse,minute,hour,day };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.qiyeSchedule = api;
})();
