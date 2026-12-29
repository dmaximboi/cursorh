import {useEffect, useRef, useState} from 'react';
import {Check, ChevronDown} from 'lucide-react';

export interface CompactSelectOption<T extends string> {
  value: T;
  label: string;
}

interface CompactSelectProps<T extends string> {
  value: T;
  options: Array<CompactSelectOption<T>>;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'xs' | 'sm';
  mono?: boolean;
  align?: 'left' | 'right';
  menuPlacement?: 'auto' | 'down';
  className?: string;
}

export function CompactSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  size = 'sm',
  mono = false,
  align = 'right',
  menuPlacement = 'auto',
  className = '',
}: CompactSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const selected = options.find((opt) => opt.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleToggle = () => {
    if (!open && rootRef.current) {
      if (menuPlacement === 'down') {
        setOpenUp(false);
      } else {
        const rect = rootRef.current.getBoundingClientRect();
        const estimatedMenuHeight = Math.min(options.length * 34 + 8, 220);
        const spaceBelow = window.innerHeight - rect.bottom;
        setOpenUp(spaceBelow < estimatedMenuHeight && rect.top > estimatedMenuHeight);
      }
    }
    setOpen((prev) => !prev);
  };

  const triggerClasses =
    size === 'xs'
      ? 'h-7 px-2 text-[10px] gap-1 rounded-md'
      : 'h-8 px-2.5 text-[11px] sm:text-xs gap-1.5 rounded-lg';

  return (
    <div ref={rootRef} className={`relative inline-block shrink-0 ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={handleToggle}
        className={`hw-cap ${triggerClasses} ${
          mono ? 'font-mono' : 'font-medium'
        } inline-flex items-center justify-between whitespace-nowrap max-w-[172px]`}
      >
        <span className="truncate">{selected?.label ?? value}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute z-50 ${align === 'right' ? 'right-0' : 'left-0'} ${
            openUp ? 'bottom-full mb-1' : 'top-full mt-1'
          } min-w-[128px] max-w-[200px] max-h-[210px] overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] shadow-xl p-1`}
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={active}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full px-2 py-1.5 rounded-md text-left inline-flex items-center justify-between gap-2 whitespace-nowrap transition-colors ${
                    size === 'xs' ? 'text-[10px]' : 'text-[11px] sm:text-xs'
                  } ${mono ? 'font-mono' : ''} ${
                    active
                      ? 'bg-[#e0632a]/15 text-[#e0632a] font-medium'
                      : 'text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <Check className="w-3 h-3 shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
