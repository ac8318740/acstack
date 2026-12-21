import { createContext, useContext, useLayoutEffect, useRef, type Dispatch, type SetStateAction, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { architectureRef, type Page } from './doc-model.js';

export type Preview = { id: string; step: string; anchor: HTMLAnchorElement };

export const ArchitectureCanvas = createContext<{
  canvas: ReactNode;
  preview?: Preview;
  focus: Dispatch<SetStateAction<Preview | undefined>>;
  openTrace?: (step: string) => void;
} | null>(null);

// React Flow pans and zooms by transform, without a scroll or resize event.
function follow(anchor: HTMLElement, popup: HTMLElement) {
  const card = anchor.closest('.box, .workflowHeader') ?? anchor.closest('.handoff') ?? anchor;
  let frame: number;
  function position() {
    const r = card.getBoundingClientRect();
    const right = innerWidth - r.right, below = innerHeight - r.bottom;
    const side = Math.max(right, r.left) >= 344;
    const space = side ? innerHeight : Math.max(below, r.top);
    const width = Math.min(720, (side ? Math.max(right, r.left) : innerWidth) - 24);
    popup.style.width = `${width}px`;
    popup.style.maxHeight = `${Math.max(0, space - 24)}px`;
    const h = popup.offsetHeight;
    const left = side ? (right >= r.left ? r.right + 12 : r.left - width - 12) : (r.left + r.right - width) / 2;
    const top = side ? (r.top + r.bottom - h) / 2 : (below >= r.top ? r.bottom + 12 : r.top - h - 12);
    popup.style.left = `${Math.max(12, Math.min(left, innerWidth - width - 12))}px`;
    popup.style.top = `${Math.max(12, Math.min(top, innerHeight - h - 12))}px`;
    popup.style.visibility = space < 132 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth ? 'hidden' : 'visible';
    frame = requestAnimationFrame(position);
  }
  position();
  return () => cancelAnimationFrame(frame);
}

export function ArchitectureLink({ pages, id, step }: { pages: Map<string, Page>; id: string; step?: string }) {
  const ref = architectureRef(pages.get('brief')!.pack!, id);
  const page = pages.get(id)!;
  const { canvas, focus, preview, openTrace } = useContext(ArchitectureCanvas) ?? {};
  const link = useRef<HTMLAnchorElement>(null);
  const anchor = preview?.anchor === link.current ? preview?.anchor : undefined;
  const popup = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const cancel = () => clearTimeout(timer.current);
  const show = () => { if (step && link.current) focus?.({ id, step, anchor: link.current }); };
  const hide = () => {
    cancel();
    // A delayed close must not clear the next link's trace.
    if (anchor) focus?.(current => current?.anchor === anchor ? undefined : current);
  };
  const leave = () => { cancel(); timer.current = window.setTimeout(hide, 350); };
  useLayoutEffect(() => hide, [anchor, focus]);
  useLayoutEffect(() => {
    if (!anchor || !popup.current) return;
    const stop = follow(anchor, popup.current);
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.stopPropagation(); hide(); }
    }
    window.addEventListener('keydown', escape, true);
    return () => { stop(); window.removeEventListener('keydown', escape, true); };
  }, [anchor]);
  if (!step) return <a href={`#${id}`}><span className="architectureRef">{ref}</span>{page.title}</a>;
  return <>
    <a ref={link} href={`#${id}`} aria-label={`Architecture ${ref}: ${page.title}`}
      onPointerEnter={event => {
        if (event.pointerType === 'touch') return;
        cancel(); timer.current = window.setTimeout(show, 200);
      }} onPointerLeave={leave} onFocus={event => {
        if (event.currentTarget.matches(':focus-visible')) { cancel(); show(); }
      }} onKeyDown={event => {
        if (event.key === 'Tab' && !event.shiftKey && anchor && openTrace && popup.current?.style.visibility === 'visible') {
          const button = popup.current.querySelector('button');
          button?.focus();
          if (button && document.activeElement === button) event.preventDefault();
        }
      }} onBlur={event => { if (!popup.current?.contains(event.relatedTarget)) hide(); }} onClick={hide}><span className="architectureRef">{ref}</span>{page.title}</a>
    {anchor && createPortal(<div className="architecturePreview" ref={popup}
      onPointerEnter={cancel} onPointerLeave={leave}>
      <div className="previewTitle">
        <strong>Architecture</strong><span>{ref} · {page.title}</span>
        {openTrace && <button onClick={() => { hide(); openTrace(step); }}
          onBlur={event => { if (!popup.current?.contains(event.relatedTarget)) hide(); }}>Trace on architecture</button>}
      </div>
      {canvas}
    </div>, anchor.closest('.shell')!)}
  </>;
}
