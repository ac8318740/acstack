import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { AlignmentNode, DesignTable, FlowStep, MapQuestion, PlanItem } from '../lib/alignment-packs.js';
import { DESIGN_ROOT_GROUP } from '../lib/alignment-review-protocol.js';
import type { Diagram } from './alignment-graph.js';
import { type Annotation, pack } from './pack.js';
import { atAGlance, elementBacklinks, findStep, flowSteps, formatRoute, hoursLeft, linkLabel, planBacklinks, readyItems, resolveLink, stepBacklinks, stillToDecide, type Route } from './doc-model.js';
import { SidebarMarkdown } from './sidebar-markdown.js';
import { ElementMetadata, ProgressList } from './element-metadata.js';
import { DesignApproval, ElementLock, useDesignReview } from './design-approval.js';
import { DesignQuestions, type AnswerDraft } from './design-questions.js';
import { MocksTab, mocksFor, type MockLink } from './mocks-modal.js';
import { Dropdown } from './dropdown.js';
import { CommentEditor } from './comment-editor.js';
import { Comments, ReviewScope, commentScopeOptions, scopeContext, scopeLabel, type ShowComment } from './comments.js';

/** Every element, step, task, goal, and question is a link; hovering one lights its cards on the canvas. */
export function DocLink({ id, children, className }: { id: string; children?: ReactNode; className?: string }) {
  const route = resolveLink(id, pack);
  if (!route) return <span className={className}>{children ?? linkLabel(id, pack)}</span>;
  return <a href={formatRoute(route)} className={['doc-link', className].filter(Boolean).join(' ')} data-doc-link={id}>{children ?? linkLabel(id, pack)}</a>;
}

const LinkList = ({ label, ids }: { label: string; ids: string[] }) => ids.length ? <p className="backlinks"><span className="backlinks-label">{label}:</span> {ids.map((id, index) => <span key={id}>{index > 0 && ', '}<DocLink id={id} /></span>)}</p> : null;

const answeredBy = (review: ReturnType<typeof useDesignReview>) => (question: MapQuestion) => review ? review.answered.includes(question.id) : question.answer !== undefined;

const GOAL_STATUS = { todo: 'To do', 'in-progress': 'In progress', done: 'Done' } as const;
const PLAN_STATUS: Record<PlanItem['status'], string> = { todo: 'To do', 'in-progress': 'In progress', done: 'Done', blocked: 'Blocked', unclear: 'Still to decide' };
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function Overview() {
  const doc = pack.designDocument;
  const review = useDesignReview();
  if (!doc) return <p className="muted">This map has no design document. The author adds a root node to describe the design.</p>;
  const goals = doc.goals ?? [];
  const glance = atAGlance(doc, pack, id => answeredBy(review)(doc.questions!.find(question => question.id === id)!));
  const ids = new Set(goals.map(goal => goal.id));
  const tree = (parent?: string): ReactNode => {
    const children = goals.filter(goal => (goal.parent && ids.has(goal.parent) ? goal.parent : undefined) === parent);
    return children.length ? <ul className="goal-tree">{children.map(goal => <li key={goal.id} data-doc-id={goal.id}>
      <div className="goal-head"><DocLink id={goal.id} className="strong" /><span className="progress-pill" data-status={goal.status}>{GOAL_STATUS[goal.status]}</span></div>
      <p data-annotate-type="task" data-annotate-id={goal.id}>{goal.summary}</p>
      {goal.hypothesis && <div className="markdown doc-prose muted" data-annotate-type="task" data-annotate-id={goal.id}><strong>Hypothesis:</strong><SidebarMarkdown hideImages>{goal.hypothesis}</SidebarMarkdown></div>}
      {goal.doneWhen && <div className="markdown doc-prose muted" data-annotate-type="task" data-annotate-id={goal.id}><strong>Done when:</strong><SidebarMarkdown hideImages>{goal.doneWhen}</SidebarMarkdown></div>}
      {tree(goal.id)}
    </li>)}</ul> : null;
  };
  return <article className="doc-view">
    <header className="doc-section" data-annotate-type="group" data-annotate-id={DESIGN_ROOT_GROUP}>
      <h2 className="doc-title">{doc.name}</h2>
      <p className="lead">{doc.summary}</p>
    </header>
    <p className="glance" aria-label="At a glance">{[plural(glance.parts, 'part'), glance.tasks ? `${glance.tasksDone} of ${plural(glance.tasks, 'task')} done` : 'no tasks yet', glance.hoursLeft, plural(glance.openDecisions, 'open decision')].join(' · ')}</p>
    {doc.detail && <div className="markdown doc-prose" data-annotate-type="group" data-annotate-id={DESIGN_ROOT_GROUP}><SidebarMarkdown hideImages>{doc.detail}</SidebarMarkdown></div>}
    <section className="doc-section" aria-labelledby="goals-title">
      <h2 id="goals-title">Goals</h2>
      {goals.length ? tree() : <p className="muted">No goals yet. The author adds goal nodes to the map to list them here.</p>}
    </section>
  </article>;
}

