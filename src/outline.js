import { headingLabel } from './number-label.js';
const $ = id => document.getElementById(id);
const panel = $('documentOutline'), list = $('outlineList'), scroll = $('documentScroll');
const splitter = document.createElement('div');
splitter.id = 'outlineResize';
splitter.tabIndex = 0;
splitter.title = '拖动调整导航宽度，双击恢复默认';
splitter.setAttribute('role', 'separator');
splitter.setAttribute('aria-label', '调整导航宽度');
splitter.setAttribute('aria-orientation', 'vertical');
splitter.setAttribute('aria-controls', panel.id);
panel.after(splitter);
const widthKey = 'moye.outline.width';
const minWidth = 190;
const maxWidth = () => Math.max(minWidth, Math.floor(panel.parentElement.clientWidth - 456));
let preferred = Number(localStorage.getItem(widthKey)) || null, drag;
function layout() {
  const width = preferred ?? (innerWidth <= 1150 ? minWidth : 225);
  const actual = Math.round(Math.max(minWidth, Math.min(width, maxWidth())));
  panel.style.flexBasis = actual + 'px';
  panel.style.width = actual + 'px';
  splitter.setAttribute('aria-valuemin', minWidth);
  splitter.setAttribute('aria-valuemax', maxWidth());
  splitter.setAttribute('aria-valuenow', actual);
  splitter.setAttribute('aria-valuetext', actual + ' 像素');
}
function saveWidth() {
  if (preferred === null) localStorage.removeItem(widthKey);
  else localStorage.setItem(widthKey, String(preferred));
}
function resetWidth() { preferred = null; saveWidth(); layout(); }
function setWidth(value) {
  preferred = Math.round(Math.max(minWidth, Math.min(value, maxWidth())));
  layout();
}
splitter.onpointerdown = e => {
  if (e.button !== 0 || drag) return;
  e.preventDefault();
  drag = {id:e.pointerId, start:e.clientX, width:panel.offsetWidth, previous:preferred};
  splitter.setPointerCapture(e.pointerId);
  document.body.classList.add('resizing-outline');
};
splitter.onpointermove = e => {
  if (drag?.id === e.pointerId) setWidth(drag.width + e.clientX - drag.start);
};
function finishResize(e) {
  if (drag?.id !== e.pointerId) return;
  if (e.type === 'pointerup') saveWidth();
  else { preferred = drag.previous; layout(); }
  drag = null;
  document.body.classList.remove('resizing-outline');
}
splitter.onpointerup = splitter.onpointercancel = splitter.onlostpointercapture = finishResize;
splitter.ondblclick = resetWidth;
splitter.onkeydown = e => {
  const step = e.shiftKey ? 40 : 10;
  const widths = { ArrowLeft: panel.offsetWidth - step, ArrowRight: panel.offsetWidth + step, Home: minWidth, End: maxWidth() };
  if (e.key === 'Enter') resetWidth();
  else if (Object.hasOwn(widths, e.key)) { setWidth(widths[e.key]); saveWidth(); }
  else return;
  e.preventDefault();
};
new ResizeObserver(layout).observe(panel.parentElement);
layout();
let headings = [], buttons = [], frame = 0, rebuild = false;
const collapsed = new WeakSet();
let rows = [], parents = [];
function applyCollapse(){
 for(let i=0;i<rows.length;i++){
  let parent=parents[i],hidden=false;
  while(parent>=0){if(collapsed.has(headings[parent]))hidden=true;parent=parents[parent];}
  rows[i].hidden=hidden;
  const arrow=rows[i].querySelector('.outline-toggle');
  if(arrow){const open=!collapsed.has(headings[i]);arrow.textContent=open?'▾':'▸';arrow.setAttribute('aria-expanded',String(open));arrow.title=open?'折叠下级标题':'展开下级标题';arrow.setAttribute('aria-label',arrow.title+'：'+headingLabel(headings[i]));}
 }
}
function toggle(show) {
  if(window.showSidebar)window.showSidebar(show?'navigation':'files');else panel.hidden = !show;
  $('outlineBtn').setAttribute('aria-expanded', String(show));
  $('outlineBtn').classList.toggle('active', show);
  localStorage.setItem('moye.outline.visible', String(show));
  schedule();
}
$('outlineBtn').onclick = () => toggle(panel.hidden);
$('closeOutline').onclick = () => { toggle(false); $('outlineBtn').focus(); };
function highlight() {
  if (panel.hidden || !headings.length) return;
  const top = scroll.getBoundingClientRect().top + 42;
  let index = 0;
  for (let i = 0; i < headings.length; i++) {
    if (headings[i].getBoundingClientRect().top <= top) index = i; else break;
  }
  while(rows[index]?.hidden && parents[index]>=0)index=parents[index];
  for (let i = 0; i < buttons.length; i++) {
    if (i === index) buttons[i].setAttribute('aria-current', 'location');
    else buttons[i].removeAttribute('aria-current');
  }
}
function update() {
  const next = [...$('editor').querySelectorAll('.tiptap h1,.tiptap h2,.tiptap h3,.tiptap h4,.tiptap h5,.tiptap h6')];
  const unchanged = next.length === headings.length && next.every((el, i) => el === headings[i] && headingLabel(el) === buttons[i]?.textContent);
  if (unchanged) return;
  headings = next; buttons = []; rows = []; parents = [];
  const fragment = document.createDocumentFragment();
  const base = Math.min(...headings.map(el => Number(el.tagName.slice(1))));
  const stack=[];
  for (const [index,heading] of headings.entries()) {
    const levelNow=Number(heading.tagName.slice(1));
    while(stack.length&&Number(headings[stack.at(-1)].tagName.slice(1))>=levelNow)stack.pop();
    parents[index]=stack.at(-1)??-1;stack.push(index);
    const row=document.createElement('div');row.className='outline-row';row.style.setProperty('--level',levelNow-base);
    const hasChildren=index+1<headings.length&&Number(headings[index+1].tagName.slice(1))>levelNow;
    if(hasChildren){const arrow=document.createElement('button');arrow.type='button';arrow.className='outline-toggle';arrow.onclick=()=>{if(collapsed.has(heading))collapsed.delete(heading);else collapsed.add(heading);applyCollapse();highlight();};row.append(arrow);}else{const spacer=document.createElement('span');spacer.className='outline-spacer';row.append(spacer);}
    const button = document.createElement('button'); button.type = 'button'; button.className = 'outline-item';
    const level = Number(heading.tagName.slice(1));
    button.style.setProperty('--level', level - base);
    button.textContent = headingLabel(heading);
    button.title = button.textContent; button.setAttribute('aria-label', `${level} 级标题：${button.textContent}`);
    button.onclick = () => {
      if (!heading.isConnected) return;
      // Screen coordinates include document zoom; only scroll the document pane.
      scroll.scrollTo({ top: scroll.scrollTop + heading.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 24, behavior: 'instant' });
      highlight();
    };
    buttons.push(button); row.append(button);rows.push(row);fragment.append(row);
  }
  list.replaceChildren(fragment);applyCollapse();
  $('outlineCount').textContent = String(headings.length);
  $('outlineEmpty').hidden = headings.length > 0 || !$('searchPanel').hidden;
}
function schedule(changed = false) {
  rebuild ||= changed;
  if (frame) return;
  frame = requestAnimationFrame(() => { frame = 0; if (rebuild) { rebuild = false; update(); } highlight(); });
}
new MutationObserver(() => schedule(true)).observe($('editor'), { childList:true, subtree:true, characterData:true,attributes:true,attributeFilter:['data-numbering','start'] });
new ResizeObserver(() => schedule()).observe(scroll);
scroll.addEventListener('scroll', () => schedule(), { passive:true });
scroll.addEventListener('load', () => schedule(), true);

