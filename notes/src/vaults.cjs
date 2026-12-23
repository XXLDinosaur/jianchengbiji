const fs=require('node:fs/promises'),path=require('node:path');
class Vaults {
 constructor(config){this.config=config;this.recent=[];this.root=null;this.bookmarks={};this.names={};this.ids={};}
 async init(){
  try {
   const data=JSON.parse(await fs.readFile(this.config,'utf8'));
   this.recent=data.recent||[];this.bookmarks=data.bookmarks||{};this.names=data.names||{};this.ids=data.ids||{};
   const needsIds=this.recent.some(root=>!this.ids[root]);
   for(const root of this.recent)this.ids[root] ||= require('node:crypto').randomUUID();
   // Additional windows read an existing vault without rewriting the shared preferences.
   if(data.root)await this.select(data.root,needsIds || !this.ids[data.root] || this.recent[0]!==data.root);
  }catch{}
  return this.state();
 }
 state(){return {root:this.root,recent:this.recent,bookmarks:this.bookmarks,names:this.names,ids:this.ids};}
 async createNote(parent, suggestedName, markdown) {
  if (typeof markdown !== 'string' || Buffer.byteLength(markdown) > 2_000_000) throw Error('模板内容无效或过大');
  const root = this.root;
  const folder = await this.resolve(parent);
  const stem = this.name(suggestedName).replace(/\.md$/i, '');
  this.name(stem);
  for (let number = 1; number <= 10000; number++) {
   if (root !== this.root) throw Error('仓库已切换，请重试');
   const name = stem + (number === 1 ? '' : ' (' + number + ')') + '.md';
   const file = path.join(folder, name);
   let handle;
   try { handle = await fs.open(file, 'wx'); }
   catch (error) { if (error.code === 'EEXIST') continue; throw error; }
   try {
    try { await handle.writeFile(markdown, 'utf8'); }
    finally { await handle.close(); }
   } catch (error) { await fs.unlink(file); throw error; }
   return path.relative(root, file);
  }
  throw Error('同名文档过多，请更换标题');
 }
 async persist(){await fs.mkdir(path.dirname(this.config),{recursive:true});await fs.writeFile(this.config,JSON.stringify(this.state()));}
 async select(folder,persist=true){const root=await fs.realpath(folder);if(!(await fs.stat(root)).isDirectory())throw Error('请选择文件夹');this.root=root;this.ids[root] ||= require('node:crypto').randomUUID();this.recent=[root,...this.recent.filter(p=>p!==root)].slice(0,15);if(persist)await this.persist();return this.state();}

