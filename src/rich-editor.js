import {installFileDrop,imageFile} from './file-drop.js';
import { Editor, getTextBetween, getTextSerializersFromSchema } from '@tiptap/core';
import { installDocuments } from './document-tabs.js';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import DOMPurify from 'dompurify';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { prepareMarkdown, escapeAttr, clamp } from './core.mjs';
import { Numbering, TextHighlight, Formula } from './editor-features.js';
import { HeadingListItem, WordStyles, WordText, normalizeWordHTML } from './word-format.js';
import { applyList, ListMedia } from './block-format.js';
import { installWorkbench } from './workbench.js';
import { installDocumentUI, NoJump } from './document-ui.js';
import { installShortcuts } from './shortcuts.js';

const $ = id => document.getElementById(id), api = window.desktop;
let editor, busy = false, toastTimer;
let prefs = {}; try { prefs = JSON.parse(localStorage.getItem('moye.rich.preferences') || localStorage.getItem('moye.preferences') || '{}'); } catch {}
let zoom = clamp(Number(prefs.zoom) || 100, 50, 250);
document.body.classList.toggle('dark', Boolean(prefs.dark));
function persist() { localStorage.setItem('moye.rich.preferences', JSON.stringify({ zoom, dark: document.body.classList.contains('dark') })); }
function toast(text) { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 4500); }
async function checked(promise) { const result = await promise; if (result?.error) throw new Error(result.error); return result; }
const welcome = '# 写作，就从这里开始\n\n直接点击这张纸，就可以像写普通文档一样输入、修改文字。\n\n## 把注意力留给内容\n\n选中文字，点击上方的 **加粗**、*斜体* 或标题样式。你看到的，就是正在编辑的内容。\n\n> 不需要记住任何 Markdown 语法。\n\n## 图片与表格，也很简单\n\n- 把图片直接拖进来，单击调整大小，双击放大查看。\n- 点击上方的“表格”，选择行列数，然后直接填写。\n- 按 Ctrl + 滚轮，把页面调到舒服的大小。\n\n按 **Ctrl + S**，把这份文档保存在你的电脑上。\n';
const markdown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-',
  // Markdown blank separators have no paragraph semantics. Explicit HTML keeps
  // intentionally empty editor paragraphs, including at the document edges.
  blankReplacement: (_content, node) => node.nodeName === 'P' ? '\n\n<p></p>\n\n' : node.isBlock ? '\n\n' : ''
});
markdown.use(gfm);
markdown.addRule('noJump',{filter:node=>node.hasAttribute?.('data-no-jump'),replacement:(_content,node)=>node.outerHTML});
markdown.addRule('formula',{filter:node=>node.nodeName==='SPAN' && node.hasAttribute('data-formula'),replacement:(_c,node)=>node.outerHTML});
markdown.addRule('wordFormatting',{filter:node=>node.hasAttribute?.('data-word-style') || (node.nodeName==='OL' && node.querySelector('h1,h2,h3,h4,h5,h6')) || (node.nodeName==='UL' && node.querySelector('h1,h2,h3,h4,h5,h6')),replacement:(_c,node)=>['SPAN','IMG'].includes(node.nodeName)?node.outerHTML:'\n\n'+node.outerHTML+'\n\n'});
markdown.addRule('highlight',{filter:'mark',replacement:(_c,node)=>node.outerHTML});
markdown.addRule('numbered',{filter:node=>node.nodeName==='OL' && node.getAttribute('data-numbering') && node.getAttribute('data-numbering')!=='decimal',replacement:(_c,node)=>'\n\n'+node.outerHTML+'\n\n'});

