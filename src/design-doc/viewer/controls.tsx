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
