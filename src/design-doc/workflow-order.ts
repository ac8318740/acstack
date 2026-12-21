const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Expand author shorthand before the flat workflow schema checks IDs, fields, and links. */
export function flattenWorkflow(input: { id: string; steps: unknown[] }) {
  const flat: unknown[] = [];
  const previous = new Map<unknown, unknown[]>();
  function sequence(steps: unknown[], parent?: unknown) {
    const path = `workflows.${input.id}.steps${typeof parent === 'string' ? `.${parent}` : ''}`;
    for (const entry of steps) {
      const parallel = record(entry) && 'parallel' in entry;
      const group = parallel ? entry.parallel : [entry];
      if (!Array.isArray(group) || (parallel && (Object.keys(entry).length !== 1 || group.length < 2))) {
        throw new Error(`${path}: parallel must be the only field and contain at least two steps`);
      }
      const ids = [];
      for (const member of group) {
        if (flat.length >= 200) throw new Error(`${path}: a workflow cannot contain more than 200 steps`);
        if (!record(member)) throw new Error(`${path}: expected a workflow step object`);
        const { steps: children, ...step } = member;
        if (parent !== undefined) {
          if ('parent' in step && step.parent !== parent) throw new Error(`${path}.${String(step.id)}: parent conflicts with nesting`);
          step.parent = parent;
        }
        if (parallel && step.parent !== parent) throw new Error(`${path}: all parallel steps must share the enclosing parent`);
        const prior = previous.get(step.parent) ?? [];
        if (step.after === undefined && (parallel || prior.length > 1)) step.after = prior;
        if (step.summary === undefined) step.summary = step.title;
        flat.push(step);
        ids.push(step.id);
        if (children !== undefined) {
          if (!Array.isArray(children) || !children.length) throw new Error(`${path}.${String(step.id)}: steps must be a nonempty list`);
          sequence(children, step.id);
        }
        if (!parallel) previous.set(step.parent, ids);
      }
      if (parallel) previous.set(parent, ids);
    }
  }
  sequence(input.steps);
  return { ...input, steps: flat };
}

/** Resolve display numbers and dependencies for validated steps in source order. */
export function workflowOrder(steps: readonly { id: string; parent?: string; after?: string[] }[]) {
  const order = new Map<string, { number: string; after: string[] }>();
  const last = new Map<string | undefined, { id: string; index: number }>();
  for (const { id, parent, after } of steps) {
    const previous = last.get(parent);
    const index = (previous?.index ?? 0) + 1;
    const number = parent ? `${order.get(parent)!.number}.${index}` : String(index);
    order.set(id, { number, after: after ?? (previous ? [previous.id] : []) });
    last.set(parent, { id, index });
  }
  return order;
}
