import Highlight from '@tiptap/extension-highlight';
import { Slice } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { Transform } from '@tiptap/pm/transform';

const colors = {
  黄色: '#fff176', 橙色: '#ffb74d', 红色: '#ef9a9a',
  粉色: '#f48fb1', 紫色: '#ce93d8', 蓝色: '#90caf9',
  青色: '#80deea', 绿色: '#a5d6a7', 灰色: '#cfd8dc'
};
const paletteColors = new Set(Object.values(colors));

// Each window shares its toolbar across the editors created when opening files.
let enabled = false;
let color = colors.黄色;

export const TextHighlight = Highlight.extend({
  renderHTML({ HTMLAttributes }) {
    const background = HTMLAttributes['data-color'];
    if (paletteColors.has(background)) {
      HTMLAttributes.style = 'background-color: ' + background + '; color: #182337';
    }
    return this.parent({ HTMLAttributes });
  },

  addProseMirrorPlugins() {
    const type = this.type;
    let typed = '';
    let composition;

    function rememberInput(text) {
      typed = text;
      queueMicrotask(() => { typed = ''; });
    }

    function highlightInput(state, text) {
      const cursor = state.selection.$cursor;
      if (!cursor || cursor.parentOffset < text.length) return;
      const start = cursor.pos - text.length;
      if (state.doc.textBetween(start, cursor.pos) !== text) return;
      const tr = state.tr.addMark(start, cursor.pos, type.create({ color }));
      if (tr.docChanged) return tr;
    }

    return [new Plugin({
      appendTransaction(transactions, _previous, state) {
        if (!enabled) return;
        const edit = transactions.find(tr => tr.docChanged);
        if (!edit) return;
        composition = edit.getMeta('composition');
        if (!typed || composition != null) return;
        const text = typed;
        typed = '';
        return highlightInput(state, text);
      },
      props: {
        handleTextInput(view, _from, _to, text) {
          // ProseMirror handles keypresses across multiple blocks without a DOM input event.
          if (enabled && !view.composing && !typed) rememberInput(text);
          return false;
        },
        transformPasted(slice, view, plain) {
          if (!enabled || !plain || view.state.selection.$from.parent.type.spec.code) return slice;
          const doc = view.state.schema.topNodeType.create(null, slice.content);
          const tr = new Transform(doc).addMark(0, doc.content.size, type.create({ color }));
          return new Slice(tr.doc.content, slice.openStart, slice.openEnd);
        },
        handleDOMEvents: {
          input(view, event) {
            // The DOM diff may omit a common prefix or suffix of the replacement.
            if (enabled && !event.isComposing && ['insertText', 'insertReplacementText'].includes(event.inputType)) {
              rememberInput(event.data);
            }
            return false;
          },
          compositionend(view, event) {
            // Wait for the IME to commit. Editing its provisional text interrupts candidate selection.
            if (enabled && event.data) {
              queueMicrotask(() => {
                if (view.isDestroyed) return;
                const tr = highlightInput(view.state, event.data);
                if (tr) view.dispatch(tr.setMeta('composition', composition));
              });
            }
            return false;
          }
        }
      }
    })];
  }
}).configure({ multicolor: true });

export function installHighlightControls({ act, closeMenus }) {
  const button = document.getElementById('highlightBtn');
  const menuButton = document.getElementById('highlightMenuBtn');
  const toggle = document.getElementById('typingHighlight');
  const palette = document.getElementById('highlightPalette');
  const clear = document.getElementById('clearHighlight');
  menuButton.title = '选择突出颜色或设置输入时自动高亮';
  menuButton.setAttribute('aria-controls', 'highlightMenu');
  menuButton.addEventListener('click', event => {
    if (!event.detail && menuButton.getAttribute('aria-expanded') === 'true') toggle.focus();
  });
  toggle.parentElement.addEventListener('keydown', event => {
    if (event.key === 'Escape') menuButton.focus();
  });

  function render() {
    toggle.setAttribute('aria-checked', String(enabled));
    button.classList.toggle('typing-highlight', enabled);
    button.style.setProperty('--highlight-color', color);
    button.title = enabled ? '输入时自动高亮已开启，未选中文字时单击可关闭' : '突出显示选中文字';
    for (const swatch of palette.children) {
      swatch.setAttribute('aria-pressed', String(swatch.dataset.color === color));
    }
  }

  function setMode(editor, active) {
    enabled = active;
    const tr = closeHistory(editor.state.tr);
    if (!enabled) tr.removeStoredMark(editor.schema.marks.highlight);
    editor.view.dispatch(tr);
    render();
  }

  function bind(control, action) {
    control.onmousedown = event => event.preventDefault();
    control.onclick = () => act(editor => {
      action(editor);
      closeMenus();
      editor.view.focus();
    });
  }

  function applyColor(editor, nextColor) {
    color = nextColor;
    if (!enabled || !editor.state.selection.empty) editor.commands.setHighlight({ color });
    render();
  }

  for (const [name, value] of Object.entries(colors)) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.setAttribute('aria-label', name);
    swatch.style.background = value;
    swatch.dataset.color = value;
    bind(swatch, editor => applyColor(editor, value));
    palette.append(swatch);
  }
  bind(button, editor => {
    if (enabled && editor.state.selection.empty) setMode(editor, false);
    else applyColor(editor, enabled ? color : colors.黄色);
  });
  bind(toggle, editor => setMode(editor, !enabled));
  bind(clear, editor => {
    if (enabled && editor.state.selection.empty) setMode(editor, false);
    else editor.commands.unsetHighlight();
  });
  render();
}
