import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { ArchitectureLink } from './architecture-preview.js';
import { codePath, present, references, stepElements, type Page } from './doc-model.js';
import type { AlignmentNode, DesignGoal, DesignTable, FlowStep } from '../packs.js';
import { SidebarMarkdown } from './sidebar-markdown.js';

export const goalStatus = { todo: 'To do', 'in-progress': 'In progress', done: 'Done' };

export function GoalDetail({ goal }: { goal: DesignGoal }) {
  return <>
    {goal.hypothesis && <section><h2>Why this matters</h2><div className="markdown" data-annotate-type="task" data-annotate-id={goal.id}><SidebarMarkdown hideImages>{goal.hypothesis}</SidebarMarkdown></div></section>}
    {goal.doneWhen && <section><h2>How to verify it</h2><div className="markdown" data-annotate-type="task" data-annotate-id={goal.id}><SidebarMarkdown hideImages>{goal.doneWhen}</SidebarMarkdown></div></section>}
  </>;
}

export function StepDetail({ step }: { step: FlowStep }) {
  return <div data-annotate-type="step" data-annotate-id={step.id}>
    {step.data && <p><strong>Data:</strong> {step.data}</p>}
    {step.detail && <div className="markdown"><SidebarMarkdown hideImages>{step.detail}</SidebarMarkdown></div>}
  </div>;
}

export function technology(node: AlignmentNode, phase: number) {
  if (phase === 0 && node.before?.technology) return node.before.technology.join(' / ');
  return [...new Set([...(node.technology ?? []), ...(node.tech ?? [])])].join(' / ');
}

export function Stack({ nodes, phase }: { nodes: AlignmentNode[]; phase: number }) {
  const stack = nodes.filter(node => node.location || technology(node, phase) || (phase === 2 && technology(node, 0)));
  if (!stack.length) return null;
  return <details className="stackDetails"><summary>Stack at a glance</summary>
    <div className="markdown markdown-table" role="region" aria-label="Stack at a glance" tabIndex={0}><table>
      <thead><tr><th>Element</th><th>Location</th><th>Technology</th></tr></thead>
      <tbody>{stack.map(node => {
        const before = technology(node, 0);
        const current = technology(node, phase);
        return <tr key={node.id}><td><a href={`#${node.id}`}>{node.label}</a></td><td>{node.location}</td>
          <td>{phase === 2 && before !== current ? <><del>{before || 'None'}</del> → {current || 'None'}</> : current}</td></tr>;
      })}</tbody>
    </table></div>
  </details>;
}

export function TableView({ table, nodes }: { table: DesignTable; nodes: AlignmentNode[] }) {
  const owner = (ref: string) => nodes.find(node => node.tables?.some(other => other.name === ref.slice(0, ref.lastIndexOf('.'))))?.id;
  return <section>
    <h2>{table.name}</h2>
    {table.summary && <p>{table.summary}</p>}
    <div className="markdown markdown-table" role="region" aria-label={`${table.name} columns`} tabIndex={0}><table>
      <thead><tr><th>Column</th><th>Type</th><th>Key</th><th>References</th><th>Notes</th></tr></thead>
      <tbody>{table.columns.map(column => {
        const store = column.references && owner(column.references);
        return <tr key={column.name}>
          <td><code>{column.name}</code></td>
          <td>{column.type}{column.nullable ? ' (nullable)' : ''}</td>
          <td>{column.key === 'primary' ? 'Primary' : ''}</td>
          <td>{column.references && (store ? <a href={`#${store}`}>{column.references}</a> : column.references)}</td>
          <td>{column.notes}</td>
        </tr>;
      })}</tbody>
    </table></div>
  </section>;
}

export function links(pages: Map<string, Page>, ids: string[], phase: number) {
  return ids.length ? <div className="crossLinks">{ids.map(id => {
    const page = pages.get(id)!;
    return <a key={id} href={`#${id}`}>{page.entry ? codePath(pages, page, phase) : page.title}<ArrowUpRight size={14} /></a>;
  })}</div> : null;
}
export function CodeLinks({ pages, active, phase }: { pages: Map<string, Page>; active: Page; phase: number }) {
  const target = active.task?.answers ?? active.id;
  const ids = [...pages.values()].filter(page => page.entry && present(page, phase) && [0, 1].some(version =>
    (phase === 2 || phase === version) && present(page, version) && references(page.entry!, version, active.step ? 'steps' : 'elements').includes(target)
  )).map(page => page.id);
  return ids.length ? <section className="codeLinks"><h2>Where this happens in the code</h2>{links(pages, ids, phase)}</section> : null;
}