function TableView({ table }: { table: DesignTable }) {
  const owner = (ref: string) => pack.graph.nodes.find(node => node.tables?.some(other => other.name === ref.slice(0, ref.lastIndexOf('.'))))?.id;
  return <div className="design-table">
    <h4>{table.name}</h4>
    {table.summary && <p className="muted">{table.summary}</p>}
    <div className="markdown-table" role="region" aria-label={`${table.name} columns`} tabIndex={0}><table>
      <thead><tr><th>Column</th><th>Type</th><th>Key</th><th>References</th><th>Notes</th></tr></thead>
      <tbody>{table.columns.map(column => {
        const store = column.references && owner(column.references);
        return <tr key={column.name}>
          <td><code>{column.name}</code></td>
          <td>{column.type}{column.nullable ? ' (nullable)' : ''}</td>
          <td>{column.key === 'primary' ? 'Primary' : ''}</td>
          <td>{column.references && (store ? <DocLink id={store}>{column.references}</DocLink> : column.references)}</td>
          <td>{column.notes}</td>
        </tr>;
      })}</tbody>
    </table></div>
  </div>;
}

type QuestionDrafts = { drafts: Record<string, AnswerDraft>; onDraft: (id: string, draft?: AnswerDraft) => void };
type MockProps = { mockLink?: MockLink; annotations: Annotation[]; setAnnotations: (annotations: Annotation[]) => void };

function ElementSection({ node, diagram, drafts, onDraft, mockLink, annotations, setAnnotations }: { node: AlignmentNode; diagram: Diagram } & QuestionDrafts & MockProps) {
  const review = useDesignReview();
  const back = elementBacklinks(node.id, pack);
  const relations = pack.graph.edges.filter(edge => edge.fromNodeId === node.id || edge.toNodeId === node.id);
  const open = back.questions.filter(question => !answeredBy(review)(question));
  const highlights = (pack.designDocument?.questions ?? []).flatMap(question => (question.highlights ?? []).filter(highlight => highlight.element === node.id).map(highlight => ({ ...highlight, questionId: question.id })));
  const linked = open.filter(question => highlights.some(highlight => highlight.questionId === question.id));
  return <section className="doc-section element-section" data-doc-id={node.id} aria-labelledby={`element-${node.id}`}>
    <h2 id={`element-${node.id}`}>{node.label}</h2>
    <ElementMetadata kind={node.elementKind} channels={node.channels} progress={node.progress} change={node.change} />
    <ElementLock id={node.id} locked={node.locked} />
    <p data-annotate-type="node" data-annotate-id={node.id}>{node.summary}</p>
    {(node.location || node.tech?.length) && <dl className="facts">
      {node.location && <><dt>Location</dt><dd>{node.location}</dd></>}
      {node.tech?.length ? <><dt>Tech</dt><dd><span className="channel-pills" role="list" aria-label="Tech">{node.tech.map(tech => <span key={tech} role="listitem" className="channel-pill">{tech}</span>)}</span></dd></> : null}
    </dl>}
    {node.tables?.map(table => <TableView key={table.name} table={table} />)}
    {node.technicalSummary && <div className="markdown doc-prose" data-annotate-type="node" data-annotate-id={node.id}>
      <SidebarMarkdown hideImages highlights={highlights} navigation={linked.length ? { questions: linked, onQuestion: id => { location.hash = formatRoute({ tab: 'review', id }); } } : null}>{node.technicalSummary}</SidebarMarkdown>
    </div>}
    {relations.length > 0 && <div><h3>Connections</h3><ul className="plain-list">{relations.map(edge => {
      const outgoing = edge.fromNodeId === node.id;
      const other = outgoing ? edge.toNodeId : edge.fromNodeId;
      return <li key={edge.id} data-annotate-type="edge" data-annotate-id={edge.id}>{edge.label} {edge.direction === 'bidirectional' ? '↔' : outgoing ? '→' : '←'} <DocLink id={other} /></li>;
    })}</ul></div>}
    {mocksFor(node.id).length > 0 && <MocksTab nodeIds={[node.id]} heading="Mocks" empty="" link={mockLink?.nodeId === node.id ? mockLink : undefined} annotations={annotations} setAnnotations={setAnnotations} />}
    {back.questions.length > 0 && <DesignQuestions questions={back.questions} scopeControl={<h3>Questions</h3>} showBlockers={false} selected={null} diagram={diagram} drafts={drafts} onDraft={onDraft} />}
    <ProgressList progress={node.progress} />
    <LinkList label="In steps" ids={back.steps.map(step => step.id)} />
    <LinkList label="Plan items" ids={back.plan.map(item => item.id)} />
  </section>;
}

