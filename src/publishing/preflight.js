'use strict';

// Run the same checks in the review pane and in the main process. A
// missing picture is advisory until an account actually requires one.
(() => {
  const node = typeof module === 'object' && module.exports;
  const { titleLength, TITLE_LIMIT, BODY_LIMIT } = node ? require('../article-metadata') : window.articleMetadata;
  const length = text => /[\uD800-\uDBFF]/.test(text) ? Array.from(text).length : text.length;
  const platforms = {
    baijiahao: { name:'百家号', titleLimit:TITLE_LIMIT, declaration:'采用 AI 生成内容', scheduling:true },
    toutiao: { name:'今日头条', titleLimit:30, declaration:'引用 AI', scheduling:true }
  };
  // Both preview and execution group the same ordered set of account IDs.
  // A per-platform slot is independent from the account that currently owns it.
  const slotKey=(mode,id,platform)=>mode==='platform' ? id+'@'+platform : id;
  function distribute(targets,mode,overrides={}) {
    const groups=new Map(), byId=new Map();
    for (const target of targets) {
      if (!groups.has(target.platform)) groups.set(target.platform,[]);
      groups.get(target.platform).push(target);
      byId.set(target.id,target);
    }
    const pools=mode==='platform' ? [...groups.values()] : [targets];
    const width=mode==='all'?targets.length:pools.length;
    function assign(id,i) {
      if (mode==='all') return targets;
      return pools.map(pool=>{
        const key=slotKey(mode,id,pool[0].platform);
        if (!Object.hasOwn(overrides,key)) return pool[i%pool.length];
        const target=byId.get(overrides[key]);
        if (!target || (mode==='platform' && target.platform!==pool[0].platform)) throw new Error('指定账号已退出本批次或平台不符，请检查分配。');
        return target;
      });
    }
    return {width,assign};
  }
  function suffix(body,topics) {
    const tags = topics.map(t=>'#'+t+'#').filter(tag=>!body.includes(tag));
    return tags.length ? '\n\n'+tags.join(' ') : '';
  }
  function inspect(article, {addTopics=false,required=false,platform='baijiahao'}={}) {
    const {titleLimit} = platforms[platform];
    const {title,body,topics=[],cover,coverMissing} = article;
    const titleSize = titleLength(title);
    const hasText = typeof body === 'string';
    const base = hasText ? length(body) : article.characters;
    const extra = !addTopics ? 0 : hasText ? length(suffix(body,topics)) : article.topicExtra || 0;
    const size = base + extra;
    const issues = [];
    const add = (type,label,warning=false)=>issues.push({type,label,warning});
    if (titleSize<2 || titleSize>titleLimit) add('title','标题需 2–'+titleLimit+' 字');
    if (!base) add('body','正文为空');
    if (size>BODY_LIMIT) add('body',(extra?'正文含话题':'正文')+'超过 40,000 字');
    if (coverMissing) add('cover','封面失效，请重新选择');
    else if (!cover) add('cover',required?'缺少封面 · 需补图':'缺少封面',!required);
    return {titleSize,size,issues,blocked:issues.some(x=>!x.warning)};
  }

  // Each article consumes at most one image, regardless of account count.
  // The order is the original selection order, never the current UI page.
  function allocate(articles, mode, ids) {
    if (!['uniform','sequence','cycle'].includes(mode) || !Array.isArray(ids) ||
        ids.some(id=>typeof id!=='string' || !id || id.length>64)) throw new Error('封面分配设置无效。');
    let next=0;
    return articles.map(article=>{
      if (article.cover || !ids.length) return {...article,slot:null};
      const index=next++;
      const slot=mode==='uniform'?0:mode==='cycle'?index%ids.length:index;
      return {...article,cover:ids[slot] || '',slot:slot<ids.length ? slot : null};
    });
  }
  const api={platforms,distribute,slotKey,length,suffix,inspect,allocate};
  if (node) module.exports=api;
  else window.qiyePreflight=api;
})();
