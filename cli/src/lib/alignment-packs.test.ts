import { describe, expect, it } from 'vitest';
import { AlignmentPackSchema, DiagramOrientationSchema } from './alignment-packs.js';

function reviewPack() {
  return {
    packVersion: 'pack-2026-10-12.1',
    source: {
      map: { id: 'checkout-redesign', version: 'map-v7' },
      references: [
        { id: 'spec-checkout', kind: 'spec', title: 'Checkout redesign spec', uri: 'specs/checkout.md#goals' },
        { id: 'adr-local', kind: 'adr', title: 'Local viewer only', uri: 'docs/adr/0018-alignment-packs-use-local-viewers.md' },
      ],
    },
    graph: {
      groups: [
        { id: 'group-sign-in', label: 'Sign-in experience', summary: 'Customers can identify themselves before paying.' },
        { id: 'group-payment', label: 'Payment experience', summary: 'Customers can pay with saved or new methods.' },
      ],
      nodes: [
        {
          id: 'node-passwordless',
          groupId: 'group-sign-in',
          label: 'Passwordless sign-in',
          technicalLabel: 'OIDC magic-link flow',
          summary: 'Lets returning customers sign in without remembering a password.',
          sourceRefs: ['spec-checkout'],
        },
        {
          id: 'node-saved-card',
          groupId: 'group-payment',
          label: 'Saved card payment',
          technicalLabel: 'vault-token charge',
          summary: 'Lets returning customers pay with a card they already trust.',
          sourceRefs: ['spec-checkout', 'adr-local'],
        },
      ],
      edges: [
        {
          id: 'edge-sign-in-enables-card',
          fromNodeId: 'node-passwordless',
          toNodeId: 'node-saved-card',
          relationship: 'enables',
          label: 'Sign-in unlocks saved cards',
          summary: 'Saved cards are only available after the customer is known.',
          sourceRefs: ['spec-checkout'],
        },
      ],
      aggregateEdges: [],
    },
    viewState: {
      globalDepth: 2,
      expandedGroups: ['group-sign-in'],
      semanticZoom: 'business',
    },
  };
}

describe('alignment pack model', () => {
  it('accepts optional orientation without changing legacy view state', () => {
    const input = reviewPack();
    expect(AlignmentPackSchema.parse(input).viewState).toEqual(input.viewState);
    for (const orientation of ['top-to-bottom', 'left-to-right']) {
      expect(DiagramOrientationSchema.parse(orientation)).toBe(orientation);
      expect(AlignmentPackSchema.parse({ ...input, viewState: { ...input.viewState, orientation } }).viewState.orientation).toBe(orientation);
    }
    expect(() => AlignmentPackSchema.parse({ ...input, viewState: { ...input.viewState, orientation: 'diagonal' } })).toThrow();
  });
  it('validates component ownership while preserving legacy groups', () => {
    const input = reviewPack();
    const owned = { ...input.graph.groups[0], ownerNodeId: 'node-passwordless' };
    const parse = (groups: unknown[]) => AlignmentPackSchema.parse({ ...input, graph: { ...input.graph, groups } });
    expect(parse([owned, input.graph.groups[1]]).graph.groups[0].ownerNodeId).toBe('node-passwordless');
    expect(() => parse([{ ...owned, ownerNodeId: 'missing' }])).toThrow(/owner/);
    expect(() => parse([owned, { ...owned, id: 'duplicate' }])).toThrow(/owner/);
    expect(() => parse([{ ...owned, ownerNodeId: 'node-saved-card' }, input.graph.groups[1]])).toThrow(/membership/);
  });
  it('stores pack version, source references, graph content, and view state', () => {
    const pack = AlignmentPackSchema.parse(reviewPack());

    expect(pack.packVersion).toBe('pack-2026-10-12.1');
    expect(pack.source.map).toEqual({ id: 'checkout-redesign', version: 'map-v7' });
    expect(pack.source.references).toContainEqual({
      id: 'adr-local',
      kind: 'adr',
      title: 'Local viewer only',
      uri: 'docs/adr/0018-alignment-packs-use-local-viewers.md',
    });
    expect(pack.graph.groups.map(group => group.id)).toEqual(['group-sign-in', 'group-payment']);
    expect(pack.graph.nodes.map(node => node.id)).toEqual(['node-passwordless', 'node-saved-card']);
    expect(pack.graph.edges.map(edge => edge.id)).toEqual(['edge-sign-in-enables-card']);
    expect(pack.viewState).toEqual({
      globalDepth: 2,
      expandedGroups: ['group-sign-in'],
      semanticZoom: 'business',
    });
  });

  it('supports global depth, per-group expansion, and semantic zoom in view state', () => {
    const pack = AlignmentPackSchema.parse({
      ...reviewPack(),
      viewState: {
        globalDepth: 3,
        expandedGroups: ['group-payment'],
        semanticZoom: 'technical',
      },
    });

    expect(pack.viewState.globalDepth).toBe(3);
    expect(pack.viewState.expandedGroups).toEqual(['group-payment']);
    expect(pack.viewState.semanticZoom).toBe('technical');
  });

});
