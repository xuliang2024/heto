import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

interface PopoverProps {
  trigger: ReactNode;
  buttonProps: ButtonHTMLAttributes<HTMLButtonElement>;
  className?: string;
  panelClassName?: string;
  onOpenChange?: (open: boolean) => void;
  children: (close: () => void) => ReactNode;
}

/** Shared disclosure for workspace, table and row actions. */
export function Popover({ trigger, buttonProps, children, className = '', panelClassName = '', onOpenChange }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  function updateOpen(next: boolean) {
    setOpen(next);
    onOpenChange?.(next);
  }

  function close() {
    updateOpen(false);
    button.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) updateOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [open]);

  return (
    <div
      ref={root}
      className={`relative ${className}`}
      onKeyDown={event => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        type="button"
        ref={button}
        {...buttonProps}
        aria-expanded={open}
        onClick={event => {
          const bounds = event.currentTarget.getBoundingClientRect();
          setAbove(bounds.top > 240 && window.innerHeight - bounds.bottom < 240);
          updateOpen(!open);
        }}
      >
        {trigger}
      </button>
      {open && (
        <div className={`absolute z-30 rounded-xl border border-slate-200 bg-white p-1.5 text-left text-[13px] font-normal text-slate-700 shadow-[0_8px_32px_rgba(22,41,77,.13)] animate-modal ${above ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} ${panelClassName}`}>
          {children(close)}
        </div>
      )}
    </div>
  );
}
