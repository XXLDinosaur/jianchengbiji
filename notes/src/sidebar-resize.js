export function installSidebarResize(panel) {
  const handle = document.createElement('div');
  handle.id = 'sidebarResize';
  handle.tabIndex = 0;
  handle.title = '拖动调整侧栏宽度，双击恢复默认';
  handle.setAttribute('role','separator');
  handle.setAttribute('aria-label','调整左侧导航栏宽度');
  handle.setAttribute('aria-orientation','vertical');
  handle.setAttribute('aria-controls',panel.id);
  panel.after(handle);

  const key = 'notes.sidebar.width';
  const min = 200;
  const max = () => Math.max(min, panel.parentElement.clientWidth - 456);
  const clamp = width => Math.max(min, Math.min(Math.round(width), max()));
  let preferred = Number(localStorage.getItem(key)) || null;
  let drag;
  function layout() {
    const width = preferred ? clamp(preferred) + 'px' : '';
    // With no preference, the existing responsive CSS chooses the width.
    panel.style.flexBasis = width;
    panel.style.width = width;
    const actual = panel.offsetWidth;
    handle.setAttribute('aria-valuemin', min);
    handle.setAttribute('aria-valuemax', max());
    handle.setAttribute('aria-valuenow', actual);
    handle.setAttribute('aria-valuetext', actual + ' 像素');
  }
  function save() {
    if (preferred === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(preferred));
  }
  function reset() { preferred = null; layout(); save(); }
  handle.onpointerdown = event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    drag = {id:event.pointerId, x:event.clientX, width:panel.offsetWidth, old:preferred};
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing-sidebar');
  };
  handle.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    preferred = clamp(drag.width + event.clientX - drag.x);
    layout();
  };
  function finish(event) {
    if (event.pointerId !== drag?.id) return;
    if (event.type === 'pointerup') save();
    else { preferred = drag.old; layout(); }
    drag = null;
    document.body.classList.remove('resizing-sidebar');
  }
  handle.onpointerup = handle.onlostpointercapture = handle.onpointercancel = finish;
  handle.ondblclick = reset;
  handle.onkeydown = event => {
    const step = event.shiftKey ? 40 : 10;
    const widths = {ArrowLeft:panel.offsetWidth-step, ArrowRight:panel.offsetWidth+step, Home:min, End:max()};
    if (event.key === 'Enter') reset();
    else if (Object.hasOwn(widths,event.key)) {
      preferred = clamp(widths[event.key]);
      layout();
      save();
    } else return;
    event.preventDefault();
  };
  new ResizeObserver(layout).observe(panel.parentElement);
  layout();
}
