import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, X } from 'lucide-react';
import { rankCommands, type Command } from './command-ranking.js';
import './command-palette.css';

type Props = {
  commands: readonly Command[];
  onSelect: (command: Command) => void;
  loadItems?: () => Promise<Command[]>;
  placeholder?: string;
};

export function CommandPalette({ commands, onSelect, loadItems, placeholder = 'Search or run a command' }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [items, setItems] = useState<Command[]>([]);
  const [status, setStatus] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const results = useMemo(() => {
    if (query.trim()) return rankCommands([...commands, ...items], query);
    const picks = recent.flatMap(id => commands.find(c => c.id === id) ?? items.find(c => c.id === id) ?? []);
    return [...picks, ...commands.filter(c => !recent.includes(c.id))];
  }, [commands, items, query, recent]);
  const active = results[index];
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k' || e.altKey || e.shiftKey) return;
      e.preventDefault();
      if (dialog.current?.open) input.current?.select();
      else if (!document.querySelector('dialog[open]')) setOpen(true);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  useEffect(() => {
    if (!open) return;
    const panel = dialog.current!;
    const from = trigger.current!.getBoundingClientRect();
    panel.showModal();
    input.current!.focus();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const to = panel.getBoundingClientRect();
      panel.animate([
        { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)`, clipPath: `inset(0 ${to.width - from.width}px ${to.height - from.height}px 0)` },
        { transform: 'translate(0, 0)', clipPath: 'inset(0)' },
      ], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    return () => panel.close();
  }, [open]);
  useEffect(() => {
    if (!open || !loadItems) return;
    let current = true;
    setStatus('Loading items...');
    loadItems().then(data => {
      if (current) { setItems(data); setIndex(0); setStatus(''); }
    }).catch(() => { if (current) setStatus('Could not load items. Reopen to retry.'); });
    return () => { current = false; };
  }, [open, loadItems]);
  useEffect(() => {
    if (open) document.getElementById(`${list}-${index}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, list, index, query]);
  function close(choice?: Command) {
    dialog.current?.close();
    setOpen(false); setIndex(0); setQuery(''); setStatus(''); setItems([]);
    if (choice) {
      setRecent(prev => [choice.id, ...prev.filter(id => id !== choice.id)].slice(0, 3));
      onSelect(choice);
    }
  }
  return <>
    <button ref={trigger} className="commandTrigger" type="button" aria-label={placeholder} aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={() => setOpen(true)}>
      <Search size={16} aria-hidden="true" /><span>{placeholder}</span><kbd>{/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
    </button>
    <dialog className="commandPalette" ref={dialog} aria-label="Command palette" onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="commandField"><Search size={20} aria-hidden="true" />
        <input ref={input} role="combobox" aria-label={placeholder} aria-expanded={open} aria-controls={list} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          aria-activedescendant={active ? `${list}-${index}` : undefined} placeholder={placeholder} value={query}
          onChange={e => { setQuery(e.target.value); setIndex(0); }} onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            const n = results.length;
            if (e.key === 'Enter') { e.preventDefault(); if (active && !e.repeat) close(active); }
            if (n && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault(); setIndex(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n);
            }
          }} />
        <button aria-label="Close command palette" type="button" onClick={() => close()}><X size={18} /></button>
      </div>
      <div className="commandResults"><div role="listbox" aria-label="Results" id={list}>
        {results.map((c, i) => <div key={c.id} id={`${list}-${i}`} role="option" aria-selected={index === i}
          onMouseDown={e => e.preventDefault()} onClick={() => close(c)}>
          <span>{c.title}</span><small>{c.group}</small><CornerDownLeft size={15} aria-hidden="true" />
        </div>)}
      </div><div role="status">{status || (!results.length && 'No matches. Try another name or ID.')}</div></div>
      <div className="commandHints"><kbd>↑</kbd><kbd>↓</kbd> Move <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close</div>
    </dialog>
  </>;
}
