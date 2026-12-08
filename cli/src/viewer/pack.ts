import { useEffect, useState, useSyncExternalStore } from 'react';
import type { AlignmentPack, ReviewAnnotation } from '../lib/alignment-packs.js';
import { EVENTS_PATH, PACK_DATA_ID, REVIEW_HANDOFF_ID, REVIEW_MODE_META, REVIEW_TOKEN_HEADER, REVIEW_TOKEN_META } from '../lib/alignment-review-protocol.js';
import { createReviewSync, type ReviewSyncCache } from './review-sync.js';
import { linkLabel } from './doc-model.js';

// A live design doc replaces the pack when the map changes; ES live bindings show every reader the new one.
export let pack = JSON.parse(document.getElementById(PACK_DATA_ID)?.textContent ?? '{}') as AlignmentPack;

// Local metadata never goes to the CLI; null marks a quote outside eligible source text.
export type Annotation = ReviewAnnotation & { id: string; quoteAnchor?: import('./quote-anchors.js').QuoteAnchor | null };

// getRandomValues also works on HTTP previews, where randomUUID is unavailable.
export const annotationId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

export type Draft = { target: Annotation['target']; selectedText?: string; anchor: DOMRect; range: Range };

// Selection ids: item:<node>, group:<group>, edge:<edge>. An edge id may sit inside a merged arrow.
export const diagramId = (target: Annotation['target']) => `${target.type === 'node' ? 'item' : target.type}:${target.id}`;

export const labelOf = (id: string) => linkLabel(id, pack);

export function targetLabel(target: Annotation['target']): string {
  if (target.type === 'task') {
    // The server accepts any node id for a task comment, so a resolved or removed item keeps its comments.
    const doc = pack.designDocument;
    const known = doc?.plan?.some(item => item.id === target.id) || doc?.goals?.some(goal => goal.id === target.id);
    return known ? linkLabel(target.id, pack) : 'A task no longer in the plan';
  }
  if (target.type === 'step') return linkLabel(target.id, pack);
  if (target.type === 'edge') {
    const edge = pack.graph.edges.find(item => item.id === target.id);
    return edge ? `${labelOf(edge.fromNodeId)} → ${labelOf(edge.toNodeId)}` : target.id;
  }
  const list = target.type === 'node' ? pack.graph.nodes : pack.graph.groups;
  return list.find(item => item.id === target.id)?.label ?? target.id;
}

// Comments survive a reload so a reviewer can work across sittings; the key pins them to this pack version.
export function useStored<T>(name: string, initial: T, enabled = true): [T, (value: T) => void] {
  const key = `alignment-pack:${pack.packVersion}:${name}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored ? (JSON.parse(stored) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    if (!enabled) return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage can be off for file:// pages; comments then last for the session only.
    }
  }, [key, value, enabled]);
  return [value, setValue];
}

export const token = document.querySelector<HTMLMetaElement>(`meta[name="${REVIEW_TOKEN_META}"]`)?.content;
export const liveComments = Boolean(token && document.querySelector<HTMLMetaElement>(`meta[name="${REVIEW_MODE_META}"]`)?.content === 'comments');
export let handoffPrompt = (() => {
  if (!liveComments) return null;
  try {
    const prompt: unknown = JSON.parse(document.getElementById(REVIEW_HANDOFF_ID)?.textContent ?? 'null');
    return typeof prompt === 'string' ? prompt : null;
  } catch { return null; }
})();
// Comments belong to one design version, so each pack version gets its own sync and local cache.
function createSync(packVersion: string) {
  if (!liveComments) return null;
  const annotationKey = `alignment-pack:${packVersion}:annotations`;
  const syncKey = `${annotationKey}:sync`;
  const initialCache = (): ReviewSyncCache => {
    try {
      const saved = localStorage.getItem(syncKey);
      if (saved) return JSON.parse(saved) as ReviewSyncCache;
      const annotations = JSON.parse(localStorage.getItem(annotationKey) ?? '[]') as Annotation[];
      return { annotations, pending: annotations.length > 0 };
    } catch { return { annotations: [], pending: false }; }
  };
  return createReviewSync({
    packVersion, token: token ?? '', initial: initialCache(), id: annotationId,
    persist: cache => {
      try {
        localStorage.setItem(syncKey, JSON.stringify(cache));
        localStorage.setItem(annotationKey, JSON.stringify(cache.annotations));
      } catch { /* The in-memory draft remains editable when storage is unavailable. */ }
    },
  });
}
let sync = createSync(pack.packVersion);
let revision = 0;
const packListeners = new Set<() => void>();
/** Swap in a rebuilt pack. Components re-render through usePackRevision and keep their own state. */
export function replacePack(next: AlignmentPack, prompt?: string | null) {
  if (next.packVersion !== pack.packVersion) sync = createSync(next.packVersion);
  pack = next;
  if (prompt !== undefined) handoffPrompt = prompt;
  revision += 1;
  for (const listener of packListeners) listener();
}
const subscribePack = (listener: () => void) => { packListeners.add(listener); return () => { packListeners.delete(listener); }; };
export const usePackRevision = () => useSyncExternalStore(subscribePack, () => revision, () => revision);

export function useReviewAnnotations() {
  const [local, setLocal] = useStored<Annotation[]>('annotations', [], !liveComments);
  const current = useSyncExternalStore(subscribePack, () => sync, () => sync);
  const [state, setState] = useState(current?.getSnapshot());
  useEffect(() => {
    if (!current) return;
    const unsubscribe = current.subscribe(() => setState(current.getSnapshot()));
    setState(current.getSnapshot());
    current.start();
    return unsubscribe;
  }, [current]);
  return { annotations: state?.annotations ?? local, setAnnotations: current?.setAnnotations ?? setLocal, syncState: state, flush: current?.flush, retry: () => current?.retry() };
}

export type LiveEvent = { type: 'design'; pack: AlignmentPack; handoffPrompt?: string } | { type: 'error'; message: string };
/**
 * Follow the server's event stream and apply each rebuilt pack. Reconnects
 * after a drop; returns a stop function. `onError` reports a build the map
 * could not produce, while the last good page stays.
 */
export function followLiveUpdates(onError: (message: string | null) => void, request: typeof fetch = fetch): () => void {
  let stopped = false;
  let controller: AbortController | undefined;
  const connect = async () => {
    while (!stopped) {
      controller = new AbortController();
      try {
        const response = await request(EVENTS_PATH, { headers: { [REVIEW_TOKEN_HEADER]: token ?? '' }, signal: controller.signal });
        if (!response.ok || !response.body) throw new Error(`Live updates unavailable (${response.status})`);
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let end: number;
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const data = frame.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n');
            if (!data) continue;
            const event = JSON.parse(data) as LiveEvent;
            if (event.type === 'design') { replacePack(event.pack, event.handoffPrompt ?? handoffPrompt); onError(null); }
            else onError(event.message);
          }
        }
      } catch { /* Reconnect below; a closed review page simply stops. */ }
      if (!stopped) await new Promise(resolve => setTimeout(resolve, 1000));
    }
  };
  void connect();
  return () => { stopped = true; controller?.abort(); };
}
