'use strict';

// Both the publishing wizard and repair dialog use the same list controls.
// Only image IDs cross the preview/confirmation boundary. Names stay in memory.
window.createCoverTools = ({root,esc,btn,attr,link,sub,thumb,row,request,guarded,commit}) => {
  const fresh = () => ({mode:'sequence',manual:false,files:[]});
  const pack = pool => ({mode:pool.mode,ids:pool.files.map(f=>f.id)});
  const allocate = (items,pool) => window.qiyePreflight.allocate(items,pool.mode,pack(pool).ids);
  const number = i => String(i+1).padStart(2,'0');
  const collator = new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
  const modes = {uniform:'统一封面',sequence:'顺序分配',cycle:'循环分配'};
  function render(pool, allocated, target='default') {
    const repair=target==='repair', {files,mode}=pool;
    const count=files.length, assigned=allocated.filter(x=>x.slot!=null).length;
    const empty=allocated.filter(x=>!x.cover).length;
    const available=assigned+empty;
    const used=new Set(allocated.map(x=>x.slot).filter(slot=>slot!=null)).size;
    const controls=Object.entries(modes).map(([id,name])=>btn('cv-mode',name,'cv-mode',
      attr(id)+' aria-pressed="'+(mode===id)+'"')).join('');
    const instructions = !count ? '可拖入多张 JPG 或 PNG，每张最多 5 MB。单张默认共用，多张默认顺序分配。' :
      (mode==='uniform'?'共用第 1 张。':mode==='cycle'?'按顺序用完后从第 1 张开始。':'图片用完后，剩余文章留空。')+
      '拖动图片可排序。';
    const list=files.map((f,i)=>`<div draggable="true" class="cv-picture" data-slot="${i}" title="${esc(f.name)}">
      <div class="cv-image">${thumb(f.id)}<b>${number(i)}</b></div>
      <span class="cv-name">${esc(f.name)}</span>
      ${row(link('cv-replace','替换',i)+link('cv-remove','移除',i))}
      </div>`).join('');
    const stats= count+' 张图片 · '+assigned+' / '+available+' 篇已分配'+(empty?' · 还缺 '+empty+' 张':'')+
      (count>used?' · '+(count-used)+' 张未用':'');
    const picker=repair?'cover-repair':target==='review' && count?'cv-more':'cover-default';
    return `<section class="cv-panel" data-pool="${target}">
      <div class="qs-summary">
        <div>${row('<strong>'+(repair?'补充封面':'批量封面')+'</strong><span class="cv-count">'+stats+'</span>')}</div>
        ${row((count>1?link('cv-sort','按文件名排序'):'')+(count?link('cv-clear','清空'):'')+
          btn(picker,count?'追加图片':repair?'选择封面':'选择共用封面'))}
      </div>
      <div class="qs-row"><div class="cv-modes" role="group" aria-label="封面分配方式">${controls}</div>
        ${sub(instructions)}</div>
      ${count?'<div class="cv-images">'+list+'</div>':''}
      ${!repair && allocated.length>available?sub('已保留 '+(allocated.length-available)+' 篇独立封面，分配时自动跳过。'):''}
      </section>`;
  }
  function modify(pool,key,id) {
    const files=[...pool.files];
    switch (key) {
      case 'cv-clear': return fresh();
      case 'cv-remove': files.splice(+id,1); break;
      case 'cv-sort': files.sort((a,b)=>collator.compare(a.name,b.name)); break;
      case 'cv-mode': return {...pool,mode:id,manual:true};
      default: throw new Error('请重新打开封面面板。');
    }
    // In particular, deleting an image must not silently switch sequential
    // allocation to a single shared image.
    return files.length ? {...pool,files} : fresh();
  }
  async function upload(files) {
    const pictures=[], errors=[];
    for (const file of files) {
      try {
        if (!['image/png','image/jpeg'].includes(file.type) || !file.size || file.size>5242880) {
          throw new Error('请选择 5 MB 以内的 JPG 或 PNG。');
        }
        const id=await request('cover',new Uint8Array(await file.arrayBuffer()));
        pictures.push({name:file.name,id});
      } catch (err) {
        errors.push(file.name+' · '+err.message.replace(/^Error invoking remote method .*?: (?:Error: )?/,''));
      }
    }
    // Do not silently close a gap in the list when one of many files fails.
    if (errors.length) throw new Error('本次选图未应用，原有顺序保留。'+errors.slice(0,6).join(' / '));
    return pictures;
  }
  async function add(pool,files,replace) {
    if (!files.length) return pool;
    const incoming=await upload(files);
    const next=[...pool.files];
    if (replace!=null) next.splice(+replace,1,incoming[0]);
    else next.push(...incoming);
    const mode=pool.manual || replace!=null ? pool.mode : next.length===1?'uniform':'sequence';
    return {...pool,files:next,mode};
  }

  let moving;
  root.addEventListener('dragstart',e=>{
    const item=e.target.closest('.cv-picture');
    if (!item) return;
    moving={panel:item.closest('[data-pool]'),index:Number(item.dataset.slot)};
    e.dataTransfer.effectAllowed='move';
    e.dataTransfer.setData('text/plain',item.dataset.slot);
    item.classList.add('cv-moving');
  });
  function clearDrag() {
    moving=null;
    for (const el of root.querySelectorAll('.cv-moving,.cv-target')) el.classList.remove('cv-moving','cv-target');
  }
  root.addEventListener('dragend',clearDrag);
  root.addEventListener('dragover',e=>{
    const panel=e.target.closest('[data-pool]');
    if (!panel && !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    if (!panel) { e.dataTransfer.dropEffect='none'; return; }
    e.dataTransfer.dropEffect=moving?'move':'copy';
    const target=e.target.closest('.cv-picture') || panel;
    for (const el of root.querySelectorAll('.cv-target')) if (el!==target) el.classList.remove('cv-target');
    target.classList.add('cv-target');
  });
  root.addEventListener('dragleave',e=>{
    const el=e.target.closest('.cv-target');
    if (el && !el.contains(e.relatedTarget)) el.classList.remove('cv-target');
  });
  root.addEventListener('drop',e=>{
    const panel=e.target.closest('[data-pool]');
    if (!panel && !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    if (!panel) { clearDrag(); return; }
    const dragged=moving, target=e.target.closest('.cv-picture');
    clearDrag();
    if (dragged?.panel===panel) {
      const to=target ? Number(target.dataset.slot) : panel.querySelectorAll('.cv-picture').length-1;
      if (to===dragged.index) return;
      guarded(()=>commit(pool=>{
        const files=[...pool.files];
        files.splice(to,0,...files.splice(dragged.index,1));
        return {...pool,files};
      }));
    } else {
      const files=Array.from(e.dataTransfer.files);
      if (files.length) guarded(()=>commit(pool=>add(pool,files)));
    }
  });
  return { fresh,pack,allocate,render,modify,add,upload,number };
};
