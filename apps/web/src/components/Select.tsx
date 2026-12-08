import { Check, ChevronDown } from 'lucide-react';
import {
  Children,
  Fragment,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FocusEventHandler,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from './ui';

interface Item {
  value: string;
  label: string;
  disabled: boolean;
}

type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value'> & {
  value?: string | number;
  invalid?: boolean;
  unstyled?: boolean;
};

const controlBase =
  'w-full rounded-control border bg-card px-3.5 text-[16px] text-ink transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:bg-page disabled:text-muted';

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

function collect(children: ReactNode, out: Item[] = []): Item[] {
  Children.forEach(children, (child) => {
    if (!isValidElement<{ children?: ReactNode; value?: string | number; disabled?: boolean }>(child)) return;
    if (child.type === Fragment || child.type === 'optgroup') {
      collect(child.props.children, out);
      return;
    }
    if (child.type === 'option') {
      const label = textOf(child.props.children);
      out.push({ value: child.props.value === undefined ? label : String(child.props.value), label, disabled: !!child.props.disabled });
    }
  });
  return out;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, invalid, unstyled, children, value, onChange, disabled, id, name, required, onBlur, ...rest },
  ref,
) {
  const items = collect(children);
  const current = value === undefined || value === null ? '' : String(value);
  const selectedIndex = items.findIndex((i) => i.value === current);
  const selected = selectedIndex >= 0 ? items[selectedIndex] : undefined;

  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', top: 0, left: 0, visibility: 'hidden' });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const nativeRef = useRef<HTMLSelectElement | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const listId = useId();

  const setRefs = (el: HTMLSelectElement | null) => {
    nativeRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  };

  const place = useCallback(() => {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const gap = 6;
    const below = window.innerHeight - rect.bottom - gap - 8;
    const above = rect.top - gap - 8;
    const wanted = Math.min(320, items.length * 44 + 12);
    const up = below < Math.min(wanted, 200) && above > below;
    const maxHeight = Math.max(120, Math.min(320, up ? above : below));
    const width = Math.max(rect.width, 200);
    const left = Math.min(rect.left, window.innerWidth - width - 8);
    setStyle({
      position: 'fixed',
      left: Math.max(8, left),
      width,
      maxHeight,
      ...(up ? { bottom: window.innerHeight - rect.top + gap } : { top: rect.bottom + gap }),
    });
  }, [items.length]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onMove = (e: Event) => {
      if (listRef.current && e.target instanceof Node && listRef.current.contains(e.target)) return;
      place();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.focus({ preventScroll: true });
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (list && item) {
      if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop - 6;
      else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight + 6;
    }
  }, [open, active]);

  const firstEnabled = (from: number, step: 1 | -1) => {
    for (let i = from; i >= 0 && i < items.length; i += step) if (!items[i]!.disabled) return i;
    return -1;
  };

  const openList = () => {
    if (disabled || !items.length) return;
    setStyle({ position: 'fixed', top: 0, left: 0, visibility: 'hidden' });
    setActive(selectedIndex >= 0 ? selectedIndex : Math.max(0, firstEnabled(0, 1)));
    setOpen(true);
  };

  const close = (focus = true) => {
    setOpen(false);
    if (focus) buttonRef.current?.focus();
  };

  const choose = (index: number) => {
    const item = items[index];
    if (!item || item.disabled) return;
    close();
    if (item.value === current) return;
    const target = { value: item.value, name: name ?? '', id: id ?? '' } as unknown as HTMLSelectElement;
    if (nativeRef.current) nativeRef.current.value = item.value;
    onChange?.({ target, currentTarget: target } as unknown as ChangeEvent<HTMLSelectElement>);
  };

  const typeahead = (key: string) => {
    const now = Date.now();
    typed.current = { text: now - typed.current.at > 700 ? key : typed.current.text + key, at: now };
    const query = typed.current.text.toLowerCase();
    const start = open ? active : Math.max(0, selectedIndex);
    const order = [...items.keys()].map((k) => (start + (query.length === 1 ? 1 : 0) + k) % items.length);
    return order.find((i) => !items[i]!.disabled && items[i]!.label.toLowerCase().startsWith(query)) ?? -1;
  };

  const onButtonKey = (e: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      openList();
    } else if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const hit = typeahead(e.key);
      if (hit >= 0) choose(hit);
    }
  };

  const onListKey = (e: KeyboardEvent) => {
    const move = (next: number) => {
      e.preventDefault();
      if (next >= 0) setActive(next);
    };
    if (e.key === 'ArrowDown') move(firstEnabled(active + 1, 1));
    else if (e.key === 'ArrowUp') move(firstEnabled(active - 1, -1));
    else if (e.key === 'Home') move(firstEnabled(0, 1));
    else if (e.key === 'End') move(firstEnabled(items.length - 1, -1));
    else if (e.key === 'PageDown') move(firstEnabled(Math.min(items.length - 1, active + 8), -1));
    else if (e.key === 'PageUp') move(firstEnabled(Math.max(0, active - 8), 1));
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') close(false);
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const hit = typeahead(e.key);
      if (hit >= 0) setActive(hit);
    }
  };

  return (
    <>
      <select
        ref={setRefs}
        name={name}
        value={current}
        required={required}
        disabled={disabled}
        onChange={() => undefined}
        tabIndex={-1}
        aria-hidden
        hidden
      >
        {children}
      </select>
      <button
        ref={buttonRef}
        type="button"
        id={id}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-invalid={invalid || undefined}
        aria-required={required || undefined}
        aria-label={rest['aria-label']}
        aria-labelledby={rest['aria-labelledby']}
        aria-describedby={rest['aria-describedby']}
        title={rest.title}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={onButtonKey}
        onBlur={onBlur as unknown as FocusEventHandler<HTMLButtonElement>}
        className={cn(
          'flex items-center gap-2 text-left',
          unstyled ? className : cn(controlBase, 'h-11 pr-3', invalid ? 'border-danger' : open ? 'border-accent ring-2 ring-accent/20' : 'border-line', className),
        )}
      >
        <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-subtle')}>{selected?.label ?? items[0]?.label ?? ''}</span>
        <ChevronDown className={cn('h-[18px] w-[18px] shrink-0 opacity-70 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={rest['aria-label']}
            aria-labelledby={rest['aria-label'] ? undefined : id}
            aria-activedescendant={`${listId}-${active}`}
            onKeyDown={onListKey}
            style={style}
            className="z-[70] overflow-y-auto overscroll-contain rounded-card border border-line bg-card p-1.5 shadow-xl focus:outline-none"
          >
            {items.map((item, index) => {
              const isSelected = index === selectedIndex;
              return (
                <li
                  key={`${item.value}-${index}`}
                  id={`${listId}-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={item.disabled || undefined}
                  onMouseEnter={() => !item.disabled && setActive(index)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(index)}
                  className={cn(
                    'flex min-h-10 items-center gap-3 rounded-control px-3 py-2 text-[15px]',
                    item.disabled ? 'cursor-not-allowed text-subtle' : 'cursor-pointer',
                    index === active && !item.disabled && 'bg-page',
                    isSelected ? 'font-semibold text-accent' : 'text-ink',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {isSelected && <Check className="h-4 w-4 shrink-0" aria-hidden />}
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </>
  );
});
