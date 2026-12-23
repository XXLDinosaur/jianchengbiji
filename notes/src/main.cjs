const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard, net } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
app.setName('简成笔记');
app.setPath('userData', process.env.MOYE_TEST_PROFILE || path.join(app.getPath('appData'), 'ChengjianNotes'));
// Keep the existing independent windows, but give Chromium only one owner of
// the profile. Forward paths before loading the Markdown and export bundles.
const launchFiles = argv => argv.filter(arg => typeof arg === 'string' && path.isAbsolute(arg) && /\.(md|markdown|mdown|txt)$/i.test(arg));
const startupFiles = launchFiles(process.argv);
if (!app.requestSingleInstanceLock({files:startupFiles})) {
  app.quit();
  return;
}
app.on('second-instance', (_event, argv, _cwd, data) => {
  openWindows(launchFiles(Array.isArray(data?.files) ? data.files : argv));
});
const { readDocument, atomicSave, hash } = require('./files.cjs');
const { relocateImages, prepareMarkdown } = require('../dist/document.cjs');
const {renderVector}=require('./vector-image.cjs');
const { collectResources, encodePath } = require('./resources.cjs');
const routes=new Map();
// Serialize writes to the same file from different editor windows.
const pendingWrites = new Map();
async function withFileWrite(file, action) {
  const key = path.resolve(file).toLowerCase();
  const previous = pendingWrites.get(key) || Promise.resolve();
  const work = previous.catch(() => {}).then(action);
  pendingWrites.set(key, work);
  try { return await work; }
  finally { if (pendingWrites.get(key) === work) pendingWrites.delete(key); }
}
function registerRoute(name,win,handler){
 if(!routes.has(name)){const handlers=new Map();routes.set(name,handlers);ipcMain.handle(name,async(event,...args)=>{const route=handlers.get(event.sender.id);if(!route||event.senderFrame!==event.sender.mainFrame)throw Error('无效请求');try{return await route(...args);}catch(error){return {error:error.message};}});}
 routes.get(name).set(win.webContents.id,handler);
}
const {createUpdates} = require('./updates.cjs');
let updates;
let windowCount=0;
async function createEditorWindow(initialFile=null,initialVault=null){
 const windowIndex=windowCount++,draftPrefix=windowIndex?'window-'+windowIndex+'-':'';
 let imageStagingDirectory;const stagedImages=new Map();let activeTab='main';const tabStates=new Map();
 const draftFile=()=>path.join(app.getPath('userData'),draftPrefix+(activeTab==='main'?'draft':('tab-'+activeTab))+'.json');
 let win, documentState = null, dirty = false, closing = false, closePending = false;
const filters = [{ name: 'Markdown 文档', extensions: ['md', 'markdown', 'mdown', 'txt'] }];
const state = () => ({ path: documentState?.path || null, name: documentState ? path.basename(documentState.path) : '未命名.md', text: documentState?.text || '', encoding: documentState?.encoding || 'utf8' });
async function openFile(file) {
  const next = await readDocument(file);
  documentState = next;
  return state();
}
function register(name,handler){registerRoute(name,win,handler);}
  updates ??= createUpdates({current:app.getVersion(),stateFile:path.join(app.getPath('userData'),'update-check.json'),
    fetch:(url,options)=>net.fetch(url,options),openExternal:url=>shell.openExternal(url),openPath:file=>shell.openPath(file)});
  const {Vaults}=require('./vaults.cjs');
  const vaults=new Vaults(path.join(app.getPath('userData'),'vaults.json'));
  // A slow or disconnected vault must not hold up an unrelated local file.
  const vaultReady=vaults.init();
  if(initialVault) { await vaultReady; if (vaults.root!==initialVault) await vaults.select(initialVault); }
  win = new BrowserWindow({ frame:false,width: 1440, height: 920, minWidth: 980, minHeight: 650, backgroundColor: '#f5f5f2', title: '简成笔记', icon: path.join(__dirname, '../assets/app-icon.ico'), show: false, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  require('./exports.cjs').installExportHandlers({register,getWindow:()=>win,getPath:()=>documentState?.path});
  register('updates-check', mode => updates.check(mode));
  register('updates-open', request => updates.open(request,async name => {
    const result = await dialog.showSaveDialog(win,{title:'保存简成笔记安装包',
      defaultPath:path.join(app.getPath('downloads'),name),filters:[{name:'Windows 安装包',extensions:['msi']}]});
    return result.canceled ? null : result.filePath;
  }));
  const scanTags=require('./tag-index.cjs').createTagIndex();
  const searchVault = require('./vault-search.cjs').createVaultSearch();
  win.once('closed', searchVault.dispose);
  const sessionFile=path.join(app.getPath('userData'),draftPrefix+'tabs-session.json');
  register('session-write',async ui=>{if(!ui||!Array.isArray(ui.entries)||JSON.stringify(ui).length>40*1024*1024)throw Error('标签恢复数据过大');const documents=Object.fromEntries([...tabStates,[activeTab,documentState]]);await atomicSave(sessionFile,JSON.stringify({ui,documents}));return true;});
  register('session-read',async()=>{if(initialFile)return null;let saved;try{saved=JSON.parse(await fs.readFile(sessionFile,'utf8'));}catch{return null;}for(const tab of saved.ui.entries){let doc=saved.documents[tab.id]||null;if(doc&&!tab.data?.dirty){try{doc=await readDocument(doc.path);tab.reload=true;}catch{if(tab.data)tab.data.dirty=true;}}tabStates.set(tab.id,doc);const visit=node=>{const src=node?.attrs?.src;if(typeof src==='string'&&src.startsWith('file:')){try{const file=require('node:url').fileURLToPath(src),relative=path.relative(path.join(app.getPath('userData'),'draft-assets'),file);if(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative))stagedImages.set(src,{path:file,name:path.basename(file)});}catch{}}for(const child of node?.content||[])visit(child);};visit(tab.data?.json);}activeTab=saved.ui.active;documentState=tabStates.get(activeTab)||null;return saved.ui;});
  register('tab',async ({id,file,empty,remove})=>{if(typeof id!=='string'||! /^[a-zA-Z0-9-]+$/.test(id))throw Error('无效标签');if(remove){tabStates.delete(id);return true;}if(id===activeTab&&!file&&!empty)return state();let next;if(file){next=await readDocument(file);}else next=empty?null:tabStates.get(id)||null;tabStates.set(activeTab,documentState);activeTab=id;documentState=next;return state();});
  register('window-control',action=>{if(action==='minimize')win.minimize();else if(action==='maximize'){if(win.isMaximized())win.unmaximize();else win.maximize();}else if(action==='close')win.close();return {maximized:win.isMaximized()};});
  register('pick-document',async()=>{const result=await dialog.showOpenDialog(win,{title:'打开文档',filters,properties:['openFile']});return result.canceled?null:result.filePaths[0];});
  register('edit-command',command=>{if(!['copy','paste','cut'].includes(command))throw Error('无效编辑操作');win.webContents[command]();return true;});
  register('vault',async ({action,...data})=>{
    await vaultReady;
    if(action==='state')return vaults.state();
    if(action==='manage-rename'||action==='manage-remove')return vaults.manage(action.slice(7),data.root,data.name);
    if(action==='manage-id'){if(!vaults.recent.includes(data.root))throw Error('未知仓库');clipboard.writeText(vaults.ids[data.root]||'');return true;}
    if(action==='manage-reveal'){if(!vaults.recent.includes(data.root))throw Error('未知仓库');const error=await shell.openPath(data.root);if(error)throw Error(error);return true;}
    if(action==='manage-create'){const name=vaults.name(data.name);const chosen=await dialog.showOpenDialog(win,{title:'选择新仓库的存放位置',properties:['openDirectory','createDirectory']});if(chosen.canceled)return null;const target=path.join(chosen.filePaths[0],name);await fs.mkdir(target);return vaults.select(target);}
    if(action==='manage-move'){const chosen=await dialog.showOpenDialog(win,{title:'选择仓库的新位置',properties:['openDirectory','createDirectory']});if(chosen.canceled)return null;return vaults.moveRoot(data.root,chosen.filePaths[0]);}

    if(action==='choose'){const result=await dialog.showOpenDialog(win,{title:'选择或创建仓库文件夹',properties:['openDirectory','createDirectory']});return result.canceled?null:vaults.select(result.filePaths[0]);}
    if(action==='select'){if(!vaults.recent.includes(data.root))throw Error('仓库不在最近列表中');return vaults.select(data.root);}
    if(action==='tags')return scanTags(vaults);
    if (data.expectedRoot !== undefined && vaults.root !== data.expectedRoot) throw Error('仓库已切换，请重试');
    if (['research-pdf-pick', 'research-pdf-validate', 'research-pdf-open'].includes(action)) {
      return require('./research.cjs').handleResearchPdf({action, href:data.href, vaults, notePath:documentState?.path, win});
    }
    if (action === 'word-pick') {
      if (!vaults.root) throw Error('请先打开仓库');
      const root = vaults.root;
      const pick = await dialog.showOpenDialog(win, {
        title:'选择要合并的章节', defaultPath:root, filters,
        properties:['openFile','multiSelections']
      });
      if (pick.canceled) return null;
      if (root !== vaults.root) throw Error('仓库已切换，请重新选择');
      const files = [];
      for (const file of pick.filePaths) {
        const relative = path.relative(root, file);
        await vaults.resolve(relative);
        if (!/\.(md|markdown|mdown|txt)$/i.test(file)) throw Error('请选择当前仓库内的文档');
        files.push(relative);
      }
      return {root,files};
    }
    if (action === 'word-export') {
      const root = vaults.root, chapters = data.files;
      if (!root || !Array.isArray(chapters) || !chapters.length || chapters.length > 200 ||
          chapters.some(file => typeof file !== 'string') || new Set(chapters).size !== chapters.length)
        throw Error('请选择 1 至 200 篇不同的章节');
      const pick = await dialog.showSaveDialog(win, {title:'保存 Word 草稿',
        defaultPath:path.join(root, path.parse(chapters[0]).name + (chapters.length > 1 ? '-合稿' : '') + '.docx'),
        filters:[{name:'Word 文档',extensions:['docx']}]});
      if (pick.canceled || !pick.filePath) return null;
      if (root !== vaults.root) throw Error('仓库已切换，请重新选择');
      if (!/\.docx$/i.test(pick.filePath)) throw Error('文件名应以 .docx 结尾');
      const {bytes,warnings} = await require('../dist/chapter-word.cjs').makeChapterWord({vault:vaults,chapters,output:pick.filePath,readDocument});
      const tmp = path.join(path.dirname(pick.filePath),'.'+require('node:crypto').randomUUID()+'.tmp');
      await fs.writeFile(tmp,bytes,{flag:'wx'}).catch(async err=>{if(err.code!=='EEXIST')await fs.rm(tmp,{force:true});throw err;});
      try { await fs.rename(tmp,pick.filePath); } finally { await fs.rm(tmp,{force:true}); }
      return {path:pick.filePath,warnings};
    }
    if (action === 'search') return searchVault(vaults, data);
    if (action === 'create-template') return {path: await vaults.createNote(data.parent || '', data.name, data.markdown)};
    if(action==='list')return vaults.list(data.path||'');
    if(action==='resolve-link'){const file=await vaults.resolve(data.path);if(!/\.(md|markdown|mdown|txt)$/i.test(file))throw Error('请选择文档');return file;}
    if(action==='open'){const file=await vaults.resolve(data.path);if(!/\.(md|markdown|mdown|txt)$/i.test(file))throw Error('请选择文档');return openFile(file);}
    if(action==='create')return {path:await vaults.createUnique(data.parent||'',!!data.folder)};
    if(action==='duplicate')return {path:await vaults.createUnique(path.dirname(data.path)==='.'?'':path.dirname(data.path),false,data.path)};
    if(action==='bookmark')return vaults.bookmark(data.path);
    if(action==='copy-path'){const file=await vaults.resolve(data.path||'');clipboard.writeText(data.relative?data.path:file);return true;}
    if(action==='external'){const error=await shell.openPath(await vaults.resolve(data.path||''));if(error)throw Error(error);return true;}
    if(action==='window'){const file=await vaults.resolve(data.path);if(!/\.(md|markdown|mdown|txt)$/i.test(file))throw Error('请选择文档');await createEditorWindow(file,vaults.root);return true;}
    if(action==='move'){
      const before=await vaults.resolve(data.path),destination=path.join(await vaults.resolve(data.parent||''),path.basename(before));
      const docs=[];async function scan(relative){const file=await vaults.resolve(relative),stat=await fs.stat(file);if(stat.isDirectory()){for(const item of await vaults.list(relative))await scan(item.path);}else if(/\.(md|markdown|mdown|txt)$/i.test(file)){const doc=await readDocument(file);const newFile=destination+file.slice(before.length);const text=relocateImages(doc.text,src=>{if(/^[a-z][a-z0-9+.-]*:/i.test(src)||path.isAbsolute(src)||src.startsWith('#'))return src;let decoded;try{decoded=decodeURIComponent(src);}catch{return src;}let target=path.resolve(path.dirname(file),decoded);if(target===before||target.startsWith(before+path.sep))target=destination+target.slice(before.length);return path.relative(path.dirname(newFile),target).replace(/\\/g,'/');});if(text!==doc.text)docs.push({doc,newFile,text});}}
      await scan(data.path);const next=await vaults.move(data.path,data.parent||'');
      try{for(const item of docs)await atomicSave(item.newFile,item.text,item.doc);}catch(error){for(const item of docs)await atomicSave(item.newFile,item.doc.text,item.doc);await fs.rename(destination,before);throw error;}
      await vaults.remapBookmarks(data.path,next);for(const [id,doc] of tabStates)if(doc&&(doc.path===before||doc.path.startsWith(before+path.sep)))tabStates.set(id,await readDocument(destination+doc.path.slice(before.length)));
      let current=null;if(documentState&&(documentState.path===before||documentState.path.startsWith(before+path.sep)))current=await openFile(destination+documentState.path.slice(before.length));return {path:next,current};
    }
    if(action==='rename'){const before=await vaults.resolve(data.path);const next=await vaults.rename(data.path,data.name);await vaults.remapBookmarks(data.path,next);for(const doc of tabStates.values())if(doc&&(doc.path===before||doc.path.startsWith(before+path.sep)))doc.path=(await vaults.resolve(next))+doc.path.slice(before.length);const after=await vaults.resolve(next);let current=null;if(documentState&&(documentState.path===before||documentState.path.startsWith(before+path.sep))){current=await openFile(after+documentState.path.slice(before.length));}return {path:next,current};}
    if(action==='trash'){if(!data.path)throw Error('不能删除仓库根目录');const file=await vaults.resolve(data.path);const result=await dialog.showMessageBox(win,{type:'warning',message:'将 '+path.basename(file)+' 移到系统回收站？',buttons:['取消','移到回收站'],defaultId:0,cancelId:0});if(result.response!==1)return null;await shell.trashItem(file);await vaults.remapBookmarks(data.path,null);for(const [id,doc] of tabStates)if(doc&&(doc.path===file||doc.path.startsWith(file+path.sep)))tabStates.set(id,null);const cleared=documentState&&(documentState.path===file||documentState.path.startsWith(file+path.sep));if(cleared)documentState=null;return {cleared};}
    if(action==='reveal'){shell.showItemInFolder(await vaults.resolve(data.path||''));return true;}
    throw Error('未知仓库操作');
  });
  app.setAppUserModelId('local.chengjian.notes');
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  win.on('close', event => { if (dirty && !closing) { event.preventDefault(); if (!closePending) { closePending = true; win.webContents.send('request-close'); } } });
  win.once('ready-to-show', () => { if (!process.env.MOYE_TEST_PROFILE) win.show(); });
  register('initial', () => initialFile ? openFile(initialFile) : null);
  register('open', async () => {
    const result = await dialog.showOpenDialog(win, { title: '打开 Markdown 文档', filters, properties: ['openFile'] });
    return result.canceled ? null : openFile(result.filePaths[0]);
  });
  register('new', () => { documentState = null; return state(); });
  register('dirty', value => { dirty = Boolean(value); win.setTitle(`${dirty ? '● ' : ''}${documentState ? path.basename(documentState.path) : '未命名'} — 简成笔记`); });
  register('confirm-leave', async () => {
    const { response } = await dialog.showMessageBox(win, { type: 'question', title: '保存修改', message: '当前文档有未保存的修改', buttons: ['保存', '不保存', '取消'], defaultId: 0, cancelId: 2, noLink: true });
    return ['save', 'discard', 'cancel'][response];
  });
  register('save', async ({ text, saveAs, automatic = false, suggestedName }) => {
    if (typeof text !== 'string' || Buffer.byteLength(text) > 40 * 1024 * 1024) throw new Error('文档内容过大。');
    let target = documentState?.path;
    if (automatic && !target) throw new Error('文档尚未选择保存位置');
    if (!target || saveAs) {
      const result = await dialog.showSaveDialog(win, { title: '保存 Markdown 文档', defaultPath: target || path.basename(suggestedName || '未命名.md'), filters });
      if (result.canceled) return null;
      target = result.filePath;
    }
    // A moved/deleted parent cannot be repaired by choosing "overwrite".
    if(target){
      const parent=await fs.stat(path.dirname(target)).catch(e=>{if(e.code==='ENOENT'||e.code==='ENOTDIR')return null;throw e;});
      if(!parent?.isDirectory()){
        if(automatic)throw new Error('自动保存已暂停：原保存文件夹不存在或不可用，请使用保存选择新位置。');
        const choice=await dialog.showSaveDialog(win,{title:'原文件夹不存在，请为当前内容选择新的保存位置',defaultPath:path.join(app.getPath('documents'),path.basename(target)),filters});
        if(choice.canceled)return null;
        target=choice.filePath;
        const destination=await fs.stat(path.dirname(target)).catch(()=>null);
        if(!destination?.isDirectory())throw new Error('选择的保存文件夹不可用，当前编辑内容已保留，请选择有效位置。');
      }
    }
    return withFileWrite(target, async () => {
      if (documentState && target === documentState.path) {
        const disk = await fs.readFile(target).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
        if (!disk || hash(disk) !== documentState.hash) {
          if (automatic) throw new Error('自动保存已暂停：文件被其他程序修改，请手动保存或另存为。');
          const { response } = await dialog.showMessageBox(win, { type: 'warning', message: '磁盘上的文件已被其他程序修改或删除。', detail: '覆盖会用当前编辑内容替换磁盘版本。可取消后使用“另存为”保留两份。', buttons: ['取消', '覆盖'], defaultId: 0, cancelId: 0, noLink: true });
          if (response !== 1) return null;
        }
      }
      text = await collectResources({ text, sourceDocument: documentState?.path, targetDocument: target, stagedImages, prepareMarkdown, relocateImages, writeImage });
      const format = documentState || { encoding: 'utf8', bom: false, eol: '\n' };
      const digest = await atomicSave(target, text, format);
      documentState = { ...format, path: target, text, hash: digest };
      return state();
    });
  });
  register('draft-read', async () => { try { const data=JSON.parse(await fs.readFile(draftFile(),'utf8'));const draftRoot=path.join(app.getPath('userData'),'draft-assets')+path.sep;for(const image of prepareMarkdown(data.text).images){if(image.src.startsWith('file:')){const file=require('node:url').fileURLToPath(image.src);if(file.startsWith(draftRoot))stagedImages.set(image.src,{path:file,name:path.basename(file)});}}return data; } catch { return null; } });
  register('draft-write', async data => {
    const file=draftFile();
    if(data===null) { await fs.unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;}); return; }
    if(typeof data.text!=='string' || Buffer.byteLength(data.text)>40*1024*1024)throw new Error('草稿过大');
    await atomicSave(file,JSON.stringify({text:data.text,name:path.basename(data.name || '未命名.md')}),{encoding:'utf8',bom:false,eol:'\n'});
  });
  register('rename-document', async name => {
    await vaultReady;
    if(typeof name!=='string' || !name.trim() || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))throw new Error('文件名包含无效字符');
    if(!/\.md$/i.test(name))name+='.md';
    if(!documentState)return {name};
    const target=path.join(path.dirname(documentState.path),name);if(target===documentState.path)return state();
    if(hash(await fs.readFile(documentState.path))!==documentState.hash)throw new Error('文件已被外部修改，请重新打开后改名');
    await fs.copyFile(documentState.path,target,require('node:fs').constants.COPYFILE_EXCL);
    const before=documentState.path;await fs.unlink(before);documentState.path=target;for(const doc of tabStates.values())if(doc?.path===before)doc.path=target;if(vaults.root&&before.startsWith(vaults.root+path.sep))await vaults.remapBookmarks(path.relative(vaults.root,before),path.relative(vaults.root,target));return state();
  });
  let normalBounds, wasMaximized, floating=false;
  register('float-window', enabled => {
    if(enabled && !floating){wasMaximized=win.isMaximized();normalBounds=win.getNormalBounds();if(wasMaximized)win.unmaximize();win.setMinimumSize(380,360);win.setSize(520,650);win.setAlwaysOnTop(true);}
    else if(!enabled && floating){win.setAlwaysOnTop(false);win.setMinimumSize(980,650);if(normalBounds)win.setBounds(normalBounds);if(wasMaximized)win.maximize();}
    floating=Boolean(enabled);return floating;
  });
  register('print-document', () => new Promise(resolve=>win.webContents.print({silent:false,printBackground:true},(success,reason)=>resolve({success,reason}))));
  register('theme-image', async () => {
    const result=await dialog.showOpenDialog(win,{title:'选择主题背景图片',filters:[{name:'图片',extensions:['png','jpg','jpeg','webp']}],properties:['openFile']});if(result.canceled)return null;
    const bytes=await fs.readFile(result.filePaths[0]);if(bytes.length>20*1024*1024)throw new Error('主题图片不能超过 20 MB');
    const image=require('electron').nativeImage.createFromBuffer(bytes);if(image.isEmpty())throw new Error('无法读取该图片');
    const size=image.getSize();const resized=size.width>2560?image.resize({width:2560}):image;
    const folder=path.join(app.getPath('userData'),'theme-images');await fs.mkdir(folder,{recursive:true});
    const file=path.join(folder,require('node:crypto').randomUUID()+'.jpg');await fs.writeFile(file,resized.toJPEG(88));return {url:pathToFileURL(file).href,thumbnail:resized.resize({width:200}).toDataURL()};
  });
  async function stageWordHTML(html,folder){
    for(const match of [...html.matchAll(/<img\b[^>]*>/gi)]){
      const attr=match[0].match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);if(!attr)continue;
      const raw=(attr[1]??attr[2]??attr[3]).replace(/&amp;/g,'&');if(/^(https?:|data:)/i.test(raw))continue;
      let file;try{file=raw.startsWith('file:')?require('node:url').fileURLToPath(raw):path.resolve(folder,decodeURIComponent(raw));}catch{continue;}
      if(!/\.(png|jpe?g|gif|bmp|svg|webp)$/i.test(file))continue;
      const staged=await writeImage(await fs.readFile(file),path.basename(file),null);
      html=html.replace(match[0],match[0].replace(attr[0],'src="'+staged.src+'"'));
    }
    return html;
  }
  register('paste-word',async ({html,plain})=>{
    if(typeof html!=='string'||html.length>20*1024*1024)throw new Error('粘贴内容过大');
    // Prefer the matching Office VML vector source when it precedes a fallback bitmap.
    for(const pair of [...html.matchAll(/<v:imagedata\b[^>]*\bsrc=["']([^"']+)["'][^>]*>[\s\S]{0,1800}?<img\b[^>]*>/gi)]){
      const raw=pair[1].replace(/&amp;/g,'&');let file;try{file=raw.startsWith('file:')?require('node:url').fileURLToPath(raw):path.resolve(app.getPath('temp'),decodeURIComponent(raw));}catch{continue;}
      if(!/\.(emf|wmf|emz|wmz)$/i.test(file))continue;
      const vector=await renderVector(file);if(!vector)continue;
      const original=pair[0].match(/<img\b[^>]*>$/i)[0],staged=await writeImage(vector.bytes,'公式高清.png',null);
      const replacement=original.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,'src="'+staged.src+'"');html=html.replace(pair[0],pair[0].slice(0,-original.length)+replacement);
    }
    const plainHTML=html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<xml\b[^>]*>[\s\S]*?<\/xml>/gi,'').replace(/<(?:m:)?(?:oMath|oMathPara|math)\b[^>]*>[\s\S]*?<\/(?:m:)?(?:oMath|oMathPara|math)>/gi,'').replace(/<!--[\s\S]*?-->/g,'').replace(/<[^>]+>/g,'').replace(/&nbsp;|\s/g,'');
    if(!plainHTML && [...html.matchAll(/<img\b/gi)].length<=1){const vector=await renderVector();if(vector){const staged=await writeImage(vector.bytes,'公式高清.png',null);if(/<img\b/i.test(html))html=html.replace(/(<img\b[^>]*\bsrc=)["'][^"']*["']/i,'$1"'+staged.src+'"');else html='<p><img src="'+staged.src+'" width="'+vector.width+'"></p>';}}
    if(!/<img\b/i.test(html) && /<(?:m:)?(?:oMath|math)\b/i.test(html+' '+plain))throw new Error('剪贴板没有 Word 原始公式图片。请在 Word 中复制公式为图片后重试，以保持原样。');
    return {html:await stageWordHTML(html,app.getPath('temp'))};
  });
  register('image', async () => {
    const result = await dialog.showOpenDialog(win, { title: '插入图片', filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'] }], properties: ['openFile'] });
    if (result.canceled) return null;
    return importImage(result.filePaths[0]);
  });
  register('dropped-image', async image => {
    if (!image || typeof image.name !== 'string' || image.name.length > 255 || !(image.bytes instanceof Uint8Array) || !image.bytes.length) throw new Error('无法读取拖入的图片，请重试。');
    return writeImage(Buffer.from(image.bytes), path.basename(image.name));
  });
  register('paste-image', async () => {
    const vector=await renderVector();if(vector)return {...await writeImage(vector.bytes,'高清粘贴图片.png'),width:vector.width};
    const formats = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/avif': 'avif', 'image/svg+xml': 'svg' };
    for (const item of await clipboard.read()) {
      const type = Object.keys(formats).find(type => item.types.includes(type));
      if (!type) continue;
      const blob = await item.getType(type);
      return writeImage(Buffer.from(await blob.arrayBuffer()), `粘贴图片-${Date.now()}.${formats[type]}`);
    }
    throw new Error('剪贴板中没有可用图片，请重新复制图片或使用“＋ 图片”选择文件。');
  });
  async function writeImage(bytes, name, targetDocument = documentState?.path) {
    if (bytes.length > 40 * 1024 * 1024) throw new Error('图片超过 40 MB，请缩小文件后重试。');
    const ext = path.extname(name).toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif'].includes(ext)) throw new Error('暂不支持这种图片格式，请使用 PNG、JPG、SVG 等常见格式。');
    const folderName = targetDocument ? `${path.basename(targetDocument, path.extname(targetDocument))}.assets` : null;
    if (!targetDocument && !imageStagingDirectory) imageStagingDirectory = path.join(app.getPath('userData'), 'draft-assets');
    const folder = targetDocument ? path.join(path.dirname(targetDocument), folderName) : imageStagingDirectory;
    await fs.mkdir(folder, { recursive: true });
    const uniqueName = `${path.basename(name, ext).replace(/[<>:"/\\|?*]/g, '_')}-${require('node:crypto').randomUUID().slice(0, 8)}${ext}`;
    await fs.writeFile(path.join(folder, uniqueName), bytes, { flag: 'wx' });
    if (!targetDocument) {
      const src = pathToFileURL(path.join(folder, uniqueName)).href;
      stagedImages.set(src, { path: path.join(folder, uniqueName), name });
      return { src, name: path.basename(name, ext) };
    }
    return { src: encodePath(`${folderName}/${uniqueName}`), name: path.basename(name, ext) };
  }
  async function importImage(file) { return writeImage(await fs.readFile(file), path.basename(file)); }
  register('resolve-images', sources => {
    if (!Array.isArray(sources) || sources.length > 10000) throw new Error('图片数量过多。');
    return sources.map(src => {
      if (typeof src !== 'string') return '';
      if (/^https?:\/\//i.test(src) || /^data:image\/(png|jpeg|gif|webp|avif|bmp);base64,/i.test(src)) return src;
      if (/^file:\/\//i.test(src)) return src;
      if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^[a-z]:[\\/]/i.test(src)) return '';
      let decoded = src; try { decoded = decodeURIComponent(src); } catch {}
      if (!path.isAbsolute(decoded) && !documentState) return '';
      return pathToFileURL(path.resolve(documentState ? path.dirname(documentState.path) : '', decoded)).href;
    });
  });
  register('external-link', async url => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) return shell.openExternal(url);
    return require('./research.cjs').openZoteroSource(url);
  });
  register('close-result', allow => { closePending = false; if (allow) { closing = true; win.close(); } });
  const windowWebId=win.webContents.id;win.on('closed',()=>{for(const handlers of routes.values())handlers.delete(windowWebId);});
  win.loadFile(path.join(__dirname, '../dist/index.html'));
  return win;
}
function openWindows(files) {
  for (const file of files.length ? files : [null]) {
    createEditorWindow(file).catch(error => dialog.showErrorBox('简成笔记无法打开窗口', error.message));
  }
}
app.whenReady().then(()=>openWindows(startupFiles));
app.on('window-all-closed', async () => {
  // Draft assets survive restarts so recovered unsaved documents retain their images.
  app.quit();
});