markdown.addRule('sizedImage', { filter: 'img', replacement: (_content, node) => `<img src="${escapeAttr(node.getAttribute('src'))}" alt="${escapeAttr(node.getAttribute('alt'))}"${node.getAttribute('data-word-style') ? ` data-word-style="${escapeAttr(node.getAttribute('data-word-style'))}"` : String()}${node.getAttribute('title') ? ` title="${escapeAttr(node.getAttribute('title'))}"` : ''}${node.getAttribute('width') ? ` width="${escapeAttr(node.getAttribute('width'))}"` : ''}>` });
markdown.addRule('editableTable', { filter: 'table', replacement: (_content, node) => `\n\n${node.outerHTML}\n\n` });
markdown.addRule('taskItem', { filter: node => node.nodeName === 'LI' && node.getAttribute('data-type') === 'taskItem', replacement: (content, node) => `\n- [${node.getAttribute('data-checked') === 'true' ? 'x' : ' '}] ${content.trim()}\n` });
function htmlFromMarkdown(text) {
  const clean = DOMPurify.sanitize(prepareMarkdown(text).html, { ALLOWED_URI_REGEXP: /^(?:(?:https?|file|mailto|tel):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i, ADD_ATTR: ['colwidth'], FORBID_TAGS: ['style', 'script', 'form', 'button', 'textarea', 'select', 'dialog', 'iframe', 'object', 'embed', 'svg', 'math', 'video', 'audio'], FORBID_ATTR: ['style', 'id', 'name', 'srcset'] });
  const dom = document.createElement('div'); dom.innerHTML = clean;
  for (const input of dom.querySelectorAll('input[type="checkbox"]')) {
    const item = input.closest('li'); if (item) { item.dataset.type = 'taskItem'; item.dataset.checked = String(input.checked); if (item.parentElement?.tagName === 'UL') item.parentElement.dataset.type = 'taskList'; } input.remove();
  }
  return dom.innerHTML;
}

const totals = new WeakMap();
const number = new Intl.NumberFormat('zh-CN');
const count = text => text.replace(/\s/g,'').length;
function refreshCount() {
  const {doc,selection}=editor.state;
  // ProseMirror documents are immutable. Moving the caret or dragging a selection
  // should not serialize the whole document, restart autosave or rebuild search.
  if (!totals.has(doc)) totals.set(doc,count(editor.getText()));
  const total=number.format(totals.get(doc));
  let label=total+' 字', description='全文 '+label;
  if (!selection.empty && !selection.node) {
    const textSerializers=getTextSerializersFromSchema(editor.schema);
    const selected=selection.ranges.reduce((sum,{$from,$to})=>
      sum+count(getTextBetween(doc,{from:$from.pos,to:$to.pos},{textSerializers})),0);
    const value=number.format(selected);
    label=value+'/'+label;
    description='选中 '+value+' 字，全文 '+total+' 字';
  }
  $('wordCount').textContent=label;
  $('wordCount').setAttribute('aria-label',description);
  $('wordCount').title=description;
}

const jobs=[];
async function locked(action) {
  if (busy) return new Promise(resolve=>jobs.push({action,resolve}));
  busy=true;
  const before=editor;
  before?.setEditable(false,false);
  document.querySelectorAll('.file-actions button').forEach(b=>b.disabled=true);
  try {
    await documents.waitForSaves();
    return await action();
  } catch(error) {
    toast(error.message);
  } finally {
    busy=false;
    if (editor && !editor.isDestroyed) {
      editor.setEditable(true,false);
      if (before && before!==editor && !document.querySelector('dialog[open]')) editor.view.focus();
    }
    document.querySelectorAll('.file-actions button').forEach(b=>b.disabled=false);
    const next=jobs.shift();
    if(next) next.resolve(locked(next.action));
  }
}
function selectedImage() { const node = editor?.state.selection.node; return node?.type.name === 'image' ? node : null; }
function refresh() {
  if (!editor) return;
  documents.update();
  document.dispatchEvent(new Event('document-updated'));
  refreshSelection();
}
function refreshSelection() {
  refreshCount();
  $('tableTools').hidden = !editor.isActive('table');
  
  $('blockType').value = String(editor.isActive('heading') ? editor.getAttributes('heading').level : 0);
  for (const button of document.querySelectorAll('[data-command]')) { const names = { bullet: 'bulletList', ordered: 'orderedList', task: 'taskList', quote: 'blockquote', code: 'codeBlock' }; button.classList.toggle('active', editor.isActive(names[button.dataset.command] || button.dataset.command)); }
  const node = selectedImage(); $('imageToolbar').hidden = !node;
  if (node && document.activeElement !== $('imageWidth')) $('imageWidth').value = node.attrs.width || Math.round(document.querySelector('.ProseMirror-selectednode img')?.getBoundingClientRect().width / (zoom / 100)) || 400;
}
const RichImage = Image.extend({
  addAttributes() { return { ...this.parent?.(), width: { default: null, parseHTML: element => Number(element.getAttribute('width')) || null, renderHTML: attrs => attrs.width ? { width: attrs.width } : {} } }; },
  addNodeView() { return ({ node, getPos, editor: instance }) => {
    let current = node, request = 0;
    const dom = document.createElement('span'); dom.className = 'rich-image inline-image'; dom.contentEditable = 'false';
    const img = document.createElement('img'); img.draggable = false;
    const handle = document.createElement('button'); handle.className = 'resize-handle'; handle.title = '拖动调整图片大小'; handle.setAttribute('aria-label', handle.title); dom.append(img, handle);
    async function paint() { img.alt = current.attrs.alt || ''; dom.style.cssText=current.attrs.wordStyle || '';img.style.width = current.attrs.width ? `${current.attrs.width}px` : ''; const seq = ++request; try { const sources = await checked(api.resolveImages([current.attrs.src],instance.options.documentId)); if (seq === request) { if (sources[0]) img.src = sources[0]; else img.removeAttribute('src'); } } catch (e) { toast(e.message); } }
    img.addEventListener('click', () => { if (!busy) instance.commands.setNodeSelection(getPos()); });
    img.addEventListener('dblclick', event => { event.preventDefault(); showImage(img); });
    handle.addEventListener('pointerdown', event => {
      if (busy) return; event.preventDefault(); event.stopPropagation(); instance.commands.setNodeSelection(getPos());
      const x = event.clientX, width = img.getBoundingClientRect().width / (zoom / 100); let next = width;
      handle.setPointerCapture(event.pointerId);
      const move = e => { next = clamp(Math.round(width + (e.clientX - x) / (zoom / 100)), 24, 8192); img.style.width = `${next}px`; $('imageWidth').value = next; };
      const cleanup = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', cancel); };
      const up = () => { cleanup(); instance.chain().setNodeSelection(getPos()).updateAttributes('image', { width: next }).run(); };
      const cancel = () => { cleanup(); paint(); };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', cancel);
    });
    paint();
    return { dom, update(next) { if (next.type !== current.type) return false; current = next; paint(); return true; }, selectNode() { dom.classList.add('ProseMirror-selectednode'); }, deselectNode() { dom.classList.remove('ProseMirror-selectednode'); }, stopEvent: event => event.target === handle, ignoreMutation: () => true, destroy() { request++; } };
  }; }
});
function createEditor(tab, restored) {
  return new Editor({ element:tab.host, documentId:tab.id, extensions: [ListMedia, NoJump, Numbering, TextHighlight, Formula, HeadingListItem, WordStyles, WordText, StarterKit.configure({ listItem:false, link: { openOnClick: false, autolink:false, linkOnPaste:false } }), RichImage.configure({ allowBase64: true, inline:true }), TableKit.configure({ table: { resizable: true } }), TaskList, TaskItem.configure({ nested: true, HTMLAttributes: { 'data-type': 'taskItem' } })], content: restored || htmlFromMarkdown(tab.text), editorProps: { attributes: { 'aria-label': '文档编辑区', spellcheck: 'false' }, handlePaste: (_view, event) => {
      const html=event.clipboardData?.getData('text/html') || '', plain=event.clipboardData?.getData('text/plain') || '';
      if (/mso-|<m:oMath|msEquation|<math\b/i.test(html)) {event.preventDefault();const from=editor.state.selection.from,to=editor.state.selection.to;locked(async()=>{const result=await checked(api.pasteWord({html,plain}));const normalized=normalizeWordHTML(result.html);editor.chain().insertContentAt({from,to},normalized).run();});return true;}
      if ([...(event.clipboardData?.items || [])].some(item => item.type.startsWith('image/'))) { event.preventDefault(); importImages('paste'); return true; } return false; } }, onUpdate: event => { if (event.editor===editor) refresh(); },
    onSelectionUpdate: event => {
      if (event.editor!==editor) return;
      refreshSelection(); document.dispatchEvent(new Event('editor-caret'));
    } });
}
const commands = { undo: 'undo', redo: 'redo', bold: 'toggleBold', italic: 'toggleItalic', strike: 'toggleStrike', bullet: 'toggleBulletList', ordered: 'toggleOrderedList', task: 'toggleTaskList', quote: 'toggleBlockquote', code: 'toggleCodeBlock' };
document.querySelectorAll('[data-command]').forEach(button=>{button.onmousedown=e=>e.preventDefault();button.onclick=()=>{if(busy)return;if(button.dataset.command==='ordered')applyList(editor,'orderedList','decimal',true);else if(button.dataset.command==='bullet')applyList(editor,'bulletList','decimal',true);else {const level=editor.isActive('heading')?editor.getAttributes('heading').level:null;editor.chain().focus()[commands[button.dataset.command]]().run();if(level && button.dataset.command==='bullet')editor.commands.setHeading({level});}refresh();};});
$('blockType').onchange = () => { if (busy) return; const level = Number($('blockType').value); if (level) editor.chain().focus().setHeading({ level }).run(); else editor.chain().focus().setParagraph().run(); refresh(); };
$('tableBtn').onclick = () => { if (!busy) $('tableDialog').showModal(); };
$('insertTable').onclick = () => { const rows = clamp(Number($('tableRows').value) || 3, 1, 50), cols = clamp(Number($('tableCols').value) || 3, 1, 20); $('tableDialog').close(); editor.chain().focus().insertTable({ rows, cols, withHeaderRow: $('tableHeader').checked }).run(); refresh(); };
document.querySelectorAll('[data-table]').forEach(button => { button.onmousedown = e => e.preventDefault(); button.onclick = () => { if (!busy) { editor.chain().focus()[button.dataset.table]().run(); refresh(); } }; });
$('linkBtn').onclick = () => { if (busy) return; $('linkUrl').value = editor.getAttributes('link').href || ''; $('linkDialog').showModal(); };
$('applyLink').onclick = () => { const href = $('linkUrl').value.trim(); if (href && !/^https?:\/\//i.test(href)) { toast('请输入以 https:// 或 http:// 开头的网址'); return; } $('linkDialog').close(); const chain = editor.chain().focus().extendMarkRange('link'); if (!href) chain.unsetLink().run(); else if (editor.state.selection.empty) chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run(); else chain.setLink({ href }).run(); };
async function importImages(kind, files = [], dropPosition = null) {
  if (busy) { toast('正在处理文件，请稍后再试'); return; }
  const position = dropPosition ?? editor.state.selection.from; const results = [], errors = [];
  await locked(async () => {
    if (kind === 'files') {
      const accepted = files.filter(imageFile);
      if (!accepted.length) throw new Error('请拖入 PNG、JPG、SVG 等图片文件');
      if (accepted.length > 20) throw new Error('一次最多拖入 20 张图片');
      for (const file of accepted) { try { if (file.size > 40 * 1024 * 1024) throw new Error('图片超过 40 MB'); results.push(await checked(api.droppedImage({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }))); } catch(e) { errors.push(`${file.name}：${e.message}`); } }
    } else { const result = await checked(kind === 'paste' ? api.pasteImage() : api.image()); if (result) results.push(result); }
    if (results.length) { editor.chain().focus().insertContentAt(Math.min(position, editor.state.doc.content.size), results.map(img => ({ type: 'paragraph', content:[{ type: 'image', attrs: { src: img.src, alt: img.name, width:img.width || null } }] })).concat({ type: 'paragraph' })).run(); toast(`已插入 ${results.length} 张图片 · Ctrl+S 保存`); }
    if (errors.length) toast(errors[0]);
  });
}
$('imageBtn').onclick = () => importImages('picker');
installFileDrop({
  isBusy:() => busy, toast,
  async openDocuments(files) {
    await startup;
    await documents.openDropped(files);
  },
  async insertImages(files,coords) {
    await startup;
    $('helpDialog')?.close();
    await importImages('files',files,editor.view.posAtCoords(coords)?.pos);
  }
});
function resizeSelected(width) { if (busy || !selectedImage()) return; editor.chain().focus().updateAttributes('image', { width: width == null ? null : clamp(Math.round(width), 24, 8192) }).run(); refresh(); }
$('imageWidth').onchange = () => { if (Number($('imageWidth').value) > 0) resizeSelected(Number($('imageWidth').value)); };
$('imageWidth').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('imageWidth').blur(); } };
$('imageSmaller').onclick = () => resizeSelected(Number($('imageWidth').value) * .9); $('imageLarger').onclick = () => resizeSelected(Number($('imageWidth').value) * 1.1); $('imageNatural').onclick = () => resizeSelected(null);
$('deleteImage').onclick = () => { if (!busy) editor.chain().focus().deleteSelection().run(); };
$('viewImage').onclick = () => { const img = document.querySelector('.ProseMirror-selectednode img'); if (img) showImage(img); };
function setZoom(value) { zoom = clamp(value, 50, 250); $('editor').style.zoom = zoom / 100; $('zoomValue').textContent = `${zoom}%`; persist(); }
$('zoomMinus').onclick = () => setZoom(zoom - 10); $('zoomPlus').onclick = () => setZoom(zoom + 10); $('zoomValue').onclick = () => setZoom(100);
$('documentScroll').addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoom + (e.deltaY < 0 ? 10 : -10)); } }, { passive: false });
document.addEventListener('moye-theme-change', persist);
let viewer = { scale: 1, x: 0, y: 0 }; const stage = $('imageStage'), largeImage = $('largeImage');
function paintViewer() { largeImage.style.transform = `translate(${viewer.x}px, ${viewer.y}px) scale(${viewer.scale})`; $('viewerPercent').textContent = `${Math.round(viewer.scale * 100)}%`; }
function centerImage(scale) { viewer = { scale, x: (stage.clientWidth - largeImage.naturalWidth * scale) / 2, y: (stage.clientHeight - largeImage.naturalHeight * scale) / 2 }; paintViewer(); }
function fitImage() { if (largeImage.naturalWidth) centerImage(Math.min((stage.clientWidth - 70) / largeImage.naturalWidth, (stage.clientHeight - 50) / largeImage.naturalHeight, 1)); }
function viewerZoom(factor, x = stage.clientWidth / 2, y = stage.clientHeight / 2) { const next = clamp(viewer.scale * factor, .01, 20), ratio = next / viewer.scale; viewer.x = x - (x - viewer.x) * ratio; viewer.y = y - (y - viewer.y) * ratio; viewer.scale = next; paintViewer(); }
function showImage(img) { if (!img.complete || !img.naturalWidth) { toast('图片尚未加载或路径无效'); return; } $('imageName').textContent = img.alt || '图片预览'; largeImage.onload = fitImage; largeImage.src = img.src; $('lightbox').showModal(); if (largeImage.complete) fitImage(); }
$('viewerClose').onclick = () => $('lightbox').close(); $('viewerFit').onclick = fitImage; $('viewerOriginal').onclick = $('viewerPercent').onclick = () => centerImage(1); $('viewerPlus').onclick = () => viewerZoom(1.2); $('viewerMinus').onclick = () => viewerZoom(1 / 1.2);
stage.addEventListener('wheel', e => { e.preventDefault(); const b = stage.getBoundingClientRect(); viewerZoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - b.left, e.clientY - b.top); }, { passive: false });
stage.addEventListener('pointerdown', e => { if (e.button !== 0) return; stage.setPointerCapture(e.pointerId); const start = { x: e.clientX, y: e.clientY, vx: viewer.x, vy: viewer.y }; const move = e => { viewer.x = start.vx + e.clientX - start.x; viewer.y = start.vy + e.clientY - start.y; paintViewer(); }; const done = () => { stage.removeEventListener('pointermove', move); stage.removeEventListener('pointerup', done); stage.removeEventListener('pointercancel', done); }; stage.addEventListener('pointermove', move); stage.addEventListener('pointerup', done); stage.addEventListener('pointercancel', done); });
installShortcuts({ blocked: () => busy || !editor, setBlock: level => { $('blockType').value = String(level); $('blockType').onchange(); } });
const documents=installDocuments({
  api,checked,locked,isBusy:()=>busy,toast,createEditor,
  setEditor:instance=>{editor=instance;},refresh,markdown,welcome
});
installWorkbench({getEditor:()=>editor,isBusy:()=>busy,toast,locked,rename:documents.rename});
installDocumentUI({getEditor:()=>editor,api,checked,locked,toast});
setZoom(zoom);
import('./custom-colors.js');
import('./outline.js');
const startup=locked(documents.start);
