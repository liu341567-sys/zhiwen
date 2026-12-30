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
  const leadHours=platform=>platform==='toutiao'?2:1;
  function problem(at,now=Date.now(),platform) {
    if (!Number.isSafeInteger(at) || at%minute) return '定时时间无效';
    if (at < now + leadHours(platform)*hour) return '距现在不足 '+leadHours(platform)+' 小时';
    if (at > now + 7*day) return '超出 7 天预检范围';
    return '';
  }
  function validate(at,now,platform) {
    const error = problem(at,now,platform);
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
      task.issue = problem(task.scheduledAt,now,task.platform);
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
      t.timeKey = spread==='all' ? t.mediaId+'@'+t.profileId : spread==='platform' ? t.mediaId+'@'+t.platform : t.mediaId;
      t.locked = Object.hasOwn(pins,t.timeKey);
      t.scheduledAt = t.locked ? parse(pins[t.timeKey]) : proposed;
      t.scheduleCap = cap;
    }
    check(tasks.filter(t=>!t.removed),reserved,cap,now,rule.mode==='once' && rule.together===true);
    return tasks;
  }
  const streamKey=(rule,t)=>rule.scope==='account'?t.profileId:'all';

  // Borrow only slots freed by an actual removal. Locked rows and their
  // timestamps are never moved or consumed, including across accounts.
  function compact(tasks,removed,rule,reserved=[],now=Date.now()) {
    const free=new Map(), changes={};
    const occupied=new Set(tasks.map(t=>streamKey(rule,t)+'|'+t.scheduledAt));
    const busy=new Set(reserved.map(t=>t.profileId+'|'+t.scheduledAt));
    function add(t) {
      const k=streamKey(rule,t);
      if(!free.has(k)) free.set(k,[]);
      free.get(k).push(t.scheduledAt);
    }
    for(const t of removed) {
      const id=streamKey(rule,t)+'|'+t.scheduledAt;
      if(!occupied.has(id) && !problem(t.scheduledAt,now,t.platform)) { add(t); occupied.add(id); }
    }
    for(const t of tasks) if(!t.locked) add(t);
    for(const slots of free.values()) slots.sort((a,b)=>b-a);
    for(const t of [...tasks].sort((a,b)=>a.scheduledAt-b.scheduledAt)) {
      if(t.locked) continue;
      const slots=free.get(streamKey(rule,t));
      let at=slots.pop();
      while(at<t.scheduledAt && (busy.has(t.profileId+'|'+at) || problem(at,now,t.platform))) at=slots.pop();
      if(at<t.scheduledAt) changes[t.timeKey]=format(at);
    }
    return changes;
  }

  // Move only unlocked rows with a timing issue. Preserve valid tasks,
  // account limits, reserved slots and the configured interval/day pattern.
  function postpone(tasks,rule,reserved=[],now=Date.now()) {
    const changes={}, used=new Set(), occupied=new Set(), limits=new Map(), totals=new Map();
    const dailyKey=(t,at)=>t.profileId+'|'+date(at);
    const together=rule.mode==='once' && rule.together;
    const key=(t,at)=>streamKey(rule,t)+'|'+at;
    const mark=(t,at,external=false)=>{
      const dayKey=dailyKey(t,at);
      totals.set(dayKey,(totals.get(dayKey)||0)+1);
      if(t.scheduleCap) limits.set(dayKey,Math.min(limits.get(dayKey)||Infinity,t.scheduleCap));
      if(external) occupied.add(t.profileId+'|'+at);
      else used.add(key(t,at));
    };
    for(const t of reserved) mark(t,t.scheduledAt,true);
    const pending=[];
    for(const t of tasks) {
      if(!t.locked && t.issue && t.scheduledAt<=now+7*day) pending.push(t);
      else mark(t,t.scheduledAt);
    }
    // A daily limit or collision marks every row in that group. Reserve
    // viable originals first so fixing one expired slot doesn't move others.
    const available=(t,at)=>{
      const d=dailyKey(t,at);
      return (together||!used.has(key(t,at))) && !occupied.has(t.profileId+'|'+at) &&
        (totals.get(d)||0)<Math.min(rule.cap||Infinity,limits.get(d)||Infinity);
    };
    const move=[];
    for(const t of pending.sort((a,b)=>a.scheduledAt-b.scheduledAt)) {
      if(!problem(t.scheduledAt,now,t.platform) && available(t,t.scheduledAt)) mark(t,t.scheduledAt);
      else move.push(t);
    }
    const cursors=new Map();
    for(const t of move) {
      const floor=Math.ceil((now+leadHours(t.platform)*hour+5*minute)/(5*minute))*5*minute;
      const k=streamKey(rule,t);
      if(!cursors.has(k)) {
        const next=sequence(rule);
        let at=rule.mode==='once'?Math.max(floor,t.scheduledAt):next();
        // Bound stale rules and cap a search at the platform horizon.
        if(rule.mode!=='once' && at<now-8*day) throw new Error('起始日期过早，请返回排期页调整。');
        cursors.set(k,{at,next});
      }
      const cursor=cursors.get(k);
      while(cursor.at<=now+7*day) {
        const at=cursor.at;
        if(at>=floor && at>=t.scheduledAt && available(t,at)) {
          mark(t,at);
          if(at!==t.scheduledAt) changes[t.timeKey]=format(at);
          break;
        }
        cursor.at=rule.mode==='once'?at+5*minute:cursor.next();
      }
    }
    return changes;
  }
  const api = { leadHours,compact,postpone,assign,check,validate,problem,format,date,weekday,parse,minute,hour,day };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.qiyeSchedule = api;
})();
