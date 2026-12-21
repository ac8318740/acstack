import { useEffect, useState, type KeyboardEvent } from 'react';
import { Background, Panel, useReactFlow, useStore } from '@xyflow/react';
import { Minus, Plus, TriangleAlert } from 'lucide-react';

export function canvasOptions(expanded: boolean) {
  return {
    nodesDraggable: false, nodesConnectable: false, minZoom: 0.15, maxZoom: 2,
    panOnScroll: expanded, preventScrolling: expanded, zoomOnScroll: false, zoomOnPinch: true, panOnDrag: true,
    proOptions: { hideAttribution: true },
  };
}

export function fitShortcut(event: KeyboardEvent, fit: () => void) {
  if (event.key.toLowerCase() !== 'f' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
  if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]')) return;
  event.preventDefault();
  fit();
}

export function ExpandControls({ toggle }: { toggle: (open: boolean) => void }) {
  return <div className="segmented">
    <button type="button" onClick={() => toggle(true)}>Expand all</button>
    <button type="button" onClick={() => toggle(false)}>Collapse all</button>
  </div>;
}

// Measure only content, never the enclosing group frames or the reserved space for other trace labels.
export function diagramOverlap(canvas: HTMLElement) {
  const cards = [...canvas.querySelectorAll<HTMLElement>('.box, .group-content, .workflowHeader, .label-content')]
    .map(element => ({ element, rect: element.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 0 && rect.height > 0)
    .sort((a, b) => a.rect.top - b.rect.top);
  const name = (element: HTMLElement) => element.querySelector('.box-title, .header-select, .edge-text')?.textContent?.trim();
  for (let i = 0; i < cards.length; i++) {
    const { element, rect } = cards[i];
    for (let j = i + 1; j < cards.length; j++) {
      const other = cards[j];
      if (other.rect.top >= rect.bottom - 1) break;
      if (Math.min(rect.right, other.rect.right) <= Math.max(rect.left, other.rect.left) + 1) continue;
      const a = name(element), b = name(other.element);
      if (a && b) return `"${a}" overlaps "${b}". Try collapsing a group or shortening these labels.`;
    }
  }
}

function useOverlap() {
  const canvas = useStore(state => state.domNode);
  const nodes = useStore(state => state.nodes);
  const edges = useStore(state => state.edges);
  const [hint, setHint] = useState<string>();
  useEffect(() => {
    if (!canvas) return;
    const frame = requestAnimationFrame(() => setHint(diagramOverlap(canvas)));
    return () => cancelAnimationFrame(frame);
  }, [canvas, nodes, edges]);
  return hint;
}

export function CanvasControls({ fit, onZoom }: { fit: () => void; onZoom?: () => void }) {
  const { zoomIn, zoomOut, zoomTo } = useReactFlow();
  const small = useStore(state => state.transform[2] < 0.8);
  const overlap = useOverlap();
  return <>
    <Background gap={20} size={1.2} />
    <Panel position="bottom-left" className="zoom-controls"><div role="group" aria-label="Diagram viewport">
      <button type="button" className="icon-btn" aria-label="Zoom out" data-tooltip="Zoom out" onClick={() => { onZoom?.(); void zoomOut(); }}><Minus size={18} /></button>
      <button type="button" className="icon-btn" aria-label="Zoom in" data-tooltip="Zoom in" onClick={() => { onZoom?.(); void zoomIn(); }}><Plus size={18} /></button>
      <button type="button" className="btn" onClick={() => fit()} data-tooltip="Fit the complete diagram (F)">Fit diagram</button>
      {small && <button type="button" className="btn readingSize" aria-label="Restore reading size" data-tooltip="Text is small. Restore reading size."
        onClick={() => { onZoom?.(); void zoomTo(1); }}>100%</button>}
      {overlap && <span tabIndex={0} role="img" aria-label={overlap} data-tooltip={overlap}><TriangleAlert size={16} /></span>}
    </div></Panel>
  </>;
}

export function revealDestination(target: HTMLElement, card?: HTMLElement | null) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: card ? 'start' : 'center', behavior: reduced ? 'auto' : 'smooth' });
  const surface = card ?? target;
  const row = !card && target.matches('.rows a');
  const stripe = card ? 'inset 3px 0 0' : '0 0 0 4px';
  const emphasis = { backgroundColor: 'var(--accent-soft)', boxShadow: row ? 'none' : `${stripe} var(${card ? '--accent' : '--accent-soft'})` };
  surface.getAnimations().forEach(animation => animation.cancel());
  surface.animate([emphasis, reduced ? emphasis : { backgroundColor: 'transparent', boxShadow: row ? 'none' : `${stripe} transparent` }], {
    duration: 1600, easing: 'ease-out', pseudoElement: row ? '::before' : null,
  });
}

export function Switcher({ labels, selection, onChange, label }: {
  labels: string[]; selection: number; onChange: (index: number) => void; label: string;
}) {
  return <div className="segmented viewSwitch" role="group" aria-label={label}>
    {labels.map((text, index) => <button type="button" key={text} aria-pressed={selection === index} onClick={() => onChange(index)}>{text}</button>)}
  </div>;
}
