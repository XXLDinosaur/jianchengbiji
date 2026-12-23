const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

(async () => {
  const root = path.resolve(__dirname, '..');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'jiancheng-highlight-'));
  const file = path.join(temp, '论文修改.md');
  const exe = process.env.EDITOR_TEST_EXECUTABLE;
  const env = { ...process.env, MOYE_TEST_PROFILE: path.join(temp, 'profile') };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    await fs.writeFile(file, '原文保持不变\n\n研究结论\n\n待修改\n');
    app = await _electron.launch({ executablePath: exe || require('electron'), args: exe ? [file] : [root, file], env });
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setPosition(-16000, -16000);
      win.showInactive();
    });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const doc = page.locator('.tiptap');
    const paragraphs = doc.locator('p');
    await doc.getByText('研究结论').waitFor({ state: 'attached' });
    if (await page.locator('#guideClose').isVisible()) await page.locator('#guideClose').click();
    const menu = page.locator('#highlightMenuBtn');
    const toggle = page.getByRole('switch', { name: '输入时自动高亮' });
    const marks = () => doc.locator('mark').evaluateAll(nodes => nodes.map(n => [n.textContent, n.dataset.color]));
    const keyboard = page.keyboard;
    async function switchMode(expected) {
      await menu.click();
      assert.equal(await toggle.count(), 1, '“突出”菜单中应有输入时自动高亮开关');
      assert.equal(await toggle.getAttribute('aria-checked'), String(!expected));
      await toggle.click();
      assert.equal(await menu.getAttribute('aria-expanded'), 'false');
      assert.equal(await doc.evaluate(el => el === document.activeElement), true);
    }
    const cdp = await page.context().newCDPSession(page);
    async function compose(pinyin, result) {
      await cdp.send('Input.imeSetComposition', { text: pinyin, selectionStart: pinyin.length, selectionEnd: pinyin.length });
      await cdp.send('Input.insertText', { text: result });
      await page.waitForFunction(text => document.querySelector('.tiptap').textContent.includes(text), result);
    }

    await paragraphs.first().click();
    await keyboard.press('End');
    await keyboard.press('Shift+Home');
    await switchMode(true);
    assert.deepEqual(await marks(), [], '开启时应保留所选原文');
    assert.equal(await page.locator('#saveState').textContent(), '已保存');
    await keyboard.press('ArrowRight');
    await cdp.send('Input.imeSetComposition', { text: 'han', selectionStart: 3, selectionEnd: 3 });
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    assert.deepEqual(await marks(), [], '取消输入法候选词不应留下高亮');
    assert.equal(await paragraphs.first().textContent(), '原文保持不变');
    await keyboard.insertText('补充');
    await keyboard.press('Enter');
    await keyboard.type('ABC');
    // Check the insertion point after moving off the newly created line.
    await keyboard.press('ArrowDown');
    await keyboard.press('Home');
    await keyboard.press('ArrowRight');
    await page.waitForFunction(() => {
      const cursor = window.getSelection();
      return cursor.anchorNode?.textContent === '研究结论' && cursor.anchorOffset === 1;
    });
    await compose('zhushi', '注释');
    const yellow = '#fff176';
    assert.deepEqual(await marks(), [['补充', yellow], ['ABC', yellow], ['注释', yellow]]);
    assert.equal(await paragraphs.nth(2).textContent(), '研注释究结论');
    await keyboard.press('Control+End');
    await keyboard.press('Shift+Home');
    await compose('daiqueren', '待确认');
    assert.deepEqual((await marks()).at(-1), ['待确认', yellow], '输入法替换整段文字时应高亮已确认的候选词');
    await keyboard.press('Control+z');
    assert.equal(await paragraphs.last().textContent(), '待修改');

    await menu.click();
    await page.getByRole('button', { name: '蓝色', exact: true }).click();
    await keyboard.press('Control+End');
    await keyboard.press('Shift+Home');
    await keyboard.insertText('已修改');
    const blue = '#90caf9';
    assert.deepEqual((await marks()).at(-1), ['已修改', blue]);
    await keyboard.press('Control+z');
    assert.equal(await paragraphs.last().textContent(), '待修改', '一次撤销应还原原文和格式');
    await keyboard.press('Control+y');
    assert.deepEqual((await marks()).at(-1), ['已修改', blue]);
    await switchMode(false);
    await keyboard.insertText('普通文字');
    assert.equal(await paragraphs.last().textContent(), '已修改普通文字');
    assert.deepEqual((await marks()).at(-1), ['已修改', blue], '关闭后在高亮末尾输入应恢复普通文字');

    await keyboard.press('Shift+Home');
    await page.locator('#highlightBtn').click();
    assert.deepEqual((await marks()).at(-1), ['已修改普通文字', yellow]);
    await menu.click();
    await page.locator('#clearHighlight').click();
    assert.equal(await paragraphs.last().locator('mark').count(), 0);
    await keyboard.press('Control+s');
    await page.waitForFunction(() => document.querySelector('#saveState').textContent === '已保存');
    const saved = await fs.readFile(file, 'utf8');
    assert.match(saved, /<mark [^>]*data-color="#fff176"[^>]*>补充<\/mark>/);
    assert.match(saved, /研<mark [^>]*>注释<\/mark>究结论/);

    await switchMode(true);
    await keyboard.press('Control+n');
    await page.waitForFunction(() => document.querySelector('.tiptap').textContent === '');
    await doc.click();
    await keyboard.insertText('新文档');
    assert.deepEqual(await marks(), [['新文档', yellow]]);
    await keyboard.press('Enter');
    await keyboard.insertText('第二段');
    await keyboard.press('Control+a');
    await keyboard.insertText('全部替换');
    assert.deepEqual(await marks(), [['全部替换', yellow]]);
    await keyboard.press('Enter');
    await keyboard.insertText('第二段');
    await keyboard.press('Control+a');
    await keyboard.type('ABC');
    assert.deepEqual(await marks(), [['ABC', yellow]], '跨段落选区输入时首字母也应高亮');
    await keyboard.press('Enter');
    await keyboard.press('Control+a');
    await doc.evaluate(el => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', '第一条批注\n第二条批注');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    assert.deepEqual(await marks(), [['第一条批注', yellow], ['第二条批注', yellow]]);
    await page.locator('#colorsBtn').click();
    await page.locator('[data-scheme="dark"]').first().click();
    await page.locator('#schemesDialog button.primary').click();
    const contrast = await doc.locator('mark').first().evaluate(el => {
      function luminance(rgb) {
        const [r, g, b] = rgb.match(/\d+/g).map(channel => {
          const value = Number(channel) / 255;
          return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
        });
        return .2126 * r + .7152 * g + .0722 * b;
      }
      const style = getComputedStyle(el);
      return (luminance(style.backgroundColor) + .05) / (luminance(style.color) + .05);
    });
    assert.ok(contrast >= 4.5, '深色主题下高亮文字应清晰可读');
    await paragraphs.last().click();
    await keyboard.press('End');
    await page.locator('#highlightBtn').click();
    await keyboard.insertText('回到正文');
    assert.equal(await paragraphs.last().locator('mark').textContent(), '第二条批注', '单击已亮起的突出按钮可停止自动高亮');
    await switchMode(true);
    if (await page.locator('#documentTabs').count()) {
      await page.getByRole('tab', { name: '论文修改.md', exact: true }).click();
      await doc.getByText('已修改普通文字').waitFor();
      await paragraphs.last().click();
      await keyboard.press('End');
      await keyboard.insertText('续写');
      assert.deepEqual((await marks()).at(-1), ['续写', yellow]);
    }
    assert.deepEqual(errors, []);
    console.log('PASS: 输入高亮开关、跨段落、移动光标、中文输入、换色、替换、撤销重做、普通突出、保存和切换文档');
  } finally {
    if (app) {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      await app.close().catch(() => {});
    }
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
