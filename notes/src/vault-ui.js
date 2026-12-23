import {installTagPane} from './tag-pane.js';
import {installVaultManager} from './vault-manager.js';
import {installSearchPane} from './search-pane.js';
import {installResearch} from './research.js';
import {installNoteTools} from './note-tools.js';
import {installSidebarResize} from './sidebar-resize.js';
export function installVaults({api,checked,locked,load,toast,tabs,startup,getPath,getEditor}){
 const panel=document.createElement('aside');panel.id='vaultPanel';panel.setAttribute('aria-label','仓库文件');
 panel.innerHTML=`<div class="vault-heading"><button id="vaultRoot" title="选择仓库根目录">文件</button><span><button id="vaultTrash" title="将选中项目移到回收站" aria-label="回收站">♲</button><button id="vaultRefresh" title="刷新文件列表">↻</button></span></div><input id="vaultFilter" placeholder="筛选文件名" aria-label="筛选文件名"><div id="vaultFavorites"></div><div id="vaultTree" role="tree" tabindex="0" aria-label="文档和文件夹"></div><div class="vault-footer"><span class="vault-symbol" role="img" aria-label="仓库" title="仓库"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 9 9-6 9 6v12H3Z"/><path d="M8 21V11h8v10M8 15h8M8 18h8"/></svg></span><div class="vault-picker"><button id="vaultSelect" aria-label="选择仓库" aria-haspopup="listbox" aria-expanded="false">选择仓库</button><div id="vaultChoices" role="listbox" hidden></div></div></div>`;
 document.querySelector('.document-workspace').prepend(panel);
 installSidebarResize(panel);
 const $=id=>document.getElementById(id),call=async(action,data={})=>{const result=await checked(api.vault({action,...data}));if(['create','duplicate','rename','move','trash','choose','select'].includes(action)||action.startsWith('manage-'))listing.clear();return result;};let state={},selected=null,expanded=new Set(),rendering=false,renaming=false,clickTimer;const listing=new Map();async function list(path){if(!listing.has(path))listing.set(path,call('list',{path}).catch(e=>{listing.delete(path);throw e;}));return listing.get(path);}
 const basename=p=>p.split(/[\\/]/).pop(),parentOf=p=>p.includes('\\')?p.slice(0,p.lastIndexOf('\\')):p.includes('/')?p.slice(0,p.lastIndexOf('/')):'',absolute=p=>state.root+(p?'\\'+p:'');
 const menu=document.createElement('div');menu.id='vaultContextMenu';menu.setAttribute('role','menu');menu.hidden=true;document.body.append(menu);
 const moveDialog=document.createElement('dialog');moveDialog.className='vault-dialog';moveDialog.innerHTML='<form method="dialog"><h3>移动到文件夹</h3><select id="vaultMoveTarget" aria-label="目标文件夹"></select><div><button value="cancel">取消</button><button value="ok" class="primary">移动</button></div></form>';document.body.append(moveDialog);
 function select(item){selected=item;for(const row of panel.querySelectorAll('[data-path]'))row.classList.toggle('selected',row.dataset.path===item?.path);}
 function hideMenu(){menu.hidden=true;}
 document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))hideMenu();});window.addEventListener('blur',hideMenu);
 menu.addEventListener('keydown',e=>{const buttons=[...menu.querySelectorAll('button')];if(e.key==='Escape'){hideMenu();$('vaultTree').focus();}else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();const i=buttons.indexOf(document.activeElement);buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}});
 async function open(item,group=false,force=false){await tabs.open(absolute(item.path),group,force);await render();}
 // File clicks can arrive before the previous tab has finished loading.
 // Keep them in order, without rebuilding the entire vault tree on each click.
 let opening = startup;
 function openFromTree(item) {
   const root=state.root;
   opening=opening.then(()=>locked(async()=>{
     if(root!==state.root)return;
     await tabs.open(absolute(item.path));
     $('usageGuide')?.close();
     for(const row of $('vaultTree').querySelectorAll('[data-path]'))
       row.classList.toggle('current',absolute(row.dataset.path)===getPath());
   })).catch(error=>toast(error.message));
 }
 async function render(){if(rendering||renaming)return;rendering=true;try{
  const oldRows=new Map([...$('vaultTree').querySelectorAll('[data-path]')].map(el=>[el.dataset.path,el]));const fragment=[],query=$('vaultFilter').value.trim().toLowerCase();let count=0;
  async function branch(parent,depth){for(const item of await list(parent)){if(++count>10000)throw Error('文件较多，请清空筛选后按文件夹浏览');if(!query||item.name.toLowerCase().includes(query)||item.folder){const row=oldRows.get(item.path)||document.createElement('div');row.dataset.path=item.path;row.className='vault-row';row.style.paddingLeft=(10+depth*16)+'px';row.setAttribute('role','treeitem');row.tabIndex=0;row.title=item.path;row.setAttribute('aria-label',item.name);if(item.folder)row.setAttribute('aria-expanded',String(expanded.has(item.path)||!!query));const icon=row.querySelector('.vault-file-icon')||document.createElement('span');icon.className='vault-file-icon';icon.textContent=item.folder?(expanded.has(item.path)||query?'▾':'▸'):'▤';const name=row.querySelector('.vault-file-name')||document.createElement('span');name.className='vault-file-name';name.textContent=item.name;if(!row.contains(icon)||!row.contains(name))row.replaceChildren(icon,name);row.classList.toggle('selected',selected?.path===item.path);row.classList.toggle('current',getPath()===absolute(item.path));row.onclick=()=>{if(renaming)return;select(item);if(item.folder)locked(async()=>{expanded.has(item.path)?expanded.delete(item.path):expanded.add(item.path);await render();});else openFromTree(item);};row.ondblclick=e=>{e.preventDefault();clearTimeout(clickTimer);select(item);renameInline(item);};row.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();clearTimeout(clickTimer);select(item);showMenu(e.clientX,e.clientY,item);};row.onkeydown=e=>{if(e.target.tagName==='INPUT')return;if(e.key==='Enter'){e.preventDefault();row.click();}if(e.key==='F2'){e.preventDefault();select(item);renameInline(item);}if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();const r=row.getBoundingClientRect();select(item);showMenu(r.left+20,r.bottom,item);}};fragment.push(row);}if(item.folder&&(expanded.has(item.path)||query))await branch(item.path,depth+1);}}
  if(state.root)await branch('',0);if(!fragment.length){const empty=document.createElement('p');empty.className='vault-empty';empty.textContent=state.root?'在这里右键，新建文档或文件夹。':'从左下角打开仓库，开始记录。';fragment.push(empty);} if(renaming)return;$('vaultTree').replaceChildren(...fragment);
  $('vaultFavorites').replaceChildren();const favorites=state.bookmarks?.[state.root]||[];if(favorites.length){const title=document.createElement('small');title.textContent='收藏';$('vaultFavorites').append(title);for(const p of favorites){const b=document.createElement('button');b.className='vault-favorite';b.textContent='☆ '+basename(p);b.title=p;b.onclick=()=>locked(async()=>{const item=(await call('list',{path:parentOf(p)})).find(i=>i.path===p);if(!item){toast('收藏项目已不存在');return;}select(item);if(item.folder){expanded.add(p);await render();}else await open(item);});$('vaultFavorites').append(b);}}
 }finally{rendering=false;}}
 async function update(next){listing.clear();state=next||await call('state');tagPane.refresh();searchPane.refresh();const list=$('vaultChoices');list.replaceChildren();for(const root of state.recent||[]){const option=document.createElement('button');option.setAttribute('role','option');option.setAttribute('aria-selected',String(root===state.root));option.textContent=state.names?.[root]||basename(root);option.title=root;option.onclick=()=>{closePicker();locked(()=>switchTo('select',{root}));};list.append(option);}const choose=document.createElement('button');choose.id='vaultChoose';choose.textContent='管理仓库';choose.onclick=()=>{closePicker();manager.open();};list.append(choose);$('vaultSelect').textContent=(state.root?(state.names?.[state.root]||basename(state.root)):'选择仓库');$('vaultSelect').title=state.root||'选择仓库';await render();}
 function closePicker(){$('vaultChoices').hidden=true;$('vaultSelect').setAttribute('aria-expanded','false');}
 async function switchTo(action,data){if(!await tabs.settleAll())return;const next=await call(action,data);if(next){selected=null;expanded.clear();await tabs.reset();await update(next);}}
 function renameInline(item){if(renaming)return;const row=[...$('vaultTree').querySelectorAll('[data-path]')].find(r=>r.dataset.path===item.path);if(!row)return;renaming=true;const label=row.querySelector('.vault-file-name'),input=document.createElement('input');input.className='vault-inline-name';input.setAttribute('aria-label','重命名');input.value=item.name;label.replaceWith(input);input.focus();input.setSelectionRange(0,item.folder?item.name.length:item.name.replace(/\.[^.]+$/,'').length);let finishing=false;
  const finish=cancel=>{if(finishing)return;finishing=true;const value=input.value.trim();renaming=false;locked(async()=>{if(!cancel&&value&&value!==item.name){if(!await tabs.settleAll()){await render();return;}const before=absolute(item.path),result=await call('rename',{path:item.path,name:!item.folder&&!/\.(md|markdown|mdown|txt)$/i.test(value)?value+'.md':value});await tabs.remap(before,absolute(result.path));expanded.delete(item.path);if(item.folder)expanded.add(result.path);select({...item,path:result.path,name:basename(result.path)});}await update();}).finally(()=>{if(input.isConnected)render().catch(e=>toast(e.message));});};
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();finish(false);}if(e.key==='Escape'){e.preventDefault();finish(true);}};input.onblur=()=>finish(false);input.onclick=e=>e.stopPropagation();
 }
 async function create(folder,item){if(!state.root){toast('请先打开仓库');return;}listing.clear();const parent=item?.folder?item.path:parentOf(item?.path||''),result=await call('create',{parent,folder});$('vaultFilter').value='';expanded.add(parent);const next={path:result.path,name:basename(result.path),folder};select(next);if(!folder)await open(next);await render();setTimeout(()=>renameInline(next),0);}
 async function trash(item){if(!item){toast('请先选择文件或文件夹');return;}if(!await tabs.settleAll())return;const before=absolute(item.path),result=await call('trash',{path:item.path});if(result){await tabs.remap(before,null);select(null);await update();}}
 async function move(item){if(!await tabs.settleAll())return;const target=$('vaultMoveTarget');target.replaceChildren();function option(p){const o=document.createElement('option');o.value=p;o.textContent=p||'仓库根目录';target.append(o);}option('');async function folders(parent){for(const child of await call('list',{path:parent})){if(child.folder&&child.path!==item.path&&!child.path.startsWith(item.path+'\\')){option(child.path);await folders(child.path);}}}await folders('');target.value=parentOf(item.path);moveDialog.returnValue='cancel';moveDialog.showModal();const answer=await new Promise(r=>moveDialog.addEventListener('close',()=>r(moveDialog.returnValue),{once:true}));if(answer!=='ok')return;const before=absolute(item.path),result=await call('move',{path:item.path,parent:target.value});await tabs.remap(before,absolute(result.path));expanded.add(target.value);select({...item,path:result.path});await update();}
 function showMenu(x,y,item){hideMenu();menu.replaceChildren();function entry(text,action,danger=false){const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitem');b.textContent=text;if(danger)b.className='danger';b.onclick=()=>{hideMenu();locked(action);};menu.append(b);}function line(){menu.append(document.createElement('hr'));}
  if(!state.root){entry('打开或创建仓库',()=>switchTo('choose'));}else{
   entry('新建文档',()=>create(false,item));entry('新建文件夹',()=>create(true,item));
   if(item){line();if(!item.folder){entry('在新标签页中打开',()=>open(item,false,true));entry('在新窗口中打开',async()=>{if(await tabs.settleAll())await call('window',{path:item.path});});line();entry('创建副本',async()=>{if(!await tabs.settleAll())return;const result=await call('duplicate',{path:item.path});await render();setTimeout(()=>renameInline({...item,path:result.path,name:basename(result.path)}),0);});}
    entry('移动到…',()=>move(item));entry((state.bookmarks?.[state.root]||[]).includes(item.path)?'取消收藏':'收藏',async()=>update(await call('bookmark',{path:item.path})));line();entry('复制完整路径',async()=>{await call('copy-path',{path:item.path});toast('已复制完整路径');});entry('复制相对路径',async()=>{await call('copy-path',{path:item.path,relative:true});toast('已复制相对路径');});entry('使用默认应用打开',async()=>{if(await tabs.settleAll())await call('external',{path:item.path});});entry('在系统资源管理器中显示',()=>call('reveal',{path:item.path}));line();entry('重命名',()=>setTimeout(()=>renameInline(item),0));entry('删除（移到回收站）',()=>trash(item),true);
   }else{line();entry('在系统资源管理器中显示',()=>call('reveal',{path:''}));}
  }
  menu.hidden=false;menu.style.left='0px';menu.style.top='0px';menu.style.left=Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(y,innerHeight-menu.offsetHeight-8))+'px';menu.querySelector('button')?.focus();
 }
 $('vaultTree').oncontextmenu=e=>{e.preventDefault();select(null);showMenu(e.clientX,e.clientY,null);};$('vaultTree').onclick=e=>{if(e.target===$('vaultTree'))select(null);};
 $('vaultRoot').onclick=()=>select(null);$('vaultRoot').oncontextmenu=e=>{e.preventDefault();select(null);showMenu(e.clientX,e.clientY,null);};
 $('vaultSelect').onclick=()=>{const show=$('vaultChoices').hidden;$('vaultChoices').hidden=!show;$('vaultSelect').setAttribute('aria-expanded',String(show));if(show)document.querySelector('#vaultChoices button')?.focus();};document.addEventListener('pointerdown',e=>{if(!e.target.closest('.vault-picker'))closePicker();});document.addEventListener('keydown',e=>{if(e.key==='Escape')closePicker();});$('vaultRefresh').onclick=()=>locked(()=>update());$('vaultTrash').onclick=()=>locked(()=>trash(selected));
 let timer;$('vaultFilter').oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>render().catch(e=>toast(e.message)),200);};window.addEventListener('focus',()=>{if(state.root)update().catch(e=>toast(e.message));});
 const tagPane=installTagPane(panel,{scan:()=>call('tags'),root:()=>state.root,open:file=>locked(()=>open({path:file}))});
 function projectFolder(){return selected?.folder?selected.path:parentOf(selected?.path||'');}
 async function openRelative(file){
  const target=await call('resolve-link',{path:file,expectedRoot:state.root});
  const opened=await locked(async()=>{
   await tabs.open(target);
   if(getPath()?.toLowerCase()!==target.toLowerCase())return false;
   $('usageGuide')?.close();
   select({path:file,name:basename(file),folder:false});
   return true;
  });
  return opened===true;
 }
 async function createNote(name,markdown,folder=projectFolder()){
  if(!state.root)throw Error('请先打开仓库');
  const root=state.root;
  return locked(async()=>{
   const result=await call('create-template',{name,markdown,parent:folder,expectedRoot:root});
   listing.clear();
   let ancestor=folder;while(ancestor){expanded.add(ancestor);ancestor=parentOf(ancestor);}
   $('vaultFilter').value='';
   select({path:result.path,name:basename(result.path),folder:false});
   await open(selected);
   if(getPath()?.toLowerCase()!==absolute(result.path).toLowerCase())throw Error('笔记已创建，请从文件列表打开。');
   $('usageGuide')?.close();
   return result.path;
  });
 }
 const root=()=>state.root;
 const searchPane=installSearchPane(panel,{call,open:openRelative,root,getEditor,showSearch:()=>window.showSidebar('search')});
 const research=installResearch({getEditor,getPath,call,createNote,toast});
 installNoteTools(research,toast);
 // Existing Markdown notes can link to a document in the same folder.
 document.addEventListener('click', event => {
  const href=event.target.closest?.('.tiptap a')?.getAttribute('href');
  if(!href?.startsWith('./'))return;
  let name;
  try {name=decodeURIComponent(href.slice(2));} catch {return;}
  if(!/^[^\\/:]+[.](?:md|markdown|mdown|txt)$/i.test(name))return;
  const base=state.root?.replaceAll('\\','/').replace(/\/$/,'');
  const doc=getPath()?.replaceAll('\\','/');
  if(!base || !doc?.toLowerCase().startsWith(base.toLowerCase()+'/'))return;
  const parent=parentOf(doc.slice(base.length+1));
  event.preventDefault();
  openRelative(parent ? parent+'/'+name : name).catch(error=>toast(error.message));
 },true);
 const switcher=document.createElement('div');
 switcher.className='sidebar-switcher';
 panel.prepend(switcher);
 const nav=$('documentOutline');
 nav.setAttribute('aria-label','导航');
 nav.querySelector('.outline-heading strong').textContent='导航';
 panel.insertBefore(nav,panel.querySelector('.vault-footer'));
 const views=[['files','文件','filesPaneTab'],['search','搜索','vaultSearchTab'],['tags','#标签','tagsPaneTab'],['navigation','导航','navigationPaneTab']];
 for(const [view,label,id] of views){
   const tab=document.createElement('button');
   tab.id=id;tab.textContent=label;tab.setAttribute('role','tab');
   tab.onclick=()=>window.showSidebar(view);
   switcher.append(tab);
 }
 window.showSidebar=view=>{
   if(!views.some(([key])=>key===view))view='files';
   nav.hidden=view!=='navigation';
   $('outlineBtn').setAttribute('aria-expanded',String(!nav.hidden));
   $('outlineBtn').classList.toggle('active',!nav.hidden);
   tagPane.show(view==='tags');
   searchPane.show(view==='search');
   for(const id of ['vaultFilter','vaultFavorites','vaultTree']) $(id).hidden=view!=='files';
   panel.querySelector('.vault-heading').hidden=view!=='files';
   for(const [key,,id] of views) $(id).setAttribute('aria-selected',String(view===key));
   localStorage.setItem('notes.sidebar',view);
 };
 window.showSidebar(localStorage.getItem('notes.sidebar')||'files');
 const manager=installVaultManager({call,locked,tabs,toast,onChange:async next=>{if(next.root!==state.root){selected=null;expanded.clear();await tabs.reset();}await update(next);}});
 update().catch(e=>toast(e.message));
}


