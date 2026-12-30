import { channelLabel } from '../review-protocol.js';
import type { AlignmentNode } from '../packs.js';

// A card's type by name: a design element's role, or on the Map a record's type.
export const TYPES: Record<string, string> = { actor: 'Actor', person: 'Person', component: 'Component', application: 'Application', service: 'Service', store: 'Store', 'external-system': 'External system',
  outcome: 'Outcome', question: 'Question', task: 'Task', page: 'Design page', overview: 'Overview section', flow: 'Flow', step: 'Step', mock: 'UI mock', architecture: 'Component', code: 'Code file' };
type Progress = NonNullable<AlignmentNode['progress']>;
const STATUS: Record<Progress[number]['status'], string> = { todo: 'To do', 'in-progress': 'In progress', done: 'Done', blocked: 'Blocked' };

// One badge for all of an element's work: done only when every item is, and active work outranks a blocked item.
function overall(progress: Progress): Progress[number]['status'] {
  const has = (status: Progress[number]['status']) => progress.some(item => item.status === status);
  if (progress.every(item => item.status === 'done')) return 'done';
  if (has('in-progress') || has('done')) return 'in-progress';
  return has('blocked') ? 'blocked' : 'todo';
}

/** `state` names the element's own status in place of the count of work items done. */
export function ElementMetadata({ kind, channels, interfaces, progress, change, state }: { kind?: string; channels?: string[]; interfaces?: string[]; progress?: Progress; change?: string; state?: string }) {
  const labels = interfaces ?? channels?.map(channelLabel);
  const status = progress?.length ? overall(progress) : undefined;
  const done = progress?.filter(item => item.status === 'done').length ?? 0;
  return <span className="metadata-pills">
    <span className="type-pill" data-kind={kind}>{kind ? TYPES[kind] ?? kind : 'Item'}</span>
    {labels?.length ? <span className="channel-pills" role="group" aria-label="Interfaces">{labels.map(label => <span key={label} className="channel-pill">{label}</span>)}</span> : null}
    {change && <span className="change-pill" data-change={change}>{change[0].toUpperCase() + change.slice(1)}</span>}
    {status && (state ? <span className="progress-pill" data-status={status}>{state}</span>
      : <span className="progress-pill" data-status={status} aria-label={`Work: ${STATUS[status]}, ${done} of ${progress!.length} done`}>{STATUS[status]} {done}/{progress!.length}</span>)}
  </span>;
}

export function ProgressList({ progress }: { progress?: Progress }) {
  if (!progress?.length) return null;
  return <div className="progress-list">
    <h3>Work</h3>
    <ul>{progress.map(item => <li key={item.id}><span className="progress-pill" data-status={item.status}>{STATUS[item.status]}</span> {item.title} <span className="progress-id">{item.id}</span></li>)}</ul>
  </div>;
}