/** Reports the element section nearest the top of the pane, so its card lights on the canvas. */
function useSectionInView(onInView: (id: string | undefined) => void) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = root.current;
    const scroller = element?.closest<HTMLElement>('.pane');
    if (!element || !scroller || typeof IntersectionObserver === 'undefined') return;
    const visible = new Set<Element>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) { if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target); }
      const first = [...element.querySelectorAll<HTMLElement>('.element-section')].find(section => visible.has(section));
      onInView(first?.dataset.docId);
    }, { root: scroller, rootMargin: '0px 0px -60% 0px' });
    for (const section of element.querySelectorAll('.element-section')) observer.observe(section);
    return () => { observer.disconnect(); onInView(undefined); };
  }, [onInView, pack.graph.nodes.map(node => node.id).join('\n')]);
  return root;
}

export function Architecture({ diagram, onInView, ...rest }: { diagram: Diagram; onInView: (id: string | undefined) => void } & QuestionDrafts & MockProps) {
  const root = useSectionInView(onInView);
  const stack = pack.graph.nodes.filter(node => node.location || node.tech?.length);
  return <article ref={root} className="doc-view architecture-view">
    {stack.length > 0 && <section className="doc-section" aria-labelledby="stack-title">
      <h2 id="stack-title">Stack at a glance</h2>
      <div className="markdown-table" role="region" aria-label="Stack at a glance" tabIndex={0}><table>
        <thead><tr><th>Element</th><th>Location</th><th>Tech</th></tr></thead>
        <tbody>{stack.map(node => <tr key={node.id}><td><DocLink id={node.id} /></td><td>{node.location}</td><td>{node.tech?.join(', ')}</td></tr>)}</tbody>
      </table></div>
    </section>}
    {pack.graph.nodes.map(node => <ElementSection key={node.id} node={node} diagram={diagram} {...rest} />)}
  </article>;
}

/** Shown when a canvas card is selected outside Architecture: what it is, and a way to its section. */
export function FocusBar({ focus, onClear }: { focus: string; onClear: () => void }) {
  return <div className="focus-bar" role="status">
    <span>Selected: <strong>{linkLabel(focus, pack)}</strong></span>
    <DocLink id={focus}>Open in Architecture</DocLink>
    <button type="button" className="btn ghost" onClick={onClear}>Clear</button>
  </div>;
}

const relatesTo = (focus: string | undefined, step: FlowStep) => Boolean(focus && (step.elements.includes(focus) || step.edges.includes(focus)));