toggle(localStorage.getItem('moye.outline.visible') !== 'false');
// Initial empty state also needs a count when no headings have been added yet.
$('outlineCount').textContent = '0';
schedule(true);

function followCaret(){
 const selection=window.getSelection(),node=selection?.anchorNode;if(!node||!$('editor').contains(node))return;
 update();let index=-1;for(let i=0;i<headings.length;i++){if(headings[i].contains(node)||headings[i]===node||Boolean(headings[i].compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING))index=i;}
 if(index<0)return;while(rows[index]?.hidden&&parents[index]>=0)index=parents[index];for(let i=0;i<buttons.length;i++){if(i===index)buttons[i].setAttribute('aria-current','location');else buttons[i].removeAttribute('aria-current');}
 if(!panel.hidden&&!list.hidden){const r=buttons[index].getBoundingClientRect(),b=list.getBoundingClientRect();if(r.top<b.top||r.bottom>b.bottom)buttons[index].scrollIntoView({block:'nearest'});}
}
let caretFrame=0;
function scheduleCaret() {
 if (caretFrame || panel.hidden || list.hidden) return;
 caretFrame=requestAnimationFrame(()=>{caretFrame=0;followCaret();});
}
document.addEventListener('editor-caret',scheduleCaret);
$('editor').addEventListener('click',scheduleCaret);
