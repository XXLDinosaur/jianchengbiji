// The single-document title stays in place until a second tab is needed.
export function installTabBar({activate,close,detach,move,create}) {
  const region=document.getElementById('windowDragRegion');
  const strip=document.createElement('div');
  strip.id='documentTabs';
  strip.hidden=true;
  const list=document.createElement('div');
  list.setAttribute('role','tablist');
  list.setAttribute('aria-label','已打开的文档');
  const add=document.createElement('button');
  add.className='tab-add';
  add.title='新建文档 Ctrl+T';
  add.setAttribute('aria-label','新建文档标签');
  add.textContent='＋';
  add.onclick=create;
  strip.append(list,add);
  region.append(strip);
  const menu=document.createElement('div');
  menu.id='documentTabMenu';
  menu.className='glass-context-menu';
  menu.setAttribute('role','menu');
  menu.hidden=true;
  document.body.append(menu);
  let active,ids=[],drag,skipClick=false;
  const nodes=new Map();

  function context(event,id) {
    event.preventDefault();
    menu.replaceChildren();
    for(const [label,action] of [
      ['移到独立窗口',()=>detach(id,{x:event.screenX+40,y:event.screenY+40})],
      ['关闭标签',()=>close(id)]
    ]) {
      const button=document.createElement('button');
      button.textContent=label;
      button.setAttribute('role','menuitem');
      button.onclick=()=>{menu.hidden=true;action();};
      menu.append(button);
    }
    menu.hidden=false;
    menu.style.left=Math.min(event.clientX,innerWidth-menu.offsetWidth-10)+'px';
    menu.style.top=Math.min(event.clientY,innerHeight-menu.offsetHeight-10)+'px';
    menu.firstChild.focus();
  }
  document.addEventListener('pointerdown',e=>{if (!menu.contains(e.target)) menu.hidden=true;});
  window.addEventListener('blur',()=>{menu.hidden=true;cancel();});
  window.addEventListener('resize',()=>{menu.hidden=true;});
  list.addEventListener('wheel',e=>{
    if (!e.deltaY || list.scrollWidth<=list.clientWidth) return;
    e.preventDefault();
    list.scrollLeft+=e.deltaY;
  },{passive:false});

  function cancel() {
    if (!drag) return;
    drag.item.classList.remove('moving');
    drag.ghost?.remove();
    drag.target?.classList.remove('drop-left','drop-right');
    drag=null;
  }
  function movePointer(e) {
    if (!drag || drag.pointer!==e.pointerId) return;
    const {item,x,y}=drag;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX-x,e.clientY-y)<6) return;
      drag.ghost=document.createElement('div');
      drag.ghost.id='draggedTab';
      drag.ghost.setAttribute('aria-hidden','true');
      document.body.append(drag.ghost);
      item.classList.add('moving');
      skipClick=true;
    }
    const rect=list.getBoundingClientRect();
    const outside=e.clientY<rect.top-24 || e.clientY>rect.bottom+28 || e.clientX<0 || e.clientX>=innerWidth;
    drag.outside=outside;
    drag.ghost.textContent=outside ? '松开以移到独立窗口' : item.querySelector('[role=tab]').textContent;
    drag.ghost.style.left=Math.max(8,Math.min(innerWidth-drag.ghost.offsetWidth-8,e.clientX+12))+'px';
    drag.ghost.style.top=Math.max(8,Math.min(innerHeight-drag.ghost.offsetHeight-8,e.clientY+14))+'px';
    drag.target?.classList.remove('drop-left','drop-right');
    if (outside) return;
    if (e.clientX<rect.left+16) list.scrollLeft-=24;
    if (e.clientX>rect.right-16) list.scrollLeft+=24;
    const others=[...list.children].filter(node=>node!==item);
    const before=others.findIndex(node=>{
      const box=node.getBoundingClientRect();
      return e.clientX<box.left+box.width/2;
    });
    drag.index=before===-1 ? others.length : before;
    drag.target=before===-1 ? others.at(-1) : others[before];
    if (drag.index!==ids.indexOf(item.dataset.tab)) drag.target?.classList.add(before===-1?'drop-right':'drop-left');
  }
  function makeTab(id) {
    const item=document.createElement('div');
    item.className='document-tab';
    item.dataset.tab=id;
    const title=document.createElement('button');
    title.setAttribute('role','tab');
    title.setAttribute('aria-controls','editor');
    title.className='tab-label';
    title.append(document.createElement('span'),document.createElement('span'));
    title.onclick=()=>{ if (!skipClick) activate(id); };
    title.ondblclick=()=>{
      if (!skipClick && active===id) document.getElementById('fileName').ondblclick();
    };
    title.onpointerdown=e=>{
      skipClick=false;
      if (e.button!==0 || drag) return;
      title.setPointerCapture(e.pointerId);
      drag={item,pointer:e.pointerId,x:e.clientX,y:e.clientY};
    };
    title.onpointermove=movePointer;
    title.onpointerup=e=>{
      if (drag?.item!==item || drag.pointer!==e.pointerId) return;
      const {outside,ghost,index}=drag;
      cancel();
      if (!ghost) return;
      if (outside) detach(id,{x:e.screenX,y:e.screenY});
      else move(id,index);
    };
    title.onpointercancel=title.onlostpointercapture=cancel;
    title.onkeydown=e=>{
      if (!['ArrowLeft','ArrowRight','Home','End','Delete'].includes(e.key)) return;
      e.preventDefault();
      if (e.key==='Delete') return close(id);
      const offset=e.key==='ArrowRight' ? 1 : -1;
      const next=e.key==='Home' ? ids[0] : e.key==='End' ? ids.at(-1) : ids[(ids.indexOf(id)+offset+ids.length)%ids.length];
      activate(next);
      nodes.get(next).firstChild.focus();
    };
    item.oncontextmenu=e=>context(e,id);
    item.onauxclick=e=>{if(e.button===1)close(id);};
    const dismiss=document.createElement('button');
    dismiss.className='tab-close';
    dismiss.textContent='×';
    dismiss.title='关闭标签 Ctrl+W';
    dismiss.onclick=()=>close(id);
    item.append(title,dismiss);
    return item;
  }
  function render(tabs,current) {
    const previous=active;
    active=current?.id;
    ids=tabs.map(tab=>tab.id);
    strip.hidden=tabs.length<2;
    region.closest('.topbar').classList.toggle('has-tabs',!strip.hidden);
    for (const [id,node] of nodes) {
      if (strip.hidden || !ids.includes(id)) {
        node.remove();
        nodes.delete(id);
      }
    }
    if (strip.hidden) {menu.hidden=true;cancel();return;}
    tabs.forEach((tab,i)=>{
      let item=nodes.get(tab.id);
      if (!item) {item=makeTab(tab.id);nodes.set(tab.id,item);}
      if (list.children[i]!==item) list.insertBefore(item,list.children[i] || null);
      const selected=active===tab.id;
      item.classList.toggle('active',selected);
      item.classList.toggle('dirty',!!tab.dirty);
      const title=item.firstChild;
      title.tabIndex=selected?0:-1;
      title.setAttribute('aria-selected',String(selected));
      title.setAttribute('aria-label',tab.name+(tab.dirty?'，未保存':''));
      title.title=(tab.path || tab.name)+'\n拖出标签栏可移到独立窗口';
      // Keep the ending of revision names (e.g. _r1.md and _r2.md) visible.
      const chars=Array.from(tab.name);
      const tail=chars.length>12 ? chars.splice(-6).join('') : '';
      title.firstChild.textContent=chars.join('');
      title.lastChild.textContent=tail;
      item.lastChild.setAttribute('aria-label','关闭 '+tab.name);
    });
    if (active!==previous) nodes.get(active)?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape') {cancel();menu.hidden=true;}
    if (document.querySelector('dialog[open]') || e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return;
    const key=e.key.toLowerCase();
    if (!['t','w','tab'].includes(key) || !active || (e.shiftKey && key!=='tab')) return;
    e.preventDefault();
    if (e.repeat) return;
    if (key==='w') close(active);
    else if (key==='t') create();
    else activate(ids[(ids.indexOf(active)+(e.shiftKey?-1:1)+ids.length)%ids.length]);
  },true);
  return {render};
}
