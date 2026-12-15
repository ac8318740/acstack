import { useEffect, useId, useRef, useState } from 'react';

// The one comment textarea: posts a new comment, or edits `comment` when one is given.
export function CommentEditor({
  comment,
  onSave,
  onCancel,
  focusKey,
  draftKey = 'default',
  label = comment === undefined ? 'Your comment' : 'Edit comment',
  text: controlledText,
  onTextChange,
}: {
  comment?: string;
  text?: string;
  onTextChange?: (text: string) => void;
  label?: string;
  draftKey?: string;
  onSave: (comment: string) => void;
  onCancel?: () => void;
  focusKey?: number;
}) {
  const editing = comment !== undefined;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const text = controlledText ?? drafts[draftKey] ?? comment ?? '';
  const setText = onTextChange ?? ((text: string) => setDrafts(previous => ({ ...previous, [draftKey]: text })));
  const fieldId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusKey) field.current?.focus();
  }, [focusKey]);
  const save = () => {
    if (!text.trim()) return;
    onSave(text.trim());
    if (!editing) setText('');
  };
  return (
    <div className={editing ? 'comment-form comment-editor' : 'comment-form'}>
      <label className="comment-label" htmlFor={fieldId}>{label}</label>
      <textarea
        id={fieldId}
        ref={field}
        autoFocus={editing}
        value={text}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); save(); }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel?.(); }
        }}
        placeholder={editing ? undefined : 'Describe your feedback'}
        rows={3}
      />
      <div className="row end">
        {!editing && <span className="hint"><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Enter</kbd> to post</span>}
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>}
        <button type="button" className="btn primary" onClick={save} disabled={!text.trim()}>{editing ? 'Save' : 'Post comment'}</button>
      </div>
    </div>
  );
}
