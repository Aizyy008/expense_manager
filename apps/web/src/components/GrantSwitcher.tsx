import { Check, ChevronDown, Layers } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useGrants } from '@/hooks/queries';
import { useGrantScope } from '@/lib/grant-scope';
import { cn } from './ui';

type Option = { id: string | null; label: string; hint?: string };

export function GrantSwitcher({ className }: { className?: string }) {
  const { grantId, setGrantId } = useGrantScope();
  const { data: grants } = useGrants();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  useEffect(() => {
    if (grants && grantId && !grants.some((g) => g.id === grantId)) setGrantId(null);
  }, [grants, grantId, setGrantId]);

  const visible = (grants ?? []).filter((g) => g.status !== 'archived' || g.id === grantId);
  const options: Option[] = [
    { id: null, label: 'All grants combined' },
    ...visible.map((g) => ({ id: g.id, label: g.name, hint: g.status === 'archived' ? 'Archived' : g.provider })),
  ];
  const selectedIndex = Math.max(0, options.findIndex((o) => o.id === (grantId ?? null)));
  const selected = options[selectedIndex]!;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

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

  const openList = () => {
    setActive(selectedIndex);
    setOpen(true);
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    setGrantId(option.id);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openList();
    }
  };

  const onListKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(options.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false);
      if (e.key === 'Escape') buttonRef.current?.focus();
    }
  };

  return (
    <div ref={rootRef} className={cn('relative min-w-0', className)}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`Grant shown: ${selected.label}`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onButtonKey}
        className={cn(
          'flex h-11 w-full min-w-0 items-center gap-2 rounded-control border bg-card pr-3 pl-3 text-left transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none',
          open ? 'border-accent' : 'border-line',
        )}
      >
        <Layers className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">{selected.label}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label="Grant shown"
          aria-activedescendant={`${listId}-${active}`}
          onKeyDown={onListKey}
          className="absolute top-full left-0 z-50 mt-2 max-h-80 w-full min-w-64 overflow-y-auto rounded-card border border-line bg-card p-1.5 shadow-lg focus:outline-none"
        >
          {options.map((option, index) => {
            const isSelected = index === selectedIndex;
            return (
              <li
                key={option.id ?? 'all'}
                id={`${listId}-${index}`}
                data-index={index}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(index)}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-control px-3 py-2.5',
                  index === active && 'bg-page',
                  index === 0 && options.length > 1 && 'mb-1',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-[15px]', isSelected ? 'font-semibold text-accent' : 'font-medium text-ink')}>{option.label}</span>
                  {option.hint && <span className="block truncate text-xs text-muted">{option.hint}</span>}
                </span>
                {isSelected && <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
