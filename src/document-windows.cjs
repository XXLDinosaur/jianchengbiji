const { app, BrowserWindow, dialog, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { readDocument, atomicSave } = require('./files.cjs');

const filters = [{ name: 'Markdown 文档', extensions: ['md', 'markdown', 'mdown', 'txt'] }];
const isDocument = file => typeof file === 'string' && path.isAbsolute(file) && /\.(md|markdown|mdown|txt)$/i.test(file);
const key = file => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
const windows = new Map();
const pending = [];

function focus(win) {
  if (win.isDestroyed() || process.env.MOYE_TEST_PROFILE) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Explorer can launch several processes before the first renderer has started.
// Keep the paths in the main process until that renderer is ready to consume them.
function deliver(files) {
  const first = windows.values().next().value;
  if (!first) {
    pending.push(...files);
    return;
  }
  first.enqueue(files);
  if (!files.length) focus(first.win);
}
function claimInstance() {
  const files = process.argv.filter(isDocument);
  if (!app.requestSingleInstanceLock({ files })) return false;
  pending.push(...files);
  app.on('second-instance', (_event, argv, _cwd, extra) => {
    deliver((Array.isArray(extra?.files) ? extra.files : argv).filter(isDocument));
  });
  app.on('open-file', (event, file) => {
    event.preventDefault();
    if (isDocument(file)) deliver([file]);
  });
  return true;
}

function findDocument(file) {
  const target = key(file);
  for (const workspace of windows.values()) {
    for (const tab of workspace.tabs.values()) {
      if (tab.disk && key(tab.disk.path) === target) return { workspace, tab };
    }
  }
}

function windowOptions(point) {
  const options = {
    frame:false, width:1440, height:920, minWidth:980, minHeight:650, backgroundColor:'#f5f5f2',
    title:'简成文档', icon:path.join(__dirname,'../assets/app-icon.ico'), show:false, autoHideMenuBar:true,
    webPreferences:{backgroundThrottling:!process.env.MOYE_TEST_PROFILE,preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,spellcheck:false}
  };
  if (point) {
    const {workArea:area} = screen.getDisplayNearestPoint(point);
    options.width = Math.min(1240,area.width);
    options.height = Math.min(860,area.height);
    options.x = Math.max(area.x,Math.min(point.x-180,area.x+area.width-options.width));
    options.y = Math.max(area.y,Math.min(point.y-24,area.y+area.height-options.height));
  }
  return options;
}

const draftFile = tab => path.join(app.getPath('userData'),tab.id==='legacy' ? 'draft.json' : 'draft-'+tab.id+'.json');
const state = tab => ({
  id:tab.id, path:tab.disk?.path || null, name:tab.disk ? path.basename(tab.disk.path) : tab.name,
  text:tab.disk?.text || '', encoding:tab.disk?.encoding || 'utf8'
});
async function writeDraft(tab, data) {
  if (data == null) {
    await fs.unlink(draftFile(tab)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    return;
  }
  if (tab.disk || typeof data.text !== 'string' || Buffer.byteLength(data.text)>40*1024*1024) throw Error('无法保存草稿或草稿过大');
  const draft = {text:data.text,name:path.basename(data.name || '未命名.md')};
  await atomicSave(draftFile(tab),JSON.stringify(draft),{encoding:'utf8',bom:false,eol:'\n'});
}

function startWindows(installHandlers, restoreDraftImages) {
  function createWindow(transfer, point) {
    const win = new BrowserWindow(windowOptions(point));
    if (process.env.MOYE_TEST_PROFILE) win.setPosition(-16000,-16000);
    const tabs = new Map(), queue = transfer ? [] : pending.splice(0);
    let active, ready = false, closing = false, closePending = false;
    function get(id = active?.id) {
      const tab = tabs.get(id);
      if (!tab) throw Error('文档已关闭');
      return tab;
    }
    function register(name, handler) {
      win.webContents.ipc.handle(name, async (event, ...args) => {
        if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw Error('无效请求');
        try { return await handler(...args); } catch (error) { return {error:error.message}; }
      });
    }
    function enqueue(files) {
      queue.push(...files);
      if (ready && files.length) win.webContents.send('documents-pending');
    }
    const workspace = {win,tabs,enqueue,register,get,state,filters};
    windows.set(win,workspace);
    win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    win.webContents.on('will-navigate', event=>event.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    win.on('close', event=>{
      if (!closing && ([...tabs.values()].some(tab=>tab.dirty) || workspace.transferring)) {
        event.preventDefault();
        if (!closePending && !workspace.transferring) {
          closePending = true;
          win.webContents.send('request-close');
        }
      }
    });
    win.once('closed',()=>{
      windows.delete(win);
      transfer?.fail();
      if (queue.length && windows.size) deliver(queue.filter(isDocument));
    });
    win.webContents.on('did-start-loading',()=>{ready=false;});
    function title() {
      if (active) win.setTitle((active.dirty ? '● ' : '')+(active.disk ? path.basename(active.disk.path) : active.name)+' — 简成文档');
    }
    function add(disk, id=randomUUID(), name='未命名.md') {
      const tab = {id,disk,name,dirty:false};
      tabs.set(id,tab);
      return tab;
    }
    async function drafts() {
      const result = [];
      const names = await fs.readdir(app.getPath('userData'));
      for (const file of names) {
        const match = /^draft(?:-([a-f\d-]{36}))?\.json$/i.exec(file);
        if (!match) continue;
        const id = match[1] || 'legacy';
        if ([...windows.values()].some(w=>w.tabs.has(id))) continue;
        try {
          const draft = JSON.parse(await fs.readFile(path.join(app.getPath('userData'),file),'utf8'));
          if (typeof draft?.text !== 'string') continue;
          restoreDraftImages(draft.text);
          const tab = add(null,id,path.basename(draft.name || '未命名.md'));
          tab.dirty=true;
          result.push({...state(tab),text:draft.text,recovered:true});
        } catch { /* Leave unreadable recovery files intact. */ }
      }
      return result;
    }

    register('initial',async()=>{
      if (transfer) {
        const {tab,view} = transfer;
        tabs.set(tab.id,tab);
        return [{...state(tab),view}];
      }
      // On a renderer reload, rebuild this window's own documents only.
      if (tabs.size) {
        const paths = [...tabs.values()].filter(t=>t.disk).map(t=>t.disk.path);
        tabs.clear();
        active = null;
        queue.unshift(...paths);
      }
      if (queue.length) return [];
      return drafts();
    });
    register('documents-ready', success=>{
      if (transfer && !success) { transfer.fail(); return false; }
      ready=true;
      if (transfer) {transfer.accept();transfer=null;}
      if (!process.env.MOYE_TEST_PROFILE) win.show();
      if (queue.length) win.webContents.send('documents-pending');
      return true;
    });
    register('take-document',async()=>{
      const item = queue.shift();
      if (!item) return null;
      if (item.activate) {
        if (tabs.has(item.activate)) {focus(win);return {activate:item.activate};}
        return {skip:true};
      }
      let existing = findDocument(item), disk;
      if (!existing) {
        disk = await readDocument(item);
        existing = findDocument(item);
      }
      if (existing) {
        if (existing.workspace !== workspace) {
          existing.workspace.enqueue([{activate:existing.tab.id}]);
          return {skip:true};
        }
        focus(win);
        return {activate:existing.tab.id};
      }
      if (ready) focus(win);
      return state(add(disk));
    });
    register('open-dropped-document', files=>{
      if (!Array.isArray(files) || !files.every(isDocument)) throw Error('请从本地文件夹拖入 Markdown 或 TXT 文档');
      queue.push(...files);
    });
    register('open', async()=>{
      const result = await dialog.showOpenDialog(win,{title:'打开 Markdown 文档',filters,properties:['openFile','multiSelections']});
      if (!result.canceled) queue.push(...result.filePaths);
    });
    register('new',placeholderId=>{
      const used=new Set([...tabs.values()].filter(tab=>tab.id!==placeholderId).map(tab=>state(tab).name));
      let name='未命名.md';
      for (let n=2;used.has(name);n++) name='未命名 '+n+'.md';
      return state(add(null,randomUUID(),name));
    });
    register('activate-tab', id=>{ active=get(id); title(); });
    register('dirty',(value,id)=>{
      const tab=get(id);
      tab.dirty=Boolean(value);
      if (active===tab) title();
    });
    register('draft-write',(data,id)=>writeDraft(get(id),data));
    register('remove-tab',async id=>{
      const tab = get(id);
      if (!tab.disk) await writeDraft(tab,null);
      tabs.delete(id);
    });
    register('confirm-leave',async id=>{
      const tab=get(id);
      const {response}=await dialog.showMessageBox(win,{type:'question',title:'保存修改',message:'“'+state(tab).name+'”有未保存的修改',detail:tab.disk?.path||'',buttons:['保存','不保存','取消'],defaultId:0,cancelId:2,noLink:true});
      return ['save','discard','cancel'][response];
    });
    register('close-result',allow=>{closePending=false;if(allow){closing=true;win.close();}});
    register('detach-tab', async (id,view,point)=>{
      if (tabs.size<2 || workspace.transferring) return false;
      const tab=get(id);
      if (!view?.doc || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) throw Error('无法移动标签');
      workspace.transferring=true;
      // Keep the source authoritative until the destination has mounted the
      // editor. A failed load or early close must leave unsaved edits in place.
      try {
        await new Promise((resolve,reject)=>{
          let child,settled=false;
          const timer=setTimeout(fail,30000);
          function fail(){
            if (settled) return;
            settled=true;clearTimeout(timer);
            if (child && !child.isDestroyed()) child.destroy();
            reject(Error('独立窗口未能打开，原标签已保留'));
          }
          function accept(){
            if (settled) return;
            settled=true;clearTimeout(timer);
            tabs.delete(id);
            resolve();
          }
          child=createWindow({tab,view,accept,fail},{x:Math.round(point.x),y:Math.round(point.y)});
        });
        return true;
      } finally { workspace.transferring=false; }
    });
    installHandlers(workspace);
    win.loadFile(path.join(__dirname,'../dist/index.html')).catch(error=>{
      if (transfer) transfer.fail();
      else if (!win.isDestroyed()) {dialog.showErrorBox('简成文档',error.message);win.destroy();}
    });
    return win;
  }
  createWindow();
}
module.exports = {claimInstance,startWindows,findDocument};
