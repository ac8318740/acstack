import { useId, useRef, useState } from 'react';
import type { ReviewAnnotation } from '../lib/alignment-packs.js';
import { ListFilter, Pencil, Trash2 } from 'lucide-react';
import { reconcileSelection, type Diagram } from './alignment-graph.js';
import { type Annotation, diagramId, labelOf, pack, targetLabel } from './pack.js';
import { CommentEditor } from './comment-editor.js';
import { Dropdown, type DropdownOption } from './dropdown.js';
import { MockContext } from './mocks-modal.js';
import { DESIGN_ROOT_GROUP } from '../lib/alignment-review-protocol.js';

export type ShowComment = (annotation: Annotation, element: HTMLElement, keyboard: boolean) => void;

export function Comments({ annotations, earlier = [], onSelect, onDelete, onEdit, onShowComment, editDrafts, onEditDraft }: { editDrafts?: Record<string, string>; onEditDraft?: (id: string, text: string | undefined) => void; annotations: Annotation[]; earlier?: Array<ReviewAnnotation & { label: string }>; onSelect: (id: string) => void; onDelete: (id: string) => void; onEdit: (id: string, comment: string) => void; onShowComment?: ShowComment }) {
  const [localDrafts, setLocalDrafts] = useState<Record<string, string>>({});
  const drafts = editDrafts ?? localDrafts;
  const setDraft = onEditDraft ?? ((id: string, text: string | undefined) => {
    const next = { ...localDrafts };
    if (text === undefined) delete next[id];
    else next[id] = text;
    setLocalDrafts(next);
  });
  const confirm = useRef<HTMLDialogElement>(null);
  const deleting = useRef<string | null>(null);
  const titleId = useId();
  return (
    <section className="section">
      {annotations.length === 0 && !earlier.length ? (
        <p className="muted">No comments yet.</p>
      ) : (
        <ul className="comments">
          {annotations.map(annotation => (
            <li key={annotation.id}>
              <div className="row between">
                <button type="button" className="link strong" onClick={() => onSelect(diagramId(annotation.target))}>
                  {targetLabel(annotation.target)}
                </button>
                <div className="row">
                  {drafts[annotation.id] === undefined && <button type="button" className="icon-btn" data-tooltip="Edit comment" aria-label="Edit comment" onClick={() => setDraft(annotation.id, annotation.comment)}><Pencil size={16} /></button>}
                  <button type="button" className="icon-btn danger" data-tooltip="Delete comment" aria-label="Delete comment" onClick={() => { deleting.current = annotation.id; confirm.current?.showModal(); }}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              {annotation.selectedText && <blockquote>{annotation.selectedText}</blockquote>}
              {annotation.mock && <MockContext nodeId={annotation.target.id} anchor={annotation.mock} />}
              {drafts[annotation.id] !== undefined ? <CommentEditor key={annotation.id} comment={annotation.comment} text={drafts[annotation.id]} onTextChange={text => setDraft(annotation.id, text)} onCancel={() => setDraft(annotation.id, undefined)} onSave={comment => { onEdit(annotation.id, comment); setDraft(annotation.id, undefined); }} /> : <>
                <p>{annotation.comment}</p>
              </>}
              {onShowComment && <button type="button" className="btn ghost" onClick={event => onShowComment(annotation, event.currentTarget, event.detail === 0)}>Show comment</button>}
            </li>
          ))}
          {/* Read-only: these belong to an earlier revision and wait for the agent to reconcile them. */}
          {earlier.map((annotation, index) => (
            <li key={`earlier:${index}`} className="earlier-comment">
              <div className="row between">
                <button type="button" className="link strong" onClick={() => onSelect(diagramId(annotation.target))}>{targetLabel(annotation.target)}</button>
              </div>
              <span className="type-pill" data-earlier>{`On an earlier version, ${annotation.label}`}</span>
              {annotation.selectedText && <blockquote>{annotation.selectedText}</blockquote>}
              <p>{annotation.comment}</p>
            </li>
          ))}
        </ul>
      )}
      <dialog ref={confirm} className="modal" aria-labelledby={titleId}>
        <h2 id={titleId}>Delete this comment?</h2>
        <p className="muted">This comment will be removed from this review.</p>
        <div className="row end">
          <button type="button" className="btn ghost" autoFocus onClick={() => confirm.current?.close()}>Cancel</button>
          <button type="button" className="btn danger" onClick={() => { if (deleting.current) onDelete(deleting.current); confirm.current?.close(); }}>Delete comment</button>
        </div>
      </dialog>
    </section>
  );
}

export type CommentScope = string;

// A collapsed container stands for everything it hides, as its card's counts do.
export const folded = (selected: string | null, diagram: Diagram) => diagram.nodes.some(node => node.id === selected && node.kind === 'folded-group');
const shownAt = (selected: string, diagram: Diagram) => (id: string) => reconcileSelection(id, diagram, pack.graph) === selected;
export function commentScopeForSelection(selected: string | null, diagram: Diagram, contextTitle?: string): CommentScope {
  if (!selected) return contextTitle && pack.designDocument ? `group:${DESIGN_ROOT_GROUP}` : 'all';
  if (folded(selected, diagram)) return `selection:${selected}`;
  if (selected.startsWith('edge:')) {
    const edge = diagram.edges.find(edge => edge.id === selected || edge.childEdgeIds.includes(selected.slice(5)));
    return edge && edge.childEdgeIds.length > 1 ? `selection:${selected}` : selected;
  }
  const context = commentContext(selected, { nodes: [], edges: [], nodeToVisible: {} });
  return context ? diagramId(context.target) : 'all';
}