export function Handoff({ pages, step, phase, detail }: { pages: Map<string, Page>; step: NonNullable<Page['step']>; phase: number; detail?: boolean }) {
  const { from, to, via, beforeVia } = step;
  const changed = beforeVia && beforeVia !== via;
  const operation = (via || beforeVia) && <code>{changed && phase === 2 ? <><del>{beforeVia}</del> → {via}</> : phase === 0 ? beforeVia ?? via : via}</code>;
  return <>
    {from && to && <div className="handoff">
      {!detail && <span>Architecture components</span>}
      <ArchitectureLink pages={pages} id={from} step={detail ? undefined : step.id} />
      <ArrowRight size={16} aria-label="to" />
      <ArchitectureLink pages={pages} id={to} step={detail ? undefined : step.id} />
    </div>}
    {detail && operation ? <p>Operation: {operation}</p> : operation}
  </>;
}

export function StepNavigation({ pages, active, journey }: { pages: Map<string, Page>; active: Page; journey: Page }) {
  if (journey.workflow) {
    const parent = active.parent && pages.get(active.parent);
    const siblings = parent && active.step ? parent.children : journey.children;
    const before = active.order?.after.map(id => pages.get(id)!) ?? [];
    const next = siblings.filter(page => active.step ? page.order!.after.includes(active.id) : !page.order!.after.length);
    const group = parent && parent.step ? parent : undefined;
    const fork = next.length > 1 && next.every(page => page.order!.after.length === 1);
    const list = (label: string, items: Page[], rel?: 'prev' | 'next') => items.length > 0 && <div className={rel === 'prev' ? undefined : 'forward'}><small>{label}</small>
      {items.map(item => <a key={item.id} rel={rel} href={`#${item.id}`}>{item.order!.number} {item.title}</a>)}
    </div>;
    return <nav className="walk" aria-label="Walk the steps">
      {list(before.length > 1 ? 'Waits for all' : 'Previous', before, 'prev')}
      {list(active.step ? fork ? 'Next in parallel' : 'Next' : 'Start with', next, 'next')}
      {group && !next.length && list('Back to group', [group])}
    </nav>;
  }
  const steps = journey.sequence!;
  const index = steps.indexOf(active);
  const previous = steps[index - 1];
  const next = steps[index + 1];
  return <nav className="walk" aria-label="Walk the steps">
    {previous && <a rel="prev" href={`#${previous.id}`}><small>Previous</small>{previous.title}</a>}
    {next && <a className="forward" rel="next" href={`#${next.id}`}><small>{index < 0 ? 'Start with' : 'Next'}</small>{next.title}</a>}
  </nav>;
}

export function RelatedSteps({ pages, ids, element, phase = 2, mock }: {
  pages: Map<string, Page>; ids?: string[]; element?: string; phase?: number; mock?: boolean;
}) {
  const selected = new Set(ids);
  return pages.get('workflows')?.children.map(flow => {
    if (!present(flow, phase)) return null;
    const steps = flow.sequence!.map((step, index) => {
      if (element ? !stepElements(step).includes(element) : !selected.has(step.id)) return null;
      const link = <a key={step.id} href={`#${step.id}`}>
        {!(mock && step.flowStep) && `Step ${step.order?.number ?? index + 1}: `}{step.title}<ArrowUpRight size={14} />
      </a>;
      const role = step.step?.mechanism ?? step.summary;
      return ids && !mock && role && role !== step.title
        ? <div key={step.id}>{link}<p>{role}</p></div> : link;
    });
    if (!steps.some(Boolean)) return null;
    return <section key={flow.id}>
      {mock ? <><h2><a href={`#${flow.id}`}>Flow: {flow.title}</a></h2>{steps}</>
        : <><h2>Steps in <a href={`#${flow.id}`}>{flow.title}</a></h2><div className="crossLinks">{steps}</div></>}
    </section>;
  });
}