 async manage(action,root,name){if(!this.recent.includes(root))throw Error('仓库不在列表中');if(action==='rename'){this.names[root]=this.name(name);}else if(action==='remove'){this.recent=this.recent.filter(p=>p!==root);if(this.root===root)this.root=null;}await this.persist();return this.state();}
 async moveRoot(root,parent){if(!this.recent.includes(root))throw Error('仓库不在列表中');const from=await fs.realpath(root),base=await fs.realpath(parent),target=path.join(base,path.basename(from));if(from===path.parse(from).root)throw Error('不能移动整个磁盘，请选择磁盘内的仓库文件夹');if(target===from)return this.state();const relative=path.relative(from,target);if(!relative||(!relative.startsWith('..')&&!path.isAbsolute(relative)))throw Error('不能移入仓库自身');try{await fs.lstat(target);throw Error('目标文件夹已存在');}catch(e){if(e.code!=='ENOENT')throw e;}
 try{await fs.rename(from,target);}catch(e){if(e.code!=='EXDEV')throw e;const backup=from+'.moving-'+require('node:crypto').randomUUID();await fs.rename(from,backup);try{await fs.cp(backup,target,{recursive:true,errorOnExist:true,force:false});async function verify(a,b){for(const item of await fs.readdir(a,{withFileTypes:true})){if(item.isSymbolicLink())throw Error('含链接文件的仓库暂不支持跨盘移动');const source=path.join(a,item.name),dest=path.join(b,item.name);if(item.isDirectory())await verify(source,dest);else{const hash=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');if(hash(await fs.readFile(source))!==hash(await fs.readFile(dest)))throw Error('复制验证失败，原仓库已保留');}}}await verify(backup,target);}catch(error){await fs.rename(backup,from);throw Error(error.message+'；目标位置可能留有复制副本，请检查');}if(path.dirname(backup)!==path.dirname(from)||!path.basename(backup).startsWith(path.basename(from)+'.moving-'))throw Error('备份路径校验失败');await fs.rm(backup,{recursive:true});}
 this.recent=this.recent.map(p=>p===root?target:p);if(this.root===root)this.root=target;for(const map of [this.names,this.ids,this.bookmarks]){if(map[root]!==undefined){map[target]=map[root];delete map[root];}}await this.persist();return this.state();}
 async resolve(relative=''){if(!this.root)throw Error('请先打开仓库');if(typeof relative!=='string'||path.isAbsolute(relative))throw Error('无效路径');const target=path.resolve(this.root,relative),rel=path.relative(this.root,target);if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('路径超出仓库');let cursor=this.root;for(const part of rel.split(path.sep).filter(Boolean)){cursor=path.join(cursor,part);const stat=await fs.lstat(cursor);if(stat.isSymbolicLink())throw Error('暂不支持链接文件夹');}return target;}
 name(value){if(typeof value!=='string'||!value.trim()||/[<>:"/\\|?*\x00-\x1f]/.test(value)||/[. ]$/.test(value)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value))throw Error('名称无效');return value;}
 async list(relative=''){const folder=await this.resolve(relative),entries=await fs.readdir(folder,{withFileTypes:true});return entries.filter(e=>!e.name.startsWith('.')&&!e.isSymbolicLink()&&(e.isDirectory()||/\.(md|markdown|mdown|txt)$/i.test(e.name))).map(e=>({name:e.name,path:path.relative(this.root,path.join(folder,e.name)),folder:e.isDirectory()})).sort((a,b)=>Number(b.folder)-Number(a.folder)||a.name.localeCompare(b.name,'zh-CN',{numeric:true}));}
 async create(parent,name,folder){const base=await this.resolve(parent);name=this.name(name);if(!folder&&!/\.(md|markdown|mdown|txt)$/i.test(name))name+='.md';const target=path.join(base,name);if(folder)await fs.mkdir(target);else await fs.writeFile(target,'',{flag:'wx'});return path.relative(this.root,target);}
 async createUnique(parent,folder,source){const base=source?path.parse(source):null;for(let i=0;i<10000;i++){const name=source?base.name+' 副本'+(i?' '+i:'')+base.ext:(folder?'新建文件夹':'未命名')+(i?' '+i:'')+(folder?'':'.md');try{if(source){const from=await this.resolve(source);if(!(await fs.stat(from)).isFile())throw Error('请选择文档');const target=path.join(await this.resolve(parent),name);await fs.copyFile(from,target,require('node:fs').constants.COPYFILE_EXCL);return path.relative(this.root,target);}return await this.create(parent,name,folder);}catch(e){if(e.code!=='EEXIST')throw e;}}throw Error('同名项目过多');}
 async move(relative,parent){if(!relative)throw Error('不能移动仓库根目录');const source=await this.resolve(relative),folder=await this.resolve(parent),target=path.join(folder,path.basename(source));if(!(await fs.stat(folder)).isDirectory())throw Error('目标必须是文件夹');if(target===source)return relative;if(target.startsWith(source+path.sep))throw Error('不能移动到自身的子文件夹');try{await fs.lstat(target);throw Error('目标已存在同名文件或文件夹');}catch(e){if(e.code!=='ENOENT')throw e;}await fs.rename(source,target);return path.relative(this.root,target);}
 async bookmark(relative){await this.resolve(relative);const items=this.bookmarks[this.root]||[];this.bookmarks[this.root]=items.includes(relative)?items.filter(p=>p!==relative):[...items,relative];await this.persist();return this.state();}
 async remapBookmarks(before,after){this.bookmarks[this.root]=(this.bookmarks[this.root]||[]).flatMap(p=>p===before||p.startsWith(before+path.sep)?after===null?[]:[after+p.slice(before.length)]:[p]);await this.persist();}
 async rename(relative,name){if(!relative)throw Error('不能重命名仓库根目录');const source=await this.resolve(relative),target=path.join(path.dirname(source),this.name(name));if(source===target)return relative;try{await fs.lstat(target);throw Error('同名文件或文件夹已存在');}catch(e){if(e.code!=='ENOENT')throw e;}await fs.rename(source,target);return path.relative(this.root,target);}
}
module.exports={Vaults};
