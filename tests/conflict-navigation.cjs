const assert=require('node:assert/strict');
const { _electron }=require('playwright');
const path=require('node:path');
const fs=require('node:fs/promises');
const os=require('node:os');

(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'document-conflict-'));
  const a=path.join(dir,'原文.md'), b=path.join(dir,'另一篇.md');
  let app;
  try {
    await fs.writeFile(a,'# 原文\n\n内容');
    await fs.writeFile(b,'第二份内容');
    const env={...process.env,MOYE_TEST_PROFILE:path.join(dir,'profile')};
    delete env.ELECTRON_RUN_AS_NODE;
    const exe=env.EDITOR_TEST_EXECUTABLE;
    app=await _electron.launch({executablePath:exe||require('electron'),args:exe?[a]:[process.cwd(),a],env});
    const p=await app.firstWindow();
    p.setDefaultTimeout(8500);
    const ready=()=>p.locator('.tiptap[contenteditable=true]').waitFor();
    const waitFile=async file=>{
      await p.waitForFunction(file=>document.querySelector('#status').title===file,file);
      await ready();
    };
    await waitFile(a);
    await app.evaluate(({dialog},b)=>{
      global.confirmations=[];
      dialog.showMessageBox=async(_win,opts)=>{global.confirmations.push(opts.message);return {response:2};};
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[b]});
      dialog.showSaveDialog=async()=>({canceled:false,filePath:b});
    },b);
    await p.locator('.tiptap').click();
    await p.keyboard.press('Control+End');
    await p.keyboard.insertText('本地修改');
    await fs.writeFile(a,'# 外部修改');
    await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('自动保存已暂停'));
    await p.keyboard.press('Control+n');
    await waitFile('');
    await p.keyboard.press('Control+o');
    await waitFile(b);
    assert.equal(await p.locator('[role=tab]').count(),3);
    assert.deepEqual(await app.evaluate(()=>global.confirmations),[]);
    // Repeatedly cancel closing the window, including while the dirty document is in the background.
    for(let n=1;n<=2;n++){
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
      await waitFile(a);
      await p.waitForFunction(()=>document.querySelector('.tiptap').isContentEditable);
      assert.equal(await app.evaluate(()=>global.confirmations.length),n);
      assert.match(await p.locator('.tiptap').innerText(),/本地修改/);
    }
    await p.keyboard.press('Control+Shift+s');
    await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('其他标签'));
    await ready();
    assert.equal(await fs.readFile(b,'utf8'),'第二份内容','禁止另存为到其他打开中的文件');
    await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1});});
    await p.keyboard.press('Control+w');
    await waitFile('');
    assert.equal(await p.locator('[role=tab]').count(),2);
    assert.equal(await fs.readFile(a,'utf8'),'# 外部修改');
    console.log('PASS conflict: switching preserves edits, cancel whole-window close twice, save-as collision and discard without overwriting external edits');
  } finally {
    if(app){await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
