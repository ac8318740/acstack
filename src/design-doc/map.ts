import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { projectFile } from '../lib/constants.js';
import { digest, targetingNodes, type DesignDoc } from './doc.js';
import { unchosenMocks } from './mocks.js';
import { nodesFromIssues } from '../maps/github-issues.js';
import { loadNodes, mapDir, updateNode, type GraphNode } from '../maps/nodes.js';
import { getProjectKey } from '../config/project-config.js';

/** One reviewer-facing difference since approval; `before` and `after` are set for short text fields. */
export type ElementChange = { label: string; before?: string; after?: string };
/**
 * One thing holding approval, as the viewer lists it. `targetId` is the element
 * the reviewer opens to settle it; `nodeId` is the map node to settle.
 */
export type ApprovalBlocker = { kind: 'question' | 'work' | 'changed'; targetId: string; label: string; nodeId: string; changes?: ElementChange[] }
  // A loose element whose mock has several variants: locking it chooses the one on screen.
  | { kind: 'variant'; targetId: string; label: string; nodeId: string; mock: string };

const gh = (args: string[], input?: string): string => execFileSync('gh', args, { encoding: 'utf8', input, maxBuffer: 16 * 1024 * 1024 });
const onGithub = (root: string): boolean => {
  const tracked = getProjectKey(projectFile(root), 'workflow.maps.tracker');
  return tracked.status === 'set' && tracked.value === 'github';
};

/** The map's nodes from whichever tracker the project uses. */
export function readMapNodes(root: string, map: string): GraphNode[] {
  if (!onGithub(root)) {
    if (!existsSync(mapDir(root, map))) throw new Error(`Map '${map}' does not exist - there is no ${mapDir(root, map)} directory.`);
    return loadNodes(root, map);
  }
  const raw = gh(['issue', 'list', '--label', `map:${map}`, '--state', 'all', '--limit', '1000', '--json', 'number,title,body,state,stateReason,labels,url']);
  try {
    const issues: unknown = JSON.parse(raw);
    if (Array.isArray(issues) && issues.length >= 1000) throw new Error('GitHub issue list may be truncated at the 1000-issue limit; map completeness cannot be verified');
    return nodesFromIssues(raw, map);
  } catch (error) { throw new Error(`Invalid GitHub map response: ${error instanceof Error ? error.message : String(error)}`); }
}

/**
 * Resolve a node through its tracker, appending `## Answer` when one is given.
 * On GitHub a retry after a failed close skips the edit, since the answer is already in the body.
 */
export function resolveMapNode(root: string, map: string, id: string, answer?: string, changed?: string): void {
  // A changed answer appends a dated section, so the node keeps every answer the reviewer gave.
  const section = answer === undefined ? undefined : `## Answer${changed ? ` (changed ${changed})` : ''}\n\n${answer}`;
  if (!onGithub(root)) {
    updateNode(root, map, id, { status: 'resolved', ...(section && { appendBody: section }) });
    return;
  }
  if (section) {
    const { body } = JSON.parse(gh(['issue', 'view', id, '--json', 'body'])) as { body: string };
    // Only a retry repeats the last section; an earlier match is a changed answer that must still append.
    if (!body.trimEnd().endsWith(section.trimEnd())) gh(['issue', 'edit', id, '--body-file', '-'], `${body.trimEnd()}\n\n${section}\n`);
  }
  if (!changed) gh(['issue', 'close', id, '--reason', 'completed']);
}

/** Only open questions block approval, but changing a resolved answer also invalidates it. */
export function designMapInputs(nodes: readonly GraphNode[], doc: DesignDoc) {
  const targeting = targetingNodes(nodes);
  const open = new Set(targeting.map(node => node.id));
  const elements = new Set(doc.items.map(item => item.id));
  const resolved = nodes.filter(node => node.status === 'resolved' && (node.kind === 'decision' || node.kind === 'research')
    && node.answers && elements.has(node.answers));
  return {
    mapInputsDigest: digest([...targeting, ...resolved].map(node => [node.id, node.status, node.title, node.body ?? '', node.answers, node.mode, node.kind])),
    blockers: [
      ...targeting.map((node): ApprovalBlocker => ({ kind: node.mode === 'afk' ? 'work' : 'question', targetId: node.answers as string, label: node.title, nodeId: node.id })),
      ...unchosenVariants(doc),
    ],
    openQuestions: doc.questions.filter(question => open.has(question.id)).map(question => question.id),
    locked: doc.items.filter(item => item.locked).map(item => item.id),
  };
}

/** Each multi-variant mock on a loose element; approval waits until the reviewer locks the element on a chosen variant. */
export function unchosenVariants(doc: DesignDoc): ApprovalBlocker[] {
  return doc.items.flatMap(item => item.locked ? [] : unchosenMocks(item)
    .map((mock): ApprovalBlocker => ({ kind: 'variant', targetId: item.id, label: `${item.name}: choose a variant of ${mock.title}`, nodeId: item.id, mock: mock.path })));
}
