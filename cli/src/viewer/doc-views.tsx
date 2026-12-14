import type { AlignmentNode, AlignmentPack, DesignGoal, DesignTable, FlowStep, MapQuestion } from '../lib/alignment-packs.js';
import { atAGlance } from './doc-model.js';
import { SidebarMarkdown } from './sidebar-markdown.js';

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

export function Glance({ pack, questions }: { pack: AlignmentPack; questions: MapQuestion[] }) {
  const glance = atAGlance(pack.designDocument, pack, id => !questions.some(question => question.id === id));
  return <p aria-label="At a glance">{[plural(glance.parts, 'part'), glance.tasks ? `${glance.tasksDone} of ${plural(glance.tasks, 'task')} done` : 'no tasks yet', glance.hoursLeft, plural(glance.openDecisions, 'open decision')].join(' · ')}</p>;
}

export const goalStatus = { todo: 'To do', 'in-progress': 'In progress', done: 'Done' };

export function GoalDetail({ goal }: { goal: DesignGoal }) {
  return <>
    {goal.hypothesis && <section><h2>Hypothesis</h2><div className="markdown" data-annotate-type="task" data-annotate-id={goal.id}><SidebarMarkdown hideImages>{goal.hypothesis}</SidebarMarkdown></div></section>}
    {goal.doneWhen && <section><h2>Done when</h2><div className="markdown" data-annotate-type="task" data-annotate-id={goal.id}><SidebarMarkdown hideImages>{goal.doneWhen}</SidebarMarkdown></div></section>}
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
  const stack = nodes.filter(node => node.location || technology(node, phase));
  if (!stack.length) return null;
  return <section><h2>Stack at a glance</h2>
    <div className="markdown markdown-table" role="region" aria-label="Stack at a glance" tabIndex={0}><table>
      <thead><tr><th>Element</th><th>Location</th><th>Technology</th></tr></thead>
      <tbody>{stack.map(node => <tr key={node.id}><td><a href={`#${node.id}`}>{node.label}</a></td><td>{node.location}</td><td>{technology(node, phase)}</td></tr>)}</tbody>
    </table></div>
  </section>;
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
