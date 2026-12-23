const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const exe = process.env.EDITOR_TEST_EXECUTABLE || require('electron');
const args = process.env.EDITOR_TEST_EXECUTABLE ? [] : [root];
const errors = [];
function track(page) {
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => {errors.push(error.message);console.error(error.message);});
}
async function waitFile(page, file) {
  await page.waitForFunction(file => document.querySelector('#status').title === file, file, {polling:16});
  await page.locator('.tiptap[contenteditable=true]').waitFor();
  assert.equal(await page.locator('#helpDialog').isVisible(), false, '打开文件时应直接显示正文');
}
async function select(page, start, end) {
  await page.locator('.tiptap p').first().evaluate((p, [start, end]) => {
    p.closest('.tiptap').focus();
    getSelection().setBaseAndExtent(p.firstChild, start, p.firstChild, end);
  }, [start, end]);
}
async function waitCount(page, text) {
  try { await page.waitForFunction(text => document.querySelector('#wordCount').textContent === text, text); }
  catch(error) {
    console.error({expected:text,details:await page.evaluate(()=>({
      label:wordCount.textContent,focus:document.activeElement.className,selection:getSelection().toString().length,
      error:toast.textContent
    })),errors});
    throw error;
  }
}
async function typeEnd(page, text) {
  await page.locator('.tiptap').focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(text);
}
async function drag(page, handle, dx, dy) {
  const box = await handle.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, {steps: 10});
  await page.mouse.up();
}
async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'moye-tabs-'));
  const profile = path.join(temp, 'profile');
  const env = { ...process.env, MOYE_TEST_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const base = '第5章 城市公园春季花卉观察记录与周末自然课堂亲子活动筹备计划_v2.0_r';
  const [a,b,c] = [1,2,3].map(i => path.join(temp,base+i+'.md'));
  const header = '第五章 这是一个需要拉宽导航栏才能看清的长标题';
  const total = 25962;
  const contents = '# '+header+'\n\n'+'测'.repeat(200)+'  \n\n'+'内容'.repeat(100).concat('\n\n').repeat(127)+'完'.repeat(total-25400-200-header.replace(/\s/g,'').length);
  await fs.writeFile(a,contents);
  await fs.writeFile(b, '# 第二份材料\n\n乙 版本');
  await fs.writeFile(c, '# 第三份材料\n\nC 版本');
  let app;
  const processes = new Set();
  function external(...files) {
    const child = spawn(exe,[...args,...files],{env, windowsHide:true,stdio:'ignore'});
    processes.add(child);
    child.on('exit',()=>processes.delete(child));
    child.on('error',error=>errors.push(error.message));
  }
  async function launch(...files) {
    app = await _electron.launch({ executablePath:exe,args:[...args,...files],env });
    const p = await app.firstWindow();
    track(p);
    return p;
  }
  async function stop() {
    if(app) {
      await app.evaluate(({app})=>app.exit(0)).catch(()=>{});
      await app.close().catch(()=>{});
      app = null;
    }
  }
  try {
    const page = await launch(a);
    await waitFile(page,a);
    await waitCount(page,'25,962 字');
    await select(page,0,200);
    await waitCount(page,'200/25,962 字');
    await select(page,80,25);
    await waitCount(page,'55/25,962 字');
    await page.keyboard.press('Control+a');
    await waitCount(page,'25,962/25,962 字');
    await page.locator('.tiptap h1').click();
    await waitCount(page,'25,962 字');
    assert.equal(await page.locator('#saveState').textContent(),'已保存');

    const width = async p => (await p.locator('#documentOutline').boundingBox()).width;
    const oldWidth = await width(page);
    await drag(page,page.locator('#outlineResize'),245,0);
    const newWidth = await width(page);
    assert.ok(newWidth>oldWidth+230);
    assert.ok(await page.locator('.outline-item').evaluate(b=>b.scrollWidth<=b.clientWidth));
    await page.locator('#outlineBtn').click();
    assert.equal(await page.locator('#outlineResize').isVisible(),false);
    await page.locator('#outlineBtn').click();
    assert.equal(await width(page),newWidth);
    await page.locator('#colorsBtn').click();
    await page.locator('[data-scheme="celadon"]').click();
    await page.locator('#schemesDialog button.primary').click();
    await page.locator('#fileMenuBtn').click();
    await page.locator('#autoSave').uncheck();
    await page.keyboard.press('Escape');
    await typeEnd(page,'未保存甲');
    await page.locator('#documentScroll').evaluate(el=>el.scrollTop=720);
    await app.evaluate(({dialog})=>{
      global.prompts=[];
      dialog.showMessageBox=async(_w, options)=>{global.prompts.push(options);return {response:2};};
    });
    const start = Date.now();
    external(b);
    await waitFile(page,b);
    console.log('Second process launch to active document (ms)',Date.now()-start);
    assert.equal(await page.locator('.document-tab').count(),2);
    assert.equal(await page.locator('body').getAttribute('data-theme'),'celadon');
    assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
    assert.equal(await width(page),newWidth);
    await typeEnd(page,'未保存乙');
    external(a);
    await waitFile(page,a);
    assert.equal(await page.locator('.document-tab').count(),2);
    assert.ok(await page.locator('#documentScroll').evaluate(el=>Math.abs(el.scrollTop-720)<2));
    assert.match(await page.locator('.tiptap').innerText(),/未保存甲/);
    await page.locator('.tiptap').focus();
    await page.keyboard.press('Control+z');
    await waitCount(page,'25,962 字');
    await page.keyboard.press('Control+y');
    await waitCount(page,'25,966 字');
    await page.keyboard.press('Control+Tab');
    await waitFile(page,b);
    assert.match(await page.locator('.tiptap').innerText(),/未保存乙/);
    assert.equal(await app.evaluate(()=>global.prompts.length),0);
    await fs.mkdir(path.join(root,'test-results'),{recursive:true});
    await page.screenshot({path:path.join(root,'test-results/tabs-preview.png')});
    const nextWindow = app.waitForEvent('window',{timeout:15000}).catch(()=>null);
    await drag(page,page.getByRole('tab',{selected:true}),45,160);
    const second = await nextWindow;
    if (!second) throw Error('未收到独立窗口 '+await page.locator('#toast').textContent());
    track(second);
    await waitFile(second,b);
    await waitFile(page,a);
    assert.equal(await second.locator('body').getAttribute('data-theme'),'celadon');
    assert.equal(await width(second),newWidth);
    assert.match(await second.locator('.tiptap').innerText(),/未保存乙/);
    assert.equal(await second.locator('#saveState').textContent(),'未保存');
    assert.doesNotMatch(await fs.readFile(b,'utf8'),/未保存/);
    await second.locator('.tiptap').focus();
    await second.keyboard.press('Control+z');
    await second.waitForFunction(()=>document.querySelector('#saveState').textContent==='已保存');
    assert.doesNotMatch(await second.locator('.tiptap').innerText(),/未保存乙/);
    await second.keyboard.press('Control+y');
    assert.match(await second.locator('.tiptap').innerText(),/未保存乙/);
    await second.keyboard.press('Control+s');
    await second.waitForFunction(()=>document.querySelector('#saveState').textContent==='已保存');
    assert.match(await fs.readFile(b,'utf8'),/未保存乙/);
    assert.equal(await fs.readFile(a,'utf8'),contents);
    external(b,c);
    await waitFile(page,c);
    assert.equal(await page.locator('.document-tab').count(),2,'独立窗口中打开的文档不应重复打开');
    await page.keyboard.press('Control+w');
    await waitFile(page,a);
    await page.keyboard.press('Control+s');
    await page.waitForFunction(()=>document.querySelector('#saveState').textContent==='已保存');
    assert.match(await fs.readFile(a,'utf8'),/未保存甲/);
    assert.doesNotMatch(await fs.readFile(a,'utf8'),/未保存乙/);
    assert.deepEqual(errors,[]);
    await stop();
    const fresh = await launch(b,a);
    await waitFile(fresh,a);
    assert.equal(await fresh.locator('.document-tab').count(),2);
    assert.equal(await fresh.locator('body').getAttribute('data-theme'),'celadon');
    assert.equal(await width(fresh),newWidth);
    await fresh.locator('#outlineResize').dblclick();
    assert.equal(await width(fresh),oldWidth);
    assert.deepEqual(errors,[]);
    console.log('PASS multi-document: direct launch, selection, resizing, persistence, theme, focus, undo, detach, independent saves, deduplication and batch open');
  } finally {
    for(const p of processes)p.kill();
    await stop();
    await fs.rm(temp,{recursive:true,force:true,maxRetries:6,retryDelay:250});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