export function Workflow({ route, focus }: { route: Route; focus?: string }) {
  const flows = pack.designDocument?.flows ?? [];
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const routed = route.id ? findStep(pack, route.id) : undefined;
  const flow = flows.find(flow => flow.id === route.id) ?? routed?.flow ?? flows[0];
  const all = useMemo(() => flow ? flowSteps(flow.steps) : [], [flow]);
  if (!flow) return <p className="muted">No worked examples yet. The author adds flows to the map to walk through them here.</p>;
  const index = all.findIndex(step => step.id === routed?.step.id);
  const go = (step?: FlowStep) => step ? formatRoute({ tab: 'workflow', id: step.id }) : undefined;
  const number = (step: FlowStep) => step.id.startsWith(`${flow.id}.`) ? step.id.slice(flow.id.length + 1) : step.id;
  const list = (steps: FlowStep[]): ReactNode => <ol className="step-list">{steps.map(step => {
    const active = step.id === routed?.step.id;
    const related = relatesTo(focus, step);
    const closed = collapsed.has(step.id);
    const items = stepBacklinks(step, pack).plan;
    return <li key={step.id} className="step" data-doc-id={step.id} aria-current={active ? 'step' : undefined} data-related={related || undefined}>
      <div className="step-head">
        {step.steps?.length ? <button type="button" className="icon-btn" aria-expanded={!closed} aria-label={`${closed ? 'Show' : 'Hide'} steps inside ${step.title}`} onClick={() => setCollapsed(previous => { const next = new Set(previous); if (closed) next.delete(step.id); else next.add(step.id); return next; })}>{closed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</button> : null}
        <span className="step-number">{number(step)}</span>
        <DocLink id={step.id} className="strong">{step.title}</DocLink>
        {active && <span className="type-pill">Current step</span>}
        {related && <span className="type-pill">Uses {linkLabel(focus!, pack)}</span>}
      </div>
      <div className="step-body" data-annotate-type="step" data-annotate-id={step.id}>
        {step.elements.length > 0 && <span className="channel-pills" role="list" aria-label="Elements">{step.elements.map(id => <DocLink key={id} id={id} className="channel-pill" />)}</span>}
        {step.data && <p><strong>Data:</strong> {step.data}</p>}
        {step.detail && <div className="markdown"><SidebarMarkdown hideImages>{step.detail}</SidebarMarkdown></div>}
      </div>
      <LinkList label="Plan items" ids={items.map(item => item.id)} />
      {step.steps?.length && !closed ? list(step.steps) : null}
    </li>;
  })}</ol>;
  const previous = go(all[index - 1]);
  const next = go(index === -1 ? all[0] : all[index + 1]);
  return <article className="doc-view">
    <header className="doc-section">
      {flows.length > 1 && <Dropdown label="Flow" value={flow.id} currentLabel={flow.name} options={flows.map(flow => ({ value: flow.id, label: flow.name }))} onChange={id => { location.hash = formatRoute({ tab: 'workflow', id }); }} />}
      <h2>{flow.name}</h2>
      <div className="markdown doc-prose"><SidebarMarkdown hideImages>{flow.example}</SidebarMarkdown></div>
      <nav className="row step-nav" aria-label="Walk the steps">
        {previous ? <a className="btn" href={previous}><ChevronLeft size={16} aria-hidden="true" />Previous step</a> : <span className="btn" aria-disabled="true"><ChevronLeft size={16} aria-hidden="true" />Previous step</span>}
        {next ? <a className="btn" href={next}>Next step<ChevronRight size={16} aria-hidden="true" /></a> : <span className="btn" aria-disabled="true">Next step<ChevronRight size={16} aria-hidden="true" /></span>}
        {index !== -1 && <span className="muted">Step {index + 1} of {all.length}</span>}
      </nav>
    </header>
    {list(flow.steps)}
  </article>;
}

export function Plan({ route, focus }: { route: Route; focus?: string }) {
  const review = useDesignReview();
  const plan = pack.designDocument?.plan ?? [];
  if (!plan.length) return <p className="muted">No plan yet. The author adds work nodes to the map to plan them here.</p>;
  const ready = readyItems(plan);
  return <article className="doc-view">
    <header className="doc-section">
      <h2>Plan</h2>
      <p className="glance">{[review?.approved ? 'Design approved' : 'Design not approved yet', `${plural(ready.length, 'item')} ready to start`, hoursLeft(plan)].join(' · ')}</p>
    </header>
    <ol className="plan-list">{plan.map((item, index) => {
      const { answers, blockers } = planBacklinks(item, pack);
      const related = Boolean(focus && item.answers === focus);
      return <li key={item.id} className="plan-item" data-doc-id={item.id} aria-current={item.id === route.id ? 'true' : undefined} data-related={related || undefined} data-critical={item.critical || undefined}>
        <div className="step-head">
          <span className="step-number">{index + 1}</span>
          <DocLink id={item.id} className="strong">{item.title}</DocLink> <span className="muted">({item.id})</span>
        </div>
        <span className="metadata-pills">
          <span className="progress-pill" data-status={stillToDecide(item) ? 'unclear' : item.status}>{stillToDecide(item) ? 'Still to decide' : PLAN_STATUS[item.status]}</span>
          {item.kind === 'research' && <span className="type-pill">Research</span>}
          {item.critical && <span className="type-pill" data-critical>Critical path</span>}
          {item.estimate !== undefined && <span className="type-pill">{item.estimate} h</span>}
          {related && <span className="type-pill">Answers {linkLabel(focus!, pack)}</span>}
        </span>
        {item.summary && <p data-annotate-type="task" data-annotate-id={item.id}>{item.summary}</p>}
        {answers && <LinkList label="Answers" ids={[answers]} />}
        <LinkList label="Blocked by" ids={blockers} />
      </li>;
    })}</ol>
  </article>;
}

/** Unsent comment text, keyed by composer target or edited comment id. The app owns it so it outlives the Review tab. */
export type CommentDrafts = { commentDrafts: Record<string, string>; onCommentDraft: (key: string, text: string | undefined) => void };

export function Review({ route, diagram, drafts, onDraft, annotations, setAnnotations, onEdit, onShowComment, onComment, onSelect, commentScope, setCommentScope, focusKey, commentDrafts, onCommentDraft }: {
  route: Route; diagram: Diagram; annotations: Annotation[]; setAnnotations: (annotations: Annotation[]) => void;
  onEdit: (id: string, comment: string) => void; onShowComment: ShowComment; onComment: (target: Annotation['target'], comment: string) => void;
  onSelect: (selection: string) => void; commentScope: string; setCommentScope: (scope: string) => void; focusKey: number;
} & QuestionDrafts & CommentDrafts) {
  const review = useDesignReview();
  const focusQuestion = useMemo(() => route.id ? { id: route.id } : undefined, [route.id]);
  const context = scopeContext(commentScope, diagram);
  const editDrafts = Object.fromEntries(Object.entries(commentDrafts).flatMap(([key, text]) => key.startsWith('edit:') ? [[key.slice(5), text]] : []));
  const visible = commentScope === 'all' ? annotations : annotations.filter(annotation => context?.matches(annotation.target));
  const earlier = (review?.earlier ?? []).flatMap(entry => entry.annotations.map(annotation => ({ ...annotation, label: entry.label })))
    .filter(annotation => commentScope === 'all' || context?.matches(annotation.target));
  const key = context && `${context.target.type}:${context.target.id}`;
  return <article className="doc-view review-view">
    <DesignApproval />
    <DesignQuestions focusQuestion={focusQuestion} selected={null} diagram={diagram} drafts={drafts} onDraft={onDraft} onDetails={question => { location.hash = formatRoute(resolveLink(question.target.id, pack) ?? { tab: 'architecture' }); }} />
    <section className="doc-section" aria-labelledby="comments-title">
      <div className="review-toolbar"><h2 id="comments-title">Comments</h2><ReviewScope label="Comment scope" value={commentScope} currentLabel={commentScope !== 'all' && context ? scopeLabel(context.target) : 'All targets'} count={visible.length} options={commentScopeOptions(annotations)} onChange={setCommentScope} /></div>
      {context && key ? <CommentEditor text={commentDrafts[`new:${key}`] ?? ''} onTextChange={text => onCommentDraft(`new:${key}`, text)} draftKey={key} label={context.target.type === 'group' && context.target.id === DESIGN_ROOT_GROUP ? 'Comment on document' : `Comment on ${scopeLabel(context.target)}`} focusKey={focusKey} onSave={comment => onComment(context.target, comment)} /> : null}
      <Comments editDrafts={editDrafts} onEditDraft={(id, text) => onCommentDraft(`edit:${id}`, text)} annotations={visible} earlier={earlier} onSelect={onSelect} onEdit={onEdit} onShowComment={onShowComment} onDelete={id => setAnnotations(annotations.filter(item => item.id !== id))} />
    </section>
  </article>;
}
