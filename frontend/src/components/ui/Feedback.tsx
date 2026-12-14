import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
}

interface ToastContextValue {
  showToast: (message: string, kind?: ToastKind, durationMs?: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast 必须在 ToastProvider 内部使用');
  }
  return ctx;
}

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems(prev => prev.filter(item => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, kind: ToastKind = 'info', durationMs = 3200) => {
      const id = `toast_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
      setItems(prev => [...prev.slice(-2), { id, kind, message }]);
      window.setTimeout(() => dismiss(id), durationMs);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {createPortal(
        <div
          aria-live="polite"
          className="fixed top-3 inset-x-3 md:inset-x-auto md:top-16 md:right-4 z-[90] flex flex-col items-center md:items-end gap-2 pointer-events-none"
        >
          {items.map(item => {
            const styles: Record<ToastKind, string> = {
              success: 'bg-white border-emerald-200 text-slate-800 shadow-lg shadow-emerald-950/10',
              error: 'bg-white border-red-200 text-slate-800 shadow-lg shadow-red-950/10',
              warning: 'bg-white border-amber-200 text-slate-800 shadow-lg shadow-amber-950/10',
              info: 'bg-white border-blue-200 text-slate-800 shadow-lg shadow-blue-950/10',
            };
            const icons: Record<ToastKind, React.ReactNode> = {
              success: <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />,
              error: <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />,
              warning: <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />,
              info: <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />,
            };
            return (
              <div
                key={item.id}
                className={`animate-toast pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs leading-relaxed w-full max-w-sm ${styles[item.kind]}`}
              >
                {icons[item.kind]}
                <span className="flex-1 break-words">{item.message}</span>
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  aria-label="关闭提示"
                  className="p-0.5 rounded text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  );
};

interface ModalPortalProps extends React.HTMLAttributes<HTMLDivElement> {
  open: boolean;
  onClose?: () => void;
  closeDisabled?: boolean;
  zIndexClass?: string;
  children: React.ReactNode;
}

/** 统一挂载到 document.body 的顶层弹窗遮罩，兼容手机小屏内边距与安全区 */
export const ModalPortal: React.FC<ModalPortalProps> = ({
  open,
  onClose,
  closeDisabled = false,
  zIndexClass = 'z-[60]',
  className = '',
  children,
  onMouseDown,
  ...rest
}) => {
  useEffect(() => {
    if (!open || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !closeDisabled) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, closeDisabled]);

  if (!open) return null;

  return createPortal(
    <div
      {...rest}
      onMouseDown={e => {
        onMouseDown?.(e);
        if (e.target === e.currentTarget && onClose && !closeDisabled) {
          onClose();
        }
      }}
      className={`fixed inset-0 ${zIndexClass} bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-2.5 sm:p-4 overflow-y-auto ${className}`}
    >
      {children}
    </div>,
    document.body
  );
};

interface BottomSheetProps {
  open: boolean;
  title: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}

/** 移动端底部滑出抽屉（用于工作台选印章、骑缝配置、页码速跳等场景） */
export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  title,
  subtitle,
  headerRight,
  onClose,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[65] bg-slate-950/50 backdrop-blur-[2px] flex items-end justify-center"
    >
      <div className="animate-sheet bg-white rounded-t-2xl w-full max-w-lg max-h-[78dvh] flex flex-col shadow-2xl border-t border-slate-200/90 overflow-hidden">
        <div className="pt-2 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300/90" />
        </div>
        <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="font-semibold text-sm text-slate-900 truncate">{title}</h3>
            {subtitle && <p className="text-[11px] text-slate-500 truncate mt-0.5">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerRight}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭面板"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto thin-scrollbar p-4 pb-safe">{children}</div>
      </div>
    </div>,
    document.body
  );
};

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}) => {
  return (
    <ModalPortal open={open} onClose={onCancel} closeDisabled={loading} zIndexClass="z-[70]" className="items-center">
      <div className="animate-modal bg-white rounded-2xl max-w-sm w-full shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
        <div className="p-5 flex items-start gap-3.5">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              danger ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600'
            }`}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold text-sm text-slate-900">{title}</h3>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">{description}</p>
          </div>
        </div>
        <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-lg text-white text-xs font-medium shadow-sm transition disabled:opacity-50 ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </ModalPortal>
  );
};

interface ToggleSwitchProps {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
  size?: 'sm' | 'md';
}

export const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  checked,
  disabled = false,
  onChange,
  ariaLabel,
  size = 'md',
}) => {
  const track = size === 'sm' ? 'w-8 h-[18px]' : 'w-9 h-5';
  const knob = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const translate =
    size === 'sm' ? (checked ? 'translate-x-3.5' : 'translate-x-0.5') : checked ? 'translate-x-4' : 'translate-x-0.5';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex items-center shrink-0 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500/25 disabled:opacity-50 disabled:cursor-not-allowed ${track} ${
        checked ? 'bg-blue-600' : 'bg-slate-300'
      }`}
    >
      <span
        className={`inline-block rounded-full bg-white shadow-sm transform transition-transform ${knob} ${translate}`}
      />
    </button>
  );
};