const canonicalTarget = (target: Annotation['target']): Annotation['target'] => {
  const owner = target.type === 'group' ? pack.graph.groups.find(group => group.id === target.id)?.ownerNodeId : undefined;
  return owner ? { type: 'node', id: owner } : target;
};
export const scopeLabel = (target: Annotation['target']) => {
  if (target.type === 'group' && target.id === DESIGN_ROOT_GROUP) return 'Document overview';
  if (target.type === 'node') return labelOf(target.id);
  if (target.type === 'group') return pack.graph.groups.find(group => group.id === target.id)?.label ?? targetLabel(target);
  const edge = pack.graph.edges.find(edge => edge.id === target.id);
  return edge ? `${edge.label}: ${labelOf(edge.fromNodeId)} → ${labelOf(edge.toNodeId)}` : targetLabel(target);
};

export const commentScopeOptions = (annotations: Annotation[]): DropdownOption[] => reviewScopeOptions(annotations.map(annotation => annotation.target));

export function reviewScopeOptions(targets: Annotation['target'][]): DropdownOption[] {
  const counts = new Map<string, { target: Annotation['target']; count: number }>();
  for (const original of targets) {
    const target = canonicalTarget(original);
    const id = diagramId(target);
    const previous = counts.get(id);
    counts.set(id, { target, count: (previous?.count ?? 0) + 1 });
  }
  return [{ value: 'all', label: `All targets (${targets.length})` }, ...[...counts.entries()]
    .sort(([a, first], [b, second]) => a === `group:${DESIGN_ROOT_GROUP}` ? -1 : b === `group:${DESIGN_ROOT_GROUP}` ? 1 : scopeLabel(first.target).localeCompare(scopeLabel(second.target)) || a.localeCompare(b))
    .map(([value, { target, count }]) => ({ value, label: `${scopeLabel(target)} (${count})` }))];
}

export function commentContext(selected: string | null, diagram: Diagram) {
  let target: Annotation['target'];
  if (!selected || selected === `group:${DESIGN_ROOT_GROUP}`) {
    if (!pack.designDocument) return null;
    target = { type: 'group', id: DESIGN_ROOT_GROUP };
  } else {
    const separator = selected.indexOf(':');
    const kind = selected.slice(0, separator);
    const id = selected.slice(separator + 1);
    const owner = kind === 'group' ? pack.graph.groups.find(group => group.id === id)?.ownerNodeId : undefined;
    target = { type: kind === 'item' || owner ? 'node' : kind === 'edge' || kind === 'step' || kind === 'task' ? kind : 'group', id: owner ?? id };
  }
  const edgeIds = target.type === 'edge' ? diagram.edges.find(edge => edge.id === selected || edge.childEdgeIds.includes(target.id))?.childEdgeIds ?? [target.id] : [];
  const matches = (candidate: Annotation['target']) => {
    if (target.type === 'edge') return candidate.type === 'edge' && edgeIds.includes(candidate.id);
    if (candidate.type === target.type && candidate.id === target.id) return true;
    return target.type === 'node' && candidate.type === 'group' && pack.graph.groups.some(group => group.id === candidate.id && group.ownerNodeId === target.id);
  };
  const label = target.id === DESIGN_ROOT_GROUP && target.type === 'group' ? pack.designDocument?.name ?? 'Document' : targetLabel(target);
  return { target, matches, label };
}

/** The composer target and filter for a Review scope. `selection:` keeps what a canvas card stands for: a folded group's hidden children, or every arrow a merged edge draws. */
export function scopeContext(scope: CommentScope, diagram: Diagram) {
  if (scope === 'all') return commentContext(null, diagram);
  // Menu choices address exactly one commented target.
  if (!scope.startsWith('selection:')) return commentContext(scope, { ...diagram, edges: [] });
  const selected = scope.slice('selection:'.length);
  const context = commentContext(selected, diagram);
  return context && folded(selected, diagram) ? { ...context, matches: (target: Annotation['target']) => shownAt(selected, diagram)(diagramId(target)) } : context;
}

export function ReviewScope({ label, value, currentLabel, count, options, onChange }: { label: string; value: string; currentLabel: string; count: number; options: DropdownOption[]; onChange: (value: string) => void }) {
  const choices = options.some(option => option.value === value) ? options : [options[0], { value, label: `${currentLabel} (${count})` }, ...options.slice(1)];
  return <div className="review-scope" data-tooltip={`${label}: ${currentLabel} (${count})`}><Dropdown label={label} value={value} currentLabel={<><ListFilter size={14} aria-hidden="true" /><span className="scope-label">{currentLabel}</span><span className="scope-count">{count}</span></>} options={choices} onChange={onChange} /></div>;
}

