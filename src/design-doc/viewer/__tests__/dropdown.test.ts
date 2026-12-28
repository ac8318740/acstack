import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void | (() => void))[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'scope',
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = initial;
    return [hooks.slots[index], (next: unknown) => { hooks.slots[index] = next; }];
  },
  useLayoutEffect: vi.fn(),
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect); },
}));
const portals = vi.hoisted(() => ({ create: vi.fn((node: ReactNode, container: unknown) => { void container; return node; }) }));
vi.mock('react-dom', async original => ({ ...await original<typeof import('react-dom')>(), createPortal: portals.create }));
import { Dropdown, dropdownPosition } from '../dropdown.js';

type Props = { children?: ReactNode; role?: string; ref?: { current: unknown }; 'aria-expanded'?: boolean; 'aria-selected'?: boolean; 'aria-activedescendant'?: string; id?: string; onClick?: () => void; onBlur?: () => void; onKeyDown?: (event: unknown) => void; onPointerDown?: (event: unknown) => void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (!isValidElement<Props>(node)) return [];
  return [node, ...Children.toArray(node.props.children).flatMap(elements)];
}
function harness(filter?: string) {
  vi.stubGlobal('document', { body: {} });
  let value = 'a';
  const changed = vi.fn((next: string) => { value = next; });
  const options = [{ value: 'a', label: 'Apple' }, { value: 'b', label: 'Banana' }, { value: 'c', label: 'Cherry' }];
  const tree = () => { hooks.cursor = 0; hooks.effects = []; return elements(Dropdown({ label: 'Fruit', value, options, onChange: changed, filter })); };
  const trigger = () => tree().find(node => node.props.role === 'combobox')!;
  const focus = vi.fn();
  trigger().props.ref!.current = { focus, closest: () => null, contains: (target: unknown) => target === 'trigger' };
  const key = (key: string) => {
    const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    trigger().props.onKeyDown!(event);
    return event;
  };
  const active = () => elements(tree().find(node => node.props.id === trigger().props['aria-activedescendant'])).find(node => node.type === 'span');
  return { tree, trigger, key, active, changed, focus };
}
afterEach(() => { hooks.slots = []; vi.unstubAllGlobals(); });

it('opens, navigates, selects with Enter/Space, and marks the selected option', () => {
  const h = harness();
  expect(h.trigger().props['aria-expanded']).toBe(false);
  h.key('ArrowDown');
  expect(h.active()?.props.children).toContain('Apple');
  h.key('ArrowDown');
  expect(h.active()?.props.children).toContain('Banana');
  h.key('Enter');
  expect(h.changed).toHaveBeenLastCalledWith('b');
  expect(h.trigger().props['aria-expanded']).toBe(false);
  expect(h.focus).toHaveBeenCalledOnce();
  h.key(' ');
  expect(elements(h.tree().find(node => node.props['aria-selected'])).find(node => node.type === 'span')?.props.children).toBe('Banana');
  h.key('End');
  expect(h.active()?.props.children).toContain('Cherry');
  h.key('Home');
  expect(h.active()?.props.children).toContain('Apple');
  h.key('ArrowUp');
  expect(h.active()?.props.children).toContain('Apple');
  h.key(' ');
  expect(h.changed).toHaveBeenLastCalledWith('a');
});

it('uses typeahead without committing, restores focus on Escape, and lets Tab leave normally', () => {
  const h = harness();
  h.key('c');
  expect(h.active()?.props.children).toContain('Cherry');
  expect(h.changed).not.toHaveBeenCalled();
  const escape = h.key('Escape');
  expect(escape.stopPropagation).toHaveBeenCalledOnce();
  expect(h.focus).toHaveBeenCalledOnce();
  h.trigger().props.onClick!();
  const tab = h.key('Tab');
  expect(tab.preventDefault).not.toHaveBeenCalled();
  expect(h.focus).toHaveBeenCalledOnce();
  expect(h.trigger().props['aria-expanded']).toBe(false);
});

