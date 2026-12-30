'use strict';

// Runs inside the editor's isolated world. No article text, DOM or arbitrary
// attributes may escape via the diagnostic returned by this adapter.
function createToutiaoBody(inspector,{lines,levels,clean,mark,until}) {
  const expected=[];
  for (const [index,line] of lines.entries()) {
    const text=clean(line);
    if (text) expected.push({text,level:levels.get(index) || 0});
  }

  // The single-heading Syl editor represents ALL its section titles as H1.
  // Other editors receive the original levels. Only change the clipboard
  // projection, never the saved article or the reviewed job snapshot.
  function singleHeading(editor) {
    return editor.matches('.ProseMirror') &&
      inspector.find('.syl-editor-toolbar .syl-toolbar-tool.header.static button.syl-toolbar-button').length===1;
  }

  function compare(editor) {
    if (inspector.fieldState(editor)==='media') return {reason:'media'};
    const blocks=[];
    const blockSelector='p,div,h1,h2,h3,h4,h5,h6';
    // Allow neutral containers and inline formatting. Never flatten a title
    // into prose, join neighbouring paragraphs or skip unexpected content.
    function read(node,depth) {
      if (node.nodeType===3) return !clean(node.textContent);
      if (node.nodeType!==1 || depth>8) return false;
      if (node.matches('br')) return true;
      if (!node.matches(blockSelector)) return false;
      const level=/^H[1-6]$/.test(node.tagName) ? Number(node.tagName[1]) : 0;
      if (node.querySelector(blockSelector)) {
        if (node.tagName==='DIV') return [...node.childNodes].every(child=>read(child,depth+1));
        // A heading may contain one wrapper around the same inline content.
        if (!level || node.children.length!==1 || !node.firstElementChild.matches('p,div') ||
            node.firstElementChild.querySelector(blockSelector) ||
            clean(node.firstElementChild.textContent)!==clean(node.textContent)) return false;
      }
      const text=clean(node.textContent);
      if (!text) return !level;
      if (!inspector.visible(node)) return false;
      // A ProseMirror trailing break is only a caret stop. An embedded
      // hard break cannot disappear and turn two text runs into one word.
      if (node.querySelector('br')) {
        const copy=node.cloneNode(true);
        for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
        if (clean(copy.textContent)!==text) return false;
      }
      blocks.push({text,level});
      return true;
    }
    if (editor.querySelector('script,style,template,noscript,[hidden],[aria-hidden=true],[inert]') ||
        ![...editor.childNodes].every(node=>read(node,0))) return {reason:'structure'};
    const mismatch=(reason,i)=>({reason,expectedBlocks:expected.length,actualBlocks:blocks.length,
      expectedHeadings:levels.size,actualHeadings:blocks.filter(b=>b.level).length,
      ...(i!=null && {block:i+1,expectedLevel:expected[i].level,actualLevel:blocks[i].level})});
    if (blocks.length!==expected.length) return mismatch('count');
    // Accept the original levels or a uniform native H1 style, never a
    // partially modified hierarchy or a heading that moved to another line.
    const native=blocks.every(block=>block.level<=1);
    for (let i=0;i<expected.length;i++) {
      const wanted=expected[i], actual=blocks[i];
      if (wanted.text!==actual.text) return mismatch('text',i);
      if (wanted.level && !actual.level) return mismatch('missing-heading',i);
      if (!wanted.level && actual.level) return mismatch('extra-heading',i);
      if (!native && wanted.level!==actual.level) return mismatch('level',i);
    }
    return null;
  }

  function failure(detail) {
    mark(levels.size?'check-headings':'check-body',detail);
    const descriptions={
      media:'出现未预期的媒体或链接',structure:'段落结构无法核对',count:'非空段落数量不符',
      text:'文字不符','missing-heading':'小标题变成了普通段落',
      'extra-heading':'普通段落变成了小标题',level:'小标题级别不符'
    };
    return '今日头条'+(detail.block?'第 '+detail.block+' 个非空段落':'正文')+
      descriptions[detail.reason]+'，已停止提交。';
  }

  // Only poll after the initial paste. A late normalization never causes a
  // second write. All later cover, preview and submission checks are immediate.
  async function settle(editor) {
    let detail;
    await until(()=>{
      detail=compare(editor);
      return !detail || detail.reason==='media';
    },()=>failure(detail),1800);
    if (detail) throw new Error(failure(detail));
  }
  function validate(editor) {
    const detail=compare(editor);
    if (detail) throw new Error(failure(detail));
  }
  return {singleHeading,settle,validate};
}
module.exports={createToutiaoBody};
