import { EditorState, Selection } from '@tiptap/pm/state';
import { history, closeHistory, undoNoScroll, redoNoScroll, undoDepth } from '@tiptap/pm/history';
import { Step } from '@tiptap/pm/transform';

// History is not part of EditorState.toJSON(). Walk a private immutable state
// with just the history plugin so IME, highlights and autosave never see replay.
export function captureHistory(source) {
  let state=source.reconfigure({plugins:[history()]});
  const position=undoDepth(state);
  while (undoNoScroll(state,tr=>{state=state.apply(tr);})) {}
  const base=state.doc;
  const events=[];
  while (redoNoScroll(state,tr=>{
    events.push({before:state.selection.toJSON(),steps:tr.steps.map(step=>step.toJSON())});
    state=state.apply(tr);
  })) {}
  return events.length ? {base:base.toJSON(),events,position} : null;
}

export function restoreHistory(editor,view) {
  const {schema,doc,plugins}=editor.state;
  const log=view.history;
  let state=editor.state;
  if (log) {
    state=EditorState.create({schema,doc:schema.nodeFromJSON(log.base),plugins:[history()]});
    for (const event of log.events) {
      state=state.apply(state.tr.setSelection(Selection.fromJSON(state.doc,event.before)));
      const tr=closeHistory(state.tr);
      for (const step of event.steps) tr.step(Step.fromJSON(schema,step));
      state=state.apply(tr);
    }
    for (let i=log.events.length;i>log.position;i--) {
      undoNoScroll(state,tr=>{state=state.apply(tr);});
    }
    if (!doc.eq(state.doc)) throw Error('无法还原编辑历史');
    state=state.reconfigure({plugins});
  }
  const tr=closeHistory(state.tr).setSelection(Selection.fromJSON(state.doc,view.selection));
  if (view.storedMarks) tr.setStoredMarks(view.storedMarks.map(mark=>schema.markFromJSON(mark)));
  editor.view.updateState(state.apply(tr));
}
