const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const exe = process.env.EDITOR_TEST_EXECUTABLE || require('electron');
const args = process.env.EDITOR_TEST_EXECUTABLE ? [] : [root];
async function checkFile(page, file, theme) {
  page.setDefaultTimeout(8000);
  await page.waitForFunction(file => document.querySelector('#status')?.title === file &&
    document.querySelector('#usageGuide'), file, {polling:16});
  assert.equal(await page.locator('#usageGuide').isVisible(), false, '直接打开文件时应显示正文');
  await page.locator('.tiptap[contenteditable=true]').waitFor();
  if (theme) assert.equal(await page.locator('body').getAttribute('data-theme'), theme);
}
async function select(page, start, end, other = 0) {
  await page.locator('.tiptap').evaluate((editor, [start,end,other]) => {
    const paragraphs = editor.querySelectorAll('p');
    editor.focus();
    getSelection().setBaseAndExtent(paragraphs[0].firstChild, start, paragraphs[other].firstChild, end);
  }, [start,end,other]);
}
async function count(page, text) {
  await page.waitForFunction(text => document.querySelector('#wordCount').textContent === text, text);
}
async function appendAndSave(page,text) {
  await page.locator('.tiptap').press('Control+End');
  await page.keyboard.insertText(text);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(text=>document.querySelector('.tiptap').textContent.endsWith(text) &&
    document.querySelector('#saveState').textContent==='已保存', text);
}
async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-navigation-'));
  const vault = path.join(temp,'测试仓库');
  const profile = path.join(temp,'profile');
  const env = { ...process.env, MOYE_TEST_PROFILE:profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const header = '第五章 城市自然课堂的春季路线与各个观察点的记录方式以及安全须知';
  const a = path.join(vault, header+'.md'), b = path.join(vault,'乙 第二份材料.md'), c = path.join(vault,'丙 另一份材料.md');
  const words = 25962 - header.replace(/\s/g,'').length;
  const d = path.join(temp,'另一篇两万多字的笔记.md');
  const section = '沿河的步道连接了几处小公园。早上有人骑车经过，傍晚，居民们喜欢在树荫下散步。';
  const paragraph = section.repeat(8).slice(0,200);
  const content = '# '+header+'\n\n'+paragraph+'\n\n'+(paragraph+'\n\n').repeat(127)+'尾'.repeat(words-25600);
  const chapters = Array.from({length:30}, (_,i)=>'## 第'+(i+1)+'节\n\n'+(section.repeat(4)+'\n\n').repeat(5)).join('');
  const secondLong = chapters+'补'.repeat(23041-chapters.replace(/[#\s]/g,'').length);
  let app;
  const errors = [], children = new Set();
  async function launch(...files) {
    app = await _electron.launch({executablePath:exe,args:[...args,...files],env});
    app.on('window', p => p.on('pageerror', e => errors.push(e.message)));
    const page = await app.firstWindow();
    await app.evaluate(({BrowserWindow})=>{
      const win = BrowserWindow.getAllWindows()[0];
      win.setPosition(-16000,-16000);
      win.showInactive();
    });
    return page;
  }
  async function stop() {
    if (!app) return;
    await app.evaluate(({app})=>app.exit(0)).catch(()=>{});
    await app.close().catch(()=>{});
    app = null;
  }
  function external(file) {
    const child = spawn(exe,[...args,file],{env,windowsHide:true,stdio:'ignore'});
    children.add(child);
    child.once('exit', code=>{children.delete(child); if(code!==0)errors.push('second launch exit '+code);});
    child.once('error', e=>errors.push(e.message));
  }
  try {
    await fs.mkdir(profile);
    await fs.mkdir(vault);
    await fs.writeFile(path.join(profile,'vaults.json'),JSON.stringify({root:vault,recent:[vault]}));
    await fs.writeFile(a,content);
    await fs.writeFile(b,'# 第二份材料\n\n乙 版本');
    await fs.writeFile(c,'# 另一份材料\n\n三');
    await fs.writeFile(d,secondLong);
    const first = await launch(a);
    await checkFile(first,a);
    await count(first,'25,962 字');
    const line = await first.locator('.tiptap p').first().boundingBox();
    await first.mouse.move(line.x+2, line.y+12);
    await first.mouse.down();
    await first.mouse.move(line.x+174, line.y+12,{steps:8});
    await first.mouse.up();
    const dragged = await first.evaluate(()=>getSelection().toString().length);
    assert.ok(dragged > 0 && dragged < 200);
    await count(first,dragged+'/25,962 字');
    await select(first,0,200);
    await count(first,'200/25,962 字');
    assert.equal(await first.locator('#wordCount').getAttribute('aria-label'),'选中 200 字，全文 25,962 字');
    await select(first,190,1);
    await count(first,'189/25,962 字');
    await select(first,190,10,1);
    await count(first,'20/25,962 字');
    await first.keyboard.press('Control+a');
    await count(first,'25,962/25,962 字');
    await first.keyboard.press('ArrowRight');
    await count(first,'25,962 字');
    assert.equal(await first.locator('#saveState').textContent(),'已保存');
    await first.locator('#navigationPaneTab').click();
    const panel = first.locator('#vaultPanel'), handle = first.locator('#sidebarResize');
    const width = ()=>panel.evaluate(el=>el.offsetWidth);
    const basis = await width();
    const heading = panel.locator('.outline-item').first();
    await heading.waitFor();
    assert.ok(await heading.evaluate(el=>el.scrollWidth <= el.clientWidth && el.offsetHeight > 35));
    const box = await handle.boundingBox();
    await first.mouse.move(box.x + box.width/2, box.y + 36);
    await first.mouse.down();
    await first.mouse.move(box.x + box.width/2 + 168, box.y + 60, {steps:10});
    await first.mouse.up();
    assert.equal(await width(),basis+168);
    assert.equal(await handle.getAttribute('aria-valuenow'),String(basis+168));
    for (const view of ['filesPaneTab','vaultSearchTab','tagsPaneTab','navigationPaneTab']) {
      await first.locator('#'+view).click();
      assert.equal(await width(),basis+168);
    }
    await handle.focus();
    await first.keyboard.press('Shift+ArrowRight');
    assert.equal(await width(),basis+208);
    await first.locator('#colorsBtn').click();
    await first.locator('[data-scheme=celadon]').click();
    await first.locator('#schemesDialog button.primary').click();
    await select(first,0,200);
    await count(first,'200/25,962 字');
    await fs.mkdir(path.join(root,'test-results'),{recursive:true});
    await first.screenshot({path:path.join(root,'test-results','notes-selection.png'),scale:'css'});
    const start = Date.now(), opened = app.waitForEvent('window',{timeout:10000});
    external(b);
    const second = await opened;
    await checkFile(second,b,'celadon');
    console.log('Second external file ready in '+(Date.now()-start)+' ms');
    await count(second,'8 字');
    assert.equal(await second.locator('#vaultPanel').evaluate(el=>el.offsetWidth),basis+208);
    assert.equal(await first.locator('.document-tab').count(),1);
    assert.equal(await second.locator('.document-tab').count(),1);
    await count(first,'200/25,962 字');
    await select(second,0,4);
    await count(second,'3/8 字');
    await second.locator('#sidebarResize').dblclick();
    assert.equal(await second.locator('#vaultPanel').evaluate(el=>el.offsetWidth),basis);
    await second.locator('#filesPaneTab').click();
    await second.locator('#vaultTree [data-path="'+path.basename(c)+'"]').click();
    await checkFile(second,c,'celadon');
    await count(second,'6 字');
    assert.equal(await second.locator('.document-tab').count(),2);
    await second.locator('.document-tab [role=tab]').first().click();
    await checkFile(second,b,'celadon');
    await count(second,'8 字');
    await checkFile(first,a,'celadon');
    assert.equal(await first.locator('.document-tab').count(),1);
    await first.locator('#floatBtn').click();
    await first.locator('body.floating').waitFor();
    assert.equal(await handle.isVisible(),false);
    await first.locator('#restoreWindowBtn').click();
    await handle.waitFor();
    await handle.press('End');
    assert.ok(await first.locator('#documentScroll').evaluate(el=>el.clientWidth>=420));
    await handle.press('Home');
    assert.equal(await width(),Number(await handle.getAttribute('aria-valuemin')));
    await handle.dblclick();
    assert.equal(await width(),basis);
    await stop();
    const cold = await launch(a);
    await checkFile(cold,a,'celadon');
    assert.equal(await cold.locator('#vaultPanel').evaluate(el=>el.offsetWidth),basis);
    const longStart = Date.now(), longWindow = app.waitForEvent('window',{timeout:12000});
    external(d);
    const large = await longWindow;
    await (await app.browserWindow(large)).evaluate(win=>{
      win.setPosition(-16000,-16000);
      win.showInactive();
    });
    await checkFile(large,d,'celadon');
    await count(large,'23,041 字');
    const loaded = Date.now()-longStart;
    const state = await large.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(document.visibilityState)))));
    console.log('23,041 characters, 30 headings, editable in '+loaded+' ms, two frames in '+(Date.now()-longStart)+' ms ('+state+')');
    assert.equal(await large.locator('.outline-item').count(),30);
    const next = app.waitForEvent('window',{timeout:10000});
    external(c);
    const small = await next;
    await checkFile(small,c,'celadon');
    await Promise.all([appendAndSave(small,'仅小窗'),appendAndSave(large,'仅长文')]);
    const shortSaved = await fs.readFile(c,'utf8'), longSaved = await fs.readFile(d,'utf8');
    assert.ok(shortSaved.includes('仅小窗') && !shortSaved.includes('仅长文'));
    assert.ok(longSaved.includes('仅长文') && !longSaved.includes('仅小窗'));
    await count(large,'23,044 字');
    await cold.locator('#filesPaneTab').click();
    await cold.locator('#vaultTree .vault-row').nth(2).waitFor();
    await cold.evaluate(names=>{
      for(const name of names) document.querySelector('#vaultTree [data-path="'+name+'"]').click();
    },[path.basename(b),path.basename(c)]);
    await checkFile(cold,c,'celadon');
    assert.equal(await cold.locator('.document-tab').count(),3);
    await count(cold,'9 字');
    await cold.keyboard.press('Control+Tab');
    await checkFile(cold,a,'celadon');
    await count(cold,'25,962 字');
    await cold.keyboard.press('Control+n');
    await cold.waitForFunction(()=>document.querySelectorAll('.document-tab').length===4 && !document.querySelector('.tiptap').textContent);
    await cold.locator('.tiptap').focus();
    await cold.keyboard.insertText('重启后恢复草稿');
    await cold.waitForFunction(()=>document.querySelector('#saveState').textContent==='草稿已保存');
    await stop();
    const recovered = await launch();
    await recovered.locator('#usageGuide[hidden]').waitFor({state:'attached',timeout:7000});
    assert.equal(await recovered.locator('.tiptap').textContent(),'重启后恢复草稿');
    assert.equal(await recovered.locator('.document-tab').count(),4);
    await count(recovered,'7 字');
    assert.equal(await fs.readFile(a,'utf8'),content);
    assert.equal(await fs.readFile(b,'utf8'),'# 第二份材料\n\n乙 版本');
    assert.deepEqual(errors,[]);
    console.log('PASS selection, count reset, persisted sidebar, navigation wrapping, separate windows, existing tabs, theme and rapid relaunch');
  } finally {
    for (const child of children) child.kill();
    await stop();
    await fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
