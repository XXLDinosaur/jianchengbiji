const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {setTimeout:delay}=require('node:timers/promises');
const exe = process.env.EDITOR_TEST_EXECUTABLE || require('electron');
const prefix = process.env.EDITOR_TEST_EXECUTABLE ? [] : [path.resolve(__dirname,'..')];

async function run() {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'moye-tab-safety-'));
  const profile=path.join(temp,'profile');
  const env={...process.env,MOYE_TEST_PROFILE:profile};
  delete env.ELECTRON_RUN_AS_NODE;
  let app,page,secondary;
  const errors=[];
  const names=['甲.md','乙.md','丙.md','丁.md'];
  const files=names.map(name=>path.join(temp,name));
  const active=async file=>{
    await page.waitForFunction(f=>document.getElementById('status').title===f,file);
    await page.locator('.tiptap[contenteditable=true]').waitFor();
  };
  const tabs=()=>page.getByRole('tab');
  async function launch(...args){
    app=await _electron.launch({executablePath:exe,args:[...prefix,...args],env});
    if(args.length) {
      // Start the second process before even asking Playwright for the first
      // window. Both files must survive the renderer's initial load.
      secondary=spawn(exe,[...prefix,files[1],files[2],files[1]],{env,windowsHide:true,stdio:'ignore'});
    }
    page=await app.firstWindow();
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].showInactive());
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
  }
  async function stop(normal=false) {
    if(!app) return;
    if (normal) {
      const closed=page.waitForEvent('close');
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
      await closed;
    } else await app.evaluate(({app})=>app.exit(0)).catch(()=>{});
    await app.close().catch(()=>{});
    app=null;
  }
  async function end(text){
    const el=page.locator('.tiptap');
    await el.focus();
    await el.press('Control+End');
    await page.keyboard.insertText(text);
  }
  async function clickTab(name) {
    await page.getByRole('tab',{name}).click();
    await active(path.join(temp,name));
  }
  async function drafts(){
    return (await fs.readdir(profile)).filter(file=>/^draft.*\.json$/.test(file));
  }
  try {
    await Promise.all(files.map((file,i)=>fs.writeFile(file,'# 方案'+i+'\n\n第 '+i+' 段\n\n第二段\n')));
    await launch(files[0]);
    await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===3);
    await active(files[1]);
    assert.equal(await page.locator('#helpDialog').isVisible(),false);
    await end('追加乙');
    await clickTab('甲.md');
    await end('追加甲');
    await clickTab('丙.md');
    for(let i=0;i<50;i++){
      if ((await fs.readFile(files[0],'utf8')).includes('追加甲') && (await fs.readFile(files[1],'utf8')).includes('追加乙')) break;
      await delay(100);
    }
    for(const [n,own,other] of [[0,'甲','乙'],[1,'乙','甲']]) {
      const text=await fs.readFile(files[n],'utf8');
      assert.ok(text.includes('追加'+own) && !text.includes('追加'+other));
    }
    assert.doesNotMatch(await fs.readFile(files[2],'utf8'),/追加/);
    assert.equal(await page.locator('#saveState').textContent(),'已保存');

    // A real mouse drag across paragraphs, then a keyboard collapse.
    const first=page.locator('.tiptap p').first(),last=page.locator('.tiptap p').last();
    const a=await first.boundingBox(),b=await last.boundingBox();
    await page.mouse.move(a.x+1,a.y+a.height/2);
    await page.mouse.down();
    await page.mouse.move(b.x+135,b.y+b.height/2,{steps:6});
    await page.mouse.up();
    await page.waitForFunction(()=>document.getElementById('wordCount').textContent==='6/9 字');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(()=>document.getElementById('wordCount').textContent==='9 字');
    await page.keyboard.press('Shift+Home');
    await page.waitForFunction(()=>document.getElementById('wordCount').textContent==='3/9 字');
    assert.equal(await page.locator('#saveState').textContent(),'已保存');
    await page.locator('#outlineResize').focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('End');
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(980,650));
    await page.waitForFunction(()=>innerWidth<1100);
    await page.waitForFunction(()=>documentOutline.offsetWidth<=documentOutline.parentElement.clientWidth-456);
    assert.ok(await page.locator('#documentScroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await page.locator('.topbar').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.locator('#outlineResize').press('Enter');
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,920));

    await app.evaluate(({dialog},paths)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:paths});},
      [path.join(temp,'文件不存在.md'),files[3],files[0]]);
    await page.keyboard.press('Control+o');
    await active(files[0]);
    assert.equal(await tabs().count(),4);
    const x=await tabs().first().boundingBox(), y=await tabs().last().boundingBox();
    await page.mouse.move(x.x+x.width/2,x.y+x.height/2);
    await page.mouse.down();
    await page.mouse.move(y.x+y.width-3,y.y+y.height/2,{steps:8});
    await page.mouse.up();
    assert.equal(await tabs().last().getAttribute('aria-label'),'甲.md');
    assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
    await tabs().last().dblclick();
    await page.locator('#inlineFileName').fill('校订稿.md');
    await page.locator('#inlineFileName').press('Enter');
    await active(path.join(temp,'校订稿.md'));
    assert.match(await fs.readFile(path.join(temp,'校订稿.md'),'utf8'),/追加甲/);

    for(const text of ['第一份草稿','第二份草稿']) {
      await page.keyboard.press('Control+t');
      await active('');
      await end(text);
      await page.waitForFunction(()=>document.getElementById('saveState').textContent==='草稿已保存');
    }
    assert.equal((await drafts()).length,2);
    await page.keyboard.press('Control+t');
    await page.waitForFunction(()=>document.getElementById('fileName').textContent==='未命名 3.md');
    await end('撤销到空白');
    await page.waitForFunction(()=>document.getElementById('saveState').textContent==='草稿已保存');
    assert.equal((await drafts()).length,3);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(()=>document.getElementById('saveState').textContent==='新文档');
    await stop(true);
    await launch();
    await page.waitForFunction(()=>document.querySelectorAll('.document-tab').length===2);
    const seen=[];
    for(let i=0;i<2;i++) {
      await tabs().nth(i).click();
      await page.waitForFunction(i=>document.querySelectorAll('[role=tab]')[i]?.getAttribute('aria-selected')==='true',i);
      seen.push((await page.locator('.tiptap').innerText()).trim());
    }
    assert.deepEqual(seen.sort(),['第一份草稿','第二份草稿'].sort());
    await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},path.join(temp,'已存草稿.md'));
    await page.keyboard.press('Control+s');
    await page.waitForFunction(()=>document.getElementById('saveState').textContent==='已保存');
    assert.equal((await drafts()).length,1);
    await page.keyboard.press('Control+w');
    await active('');
    await stop(true);
    await launch();
    await page.locator('.tiptap').waitFor();
    const recovered=(await page.locator('.tiptap').innerText()).trim();
    const saved=(await fs.readFile(path.join(temp,'已存草稿.md'),'utf8')).trim();
    assert.deepEqual([recovered,saved].sort(),seen);
    assert.deepEqual(errors,[]);
    console.log('PASS tab safety: rapid launch, background autosave, mouse and keyboard selection, narrow layout, file picker, reorder, rename, close and recover two independent drafts');
  } finally {
    if(secondary && secondary.exitCode==null) secondary.kill();
    await stop();
    await fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:250});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
