import { captureHistory, restoreHistory } from './tab-history.js';
import { prepareMarkdown } from './core.mjs';
import { installTabBar } from './tab-bar.js';

const $ = id => document.getElementById(id);
const autoEnabled = () => $('autoSave').checked;
const dirty = tab => !tab.saved?.eq(tab.editor.state.doc);

export function installDocuments({ api, checked, locked, isBusy, toast, createEditor, setEditor, refresh, markdown, welcome }) {
  const tabs = [];
  let current;
  const byId = id => tabs.find(tab => tab.id === id);
  const serialize = tab => dirty(tab) ? markdown.turndown(tab.editor.getHTML()) + '\n' : tab.text;

  function update(tab = current) {
    if (!tab) return;
    const changed = dirty(tab);
    if (changed || tab.path) tab.placeholder=false;
    const drafted = !tab.path && tab.draft?.eq(tab.editor.state.doc);
    // Undoing an entire new draft must not bring its old text back on restart.
    if (!changed && !tab.path && tab.draft && !drafted && !tab.saving) {
      tab.draft=null;
      tab.saving=checked(api.draftWrite(null,tab.id)).catch(error=>toast(error.message))
        .finally(()=>{tab.saving=null;schedule(tab);});
    }
    if (tab === current) {
      $('fileName').textContent = tab.name;
      $('encodingLabel').textContent = tab.encoding === 'utf16le' ? 'UTF-16 LE' : 'UTF-8';
      $('status').textContent = tab.path || '可拖入 Markdown 文档或图片';
      $('status').title = tab.path || '';
      $('saveState').textContent = changed ? (drafted ? '草稿已保存' : '未保存') : tab.path ? '已保存' : '新文档';
      $('autoSaveHint').textContent = tab.paused ? '保存未完成，请手动保存重试'
        : !autoEnabled() ? '自动保存已关闭'
        : !tab.path ? (changed && !drafted ? '正在保存草稿…' : '草稿保存在本机 · 使用保存选择文档位置')
        : changed ? '正在实时保存…' : '所有内容已实时保存';
    }
    if (changed !== tab.dirty || tab.label !== tab.name || tab.location !== tab.path) {
      tab.dirty = changed;
      tab.label = tab.name;
      tab.location = tab.path;
      checked(api.dirty(changed,tab.id)).catch(error=>toast(error.message));
      render();
    }
    schedule(tab);
  }
  function render() { bar.render(tabs,current); }

  async function saveDraft(tab) {
    const doc = tab.editor.state.doc;
    await checked(api.draftWrite({name:tab.name,text:serialize(tab)},tab.id));
    tab.draft = doc;
  }
  async function save(tab = current, saveAs = false, automatic = false) {
    const {editor} = tab;
    const captured = editor.state.doc;
    const text = serialize(tab);
    const result = await checked(api.save({id:tab.id,text,saveAs,automatic,suggestedName:tab.name}));
    if (!result) return false;
    const wasDraft = !tab.path;
    tab.path = result.path;
    tab.name = result.name;
    if (result.text !== text) {
      const oldImages = prepareMarkdown(text).images, nextImages = prepareMarkdown(result.text).images;
      const relocated = new Map(oldImages.map((img,i)=>[img.src,nextImages[i]?.src || img.src]));
      const tr = editor.state.tr;
      editor.state.doc.descendants((node,pos)=>{
        if (node.type.name === 'image' && relocated.has(node.attrs.src))
          tr.setNodeMarkup(pos,undefined,{...node.attrs,src:relocated.get(node.attrs.src)});
      });
      editor.view.dispatch(tr.setMeta('addToHistory',false));
    }
    tab.text = result.text;
    tab.saved = automatic ? captured : editor.state.doc;
    tab.paused = false;
    if (wasDraft) {
      tab.draft=null;
      await checked(api.draftWrite(null,tab.id));
    }
    update(tab);
    if (!automatic) toast('文档已保存');
    return true;
  }

  // Each timer captures the owning editor and its file ID. Changing tabs does
  // not force a save, discard edits or redirect a write to the next document.
  function schedule(tab) {
    clearTimeout(tab.timer);
    if (!autoEnabled() || tab.paused || tab.saving || !dirty(tab) || (!tab.path && tab.draft?.eq(tab.editor.state.doc))) return;
    tab.timer=setTimeout(async()=>{
      if (isBusy()) { schedule(tab);return; }
      tab.saving=(async()=>{
        try {
          if (!tab.path) await saveDraft(tab);
          else if (!await save(tab,false,true)) throw Error('实时保存未完成，请手动保存');
        } catch (error) {
          tab.paused=true;
          toast(tab.name+' · '+error.message);
        } finally {
          tab.saving=null;
          update(tab);
        }
      })();
      await tab.saving;
    },900);
  }
  $('autoSave').checked = localStorage.getItem('moye.autosave') !== 'false';
  function setAutoSave(enabled) {
    $('autoSave').checked=enabled;
    for (const tab of tabs) { tab.paused=false; update(tab); }
  }
  $('autoSave').onchange=()=>{
    localStorage.setItem('moye.autosave',String(autoEnabled()));
    setAutoSave(autoEnabled());
  };
  window.addEventListener('storage',event=>{
    if (event.key==='moye.autosave') setAutoSave(event.newValue!=='false');
  });

  function remember() {
    if (!current) return;
    current.scrollTop=$('documentScroll').scrollTop;
    current.scrollLeft=$('documentScroll').scrollLeft;
    current.outlineTop=$('outlineList').scrollTop;
  }

  async function activate(tab) {
    if (!tab) return;
    if ($('helpDialog')?.open) $('helpDialog').close();
    if (tab===current) return;
    await checked(api.activateTab(tab.id));
    remember();
    current=tab;
    setEditor(tab.editor);
    $('editor').replaceChildren(tab.host);
    $('documentScroll').scrollTo(tab.scrollLeft,tab.scrollTop);
    refresh();
    render();
    document.dispatchEvent(new Event('document-activated'));
    requestAnimationFrame(()=>{
      if (current===tab) $('outlineList').scrollTop=tab.outlineTop;
    });
  }
  async function add(data) {
    const {view, ...record}=data;
    const tab = {...record,host:document.createElement('div'),scrollTop:view?.scrollTop || 0,
      scrollLeft:view?.scrollLeft || 0,outlineTop:view?.outlineTop || 0,paused:view?.paused || false};
    const placeholder = current?.placeholder && !dirty(current) ? current : null;
    try {
      // Drop cursors must stay inside this host when it leaves the live DOM.
      tab.host.style.position='relative';
      tab.editor=createEditor(tab,view?.doc);
      // Let editor plugins normalize trailing blocks before marking the clean
      // version. Simply focusing a file ending in a heading must not save it.
      tab.editor.view.dispatch(tab.editor.state.tr.setMeta('addToHistory',false));
      const {doc}=tab.editor.state;
      tab.saved=tab.recovered ? null : view ? (view.saved && tab.editor.schema.nodeFromJSON(view.saved)) : doc;
      if (tab.recovered || view?.drafted) tab.draft=doc;
      if (view) restoreHistory(tab.editor,view);
    } catch(error) {
      tab.editor?.destroy();
      if (!view && !tab.recovered) await checked(api.removeTab(tab.id));
      throw error;
    }
    tabs.push(tab);
    await activate(tab);
    if (placeholder) await remove(placeholder);
  }
  async function remove(tab, moved=false) {
    clearTimeout(tab.timer);
    if (!moved) await checked(api.removeTab(tab.id));
    const index=tabs.indexOf(tab);
    tabs.splice(index,1);
    if (tab===current) {
      current=null;
      await activate(tabs[index] || tabs.at(-1));
    }
    tab.editor.destroy();
    render();
  }
  async function canClose(tab,quitting) {
    if (!dirty(tab)) return true;
    if (quitting && autoEnabled() && !tab.path) {
      if (!tab.draft?.eq(tab.editor.state.doc)) await saveDraft(tab);
      return true;
    }
    await activate(tab);
    const answer=await checked(api.confirmLeave(tab.id));
    if (answer==='save') return save(tab);
    return answer==='discard';
  }
  async function close(tab) {
    if (!tab || !await canClose(tab,false)) return;
    if (tabs.length===1) {
      await checked(api.removeTab(tab.id));
      await api.closeResult(true);
      return;
    }
    await remove(tab);
  }
  async function closeWindow() {
    let allow=false;
    try {
      const discarded=[];
      for (const tab of [current,...tabs.filter(t=>t!==current)]) {
        if (!tab || !dirty(tab)) continue;
        if (!await canClose(tab,true)) return;
        if (!tab.path && !autoEnabled()) discarded.push(tab);
      }
      for (const tab of discarded) await checked(api.draftWrite(null,tab.id));
      allow=true;
    } finally { await api.closeResult(allow); }
  }

  async function detach(tab,point) {
    if (!tab || tabs.length<2) return;
    remember();
    const {doc,selection,storedMarks}=tab.editor.state;
    const view={doc:doc.toJSON(),selection:selection.toJSON(),saved:tab.saved?.toJSON() || null,
      history:captureHistory(tab.editor.state),storedMarks:storedMarks?.map(mark=>mark.toJSON()),
      scrollTop:tab.scrollTop,scrollLeft:tab.scrollLeft,outlineTop:tab.outlineTop,
      paused:tab.paused,drafted:!!tab.draft?.eq(doc)};
    if (await checked(api.detachTab(tab.id,view,point))) await remove(tab,true);
  }
  function move(tab,index) {
    const from=tabs.indexOf(tab);
    if (from<0 || index===from) return;
    tabs.splice(from,1);
    tabs.splice(index,0,tab);
    render();
  }
  async function drain() {
    while (true) {
      const data=await api.takeDocument();
      if (!data) break;
      if (data.error) {toast(data.error); continue;}
      if (data.skip) continue;
      if (data.activate) await activate(byId(data.activate));
      else {
        try { await add(data); }
        catch (error) { toast(data.name+' · '+error.message); }
      }
    }
  }
  async function start() {
    let success=false;
    try {
      const initial=await checked(api.initial());
      for (const data of initial) await add(data);
      if (initial.some(data=>data.recovered)) toast('已恢复上次未保存的草稿');
      await drain();
      if (!current) {
        await add({...await checked(api.newDocument()),text:welcome,placeholder:true});
        $('helpDialog').showFirstRun();
      }
      success=true;
    } finally { await checked(api.documentsReady(success)); }
  }
  async function rename(name) {
    const tab=current;
    if (tab.path && dirty(tab) && !await save(tab)) return false;
    const result=await checked(api.renameDocument(name));
    tab.path=result.path || null;
    tab.name=result.name;
    tab.placeholder=false;
    if (!tab.path && autoEnabled()) await saveDraft(tab);
    update(tab);
    return true;
  }

  const bar=installTabBar({
    activate:id=>locked(()=>activate(byId(id))),
    close:id=>locked(()=>close(byId(id))),
    detach:(id,point)=>locked(()=>detach(byId(id),point)),
    move:(id,index)=>move(byId(id),index),
    create:()=>$('newBtn').click()
  });
  $('newBtn').onclick=()=>locked(async()=>add(await checked(api.newDocument(current?.placeholder ? current.id : undefined))));
  $('openBtn').onclick=()=>locked(async()=>{await checked(api.open());await drain();});
  $('saveBtn').onclick=()=>locked(()=>save());
  $('saveAsBtn').onclick=()=>locked(()=>save(current,true));
  api.onClose(()=>locked(closeWindow));
  api.onDocumentsPending(function receive() {
    const modal=document.querySelector('dialog[open]');
    if (modal) {modal.addEventListener('close',receive,{once:true});return;}
    if (current?.editor.view.composing) { setTimeout(receive,80);return; }
    $('inlineFileName')?.blur();
    locked(drain);
  });
  return {
    start,update,rename,
    waitForSaves:()=>Promise.all(tabs.map(tab=>tab.saving)),
    openDropped:files=>locked(async()=>{await checked(api.openDroppedDocuments(files));await drain();})
  };
}