it('selects by pointer, closes on blur, and dismisses outside pointer presses', () => {
  const h = harness();
  h.trigger().props.onClick!();
  h.tree().find(node => node.props.role === 'option' && node.props.id?.endsWith('-2'))!.props.onClick!();
  expect(h.changed).toHaveBeenLastCalledWith('c');
  h.trigger().props.onClick!();
  h.trigger().props.onBlur!();
  expect(h.trigger().props['aria-expanded']).toBe(false);
  h.trigger().props.onClick!();
  h.tree();
  const events = new EventTarget();
  vi.stubGlobal('document', events);
  const cleanup = hooks.effects[0]();
  const inside = new Event('pointerdown');
  Object.defineProperty(inside, 'target', { value: 'trigger' });
  events.dispatchEvent(inside);
  expect(h.trigger().props['aria-expanded']).toBe(true);
  events.dispatchEvent(new Event('pointerdown'));
  expect(h.trigger().props['aria-expanded']).toBe(false);
  if (cleanup) cleanup();
});

it('keeps the picker inside the containing modal so it remains interactive in the top layer', () => {
  const h = harness();
  const dialog = {};
  Object.assign(h.trigger().props.ref!.current as object, { closest: () => dialog });
  h.trigger().props.onClick!();
  h.tree();
  expect(portals.create.mock.calls.at(-1)?.[1]).toBe(dialog);
});

it('flips above a low trigger and clamps long menus within narrow viewports', () => {
  expect(dropdownPosition({ left: 980, top: 650, bottom: 690, width: 300 }, 600, { width: 1024, height: 720 })).toEqual({ left: 716, top: 366, width: 300, maxHeight: 280 });
  const small = dropdownPosition({ left: 4, top: 50, bottom: 90, width: 300 }, 600, { width: 220, height: 400 });
  expect(small).toEqual({ left: 8, top: 94, width: 204, maxHeight: 280 });
});

it('narrows the options as the reader types in the filter, and Enter chooses the first match', () => {
  const h = harness('Find fruit');
  h.trigger().props.onClick!();
  const input = () => h.tree().find(node => node.type === 'input')! as unknown as ReactElement<{ onChange: (event: unknown) => void; onKeyDown: (event: unknown) => void }>;
  input().props.onChange({ target: { value: 'AN' } });
  expect(h.tree().filter(node => node.props.role === 'option')).toHaveLength(1);
  input().props.onKeyDown({ key: 'Enter', preventDefault: vi.fn(), stopPropagation: vi.fn() });
  expect(h.changed).toHaveBeenLastCalledWith('b');
  expect(h.trigger().props['aria-expanded']).toBe(false);
});

it('shows each option\'s note and lets the filter find options by it, plural or not', () => {
  vi.stubGlobal('document', { body: {} });
  const options = [{ value: 'a', label: 'Save a receipt', note: 'Task' }, { value: 'b', label: 'Resume exports', note: 'Objective' }, { value: 'c', label: 'Task list', note: 'Code file' }];
  const tree = () => { hooks.cursor = 0; hooks.effects = []; return elements(Dropdown({ label: 'Record', value: 'a', options, onChange: vi.fn(), filter: 'Find' })); };
  tree().find(node => node.props.role === 'combobox')!.props.onClick!();
  const rows = () => tree().filter(node => node.props.role === 'option').map(node => elements(node).filter(part => part.type === 'span' || part.type === 'small').map(part => part.props.children));
  expect(rows()[0]).toEqual(['Save a receipt', 'Task']);
  const type = (value: string) => (tree().find(node => node.type === 'input')! as unknown as ReactElement<{ onChange: (event: unknown) => void }>).props.onChange({ target: { value } });
  type('tasks');
  expect(rows().map(row => row[0])).toEqual(['Save a receipt']);
  type('task');
  expect(rows().map(row => row[0])).toEqual(['Save a receipt', 'Task list']);
  type('s');
  expect(rows().map(row => row[0])).toEqual(['Save a receipt', 'Resume exports', 'Task list']);
  type('zz');
  expect(rows()).toEqual([]);
});
