import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import {
  DS_SPRING_SNAPPY,
  drawerPanelBottom,
  drawerPanelLeft,
  drawerPanelRight,
  modalOverlay,
  modalPanel,
} from './motionVariants';
import { AnimatedButton, IconButton } from './PremiumPrimitives';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-lg',
  children,
  footer,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={title || 'Dialog'}
        >
          <motion.div
            variants={modalOverlay}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={onClose}
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
          />
          <motion.div
            variants={modalPanel}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={`relative z-10 w-full ${maxWidthClass} max-h-[90vh] flex flex-col rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] shadow-2xl overflow-hidden`}
          >
            {(title || subtitle) && (
              <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--ds-border)] shrink-0">
                <div className="min-w-0">
                  {title && <h2 className="text-lg font-extrabold truncate">{title}</h2>}
                  {subtitle && <p className="mt-0.5 text-xs text-[var(--ds-text-muted)]">{subtitle}</p>}
                </div>
                <IconButton ariaLabel="Close dialog" variant="ghost" size="sm" onClick={onClose}>
                  <X className="w-4 h-4" aria-hidden="true" />
                </IconButton>
              </div>
            )}
            <div className="p-5 overflow-y-auto flex-1">{children}</div>
            {footer && (
              <div className="px-5 py-3.5 border-t border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] flex items-center justify-end gap-2 shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  side?: 'right' | 'left' | 'bottom';
  children: React.ReactNode;
  footer?: React.ReactNode;
  widthClass?: string;
}

export const Drawer: React.FC<DrawerProps> = ({
  open,
  onClose,
  title,
  side = 'right',
  children,
  footer,
  widthClass = 'max-w-md',
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const variants =
    side === 'left' ? drawerPanelLeft : side === 'bottom' ? drawerPanelBottom : drawerPanelRight;
  const containerClass =
    side === 'bottom'
      ? 'items-end justify-center'
      : side === 'left'
      ? 'items-stretch justify-start'
      : 'items-stretch justify-end';
  const panelClass =
    side === 'bottom'
      ? 'w-full max-w-2xl max-h-[88vh] rounded-t-3xl border-t'
      : `w-full ${widthClass} h-full border-s`;

  return (
    <AnimatePresence>
      {open && (
        <div
          className={`fixed inset-0 z-50 flex ${containerClass}`}
          role="dialog"
          aria-modal="true"
          aria-label={title || 'Panel'}
        >
          <motion.div
            variants={modalOverlay}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={onClose}
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
          />
          <motion.div
            variants={variants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={`relative z-10 flex flex-col border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] shadow-2xl overflow-hidden ${panelClass}`}
          >
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[var(--ds-border)] shrink-0">
              <h2 className="text-base font-extrabold truncate">{title || ''}</h2>
              <IconButton ariaLabel="Close panel" variant="ghost" size="sm" onClick={onClose}>
                <X className="w-4 h-4" aria-hidden="true" />
              </IconButton>
            </div>
            <div className="p-5 overflow-y-auto flex-1">{children}</div>
            {footer && (
              <div className="px-5 py-3.5 border-t border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export interface ToastProps {
  open: boolean;
  message: string;
  tone?: 'success' | 'error' | 'warning' | 'info';
  onDismiss?: () => void;
}

export const Toast: React.FC<ToastProps> = ({ open, message, tone = 'info', onDismiss }) => {
  const toneStyles: Record<NonNullable<ToastProps['tone']>, { cls: string; icon: React.ReactNode }> = {
    success: {
      cls: 'bg-[var(--ds-success)] text-white border-transparent',
      icon: <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />,
    },
    error: {
      cls: 'bg-[var(--ds-danger)] text-white border-transparent',
      icon: <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />,
    },
    warning: {
      cls: 'bg-[var(--ds-warning)] text-white border-transparent',
      icon: <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />,
    },
    info: {
      cls: 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-transparent',
      icon: <Info className="w-4 h-4 shrink-0" aria-hidden="true" />,
    },
  };
  const cfg = toneStyles[tone];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: 18, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.96 }}
          transition={DS_SPRING_SNAPPY}
          className={`fixed bottom-20 sm:bottom-6 start-1/2 -translate-x-1/2 z-[70] max-w-[92vw] sm:max-w-md px-4 py-3 rounded-xl border shadow-xl flex items-center gap-2.5 text-sm font-bold ${cfg.cls}`}
        >
          {cfg.icon}
          <span className="truncate">{message}</span>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss notification"
              className="ms-1 p-1 rounded-md hover:bg-black/15 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export interface ConfirmationDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
}) => (
  <Modal
    open={open}
    onClose={onCancel}
    title={title}
    maxWidthClass="max-w-sm"
    footer={
      <>
        <AnimatedButton variant="secondary" size="md" onClick={onCancel} disabled={loading}>
          {cancelLabel}
        </AnimatedButton>
        <AnimatedButton
          variant={destructive ? 'danger' : 'accent'}
          size="md"
          loading={loading}
          onClick={onConfirm}
        >
          {confirmLabel}
        </AnimatedButton>
      </>
    }
  >
    <p className="text-sm text-[var(--ds-text-muted)] leading-relaxed">{message}</p>
  </Modal>
);

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: number;
}

export interface BottomNavigationProps {
  items: NavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  layoutId?: string;
  className?: string;
}

export const BottomNavigation: React.FC<BottomNavigationProps> = ({
  items,
  activeId,
  onSelect,
  layoutId = 'ds-bottom-nav-indicator',
  className = '',
}) => (
  <nav
    aria-label="Primary navigation"
    className={`fixed bottom-0 inset-x-0 z-40 border-t border-[var(--ds-border)] bg-[var(--ds-surface)]/95 backdrop-blur-md px-2 py-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] ${className}`}
  >
    <div className="max-w-xl mx-auto flex items-center justify-around gap-1">
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            aria-current={active ? 'page' : undefined}
            className={`relative flex-1 min-h-[48px] px-2 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors ds-focus-ring cursor-pointer ${
              active ? 'text-[var(--ds-accent-text)]' : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={DS_SPRING_SNAPPY}
                className="absolute inset-0 rounded-xl bg-[var(--ds-accent-soft)]"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10 inline-flex">
              {item.icon}
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="absolute -top-1.5 -end-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-[10px] font-extrabold flex items-center justify-center tabular-nums">
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              )}
            </span>
            <span className="relative z-10 truncate max-w-full">{item.label}</span>
          </button>
        );
      })}
    </div>
  </nav>
);

export interface SidebarNavigationProps {
  items: NavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  collapsed?: boolean;
  layoutId?: string;
  className?: string;
}

export const SidebarNavigation: React.FC<SidebarNavigationProps> = ({
  items,
  activeId,
  onSelect,
  collapsed = false,
  layoutId = 'ds-sidebar-active',
  className = '',
}) => (
  <nav aria-label="Sidebar navigation" className={`space-y-1 ${className}`}>
    {items.map((item) => {
      const active = item.id === activeId;
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelect(item.id)}
          aria-current={active ? 'page' : undefined}
          title={collapsed ? item.label : undefined}
          className={`relative w-full min-h-[44px] px-3 rounded-xl flex items-center ${
            collapsed ? 'justify-center' : 'justify-between gap-2.5'
          } text-sm font-bold transition-colors ds-focus-ring cursor-pointer ${
            active
              ? 'text-[var(--ds-accent-ink)]'
              : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] hover:bg-[var(--ds-surface-2)]'
          }`}
        >
          {active && (
            <motion.span
              layoutId={layoutId}
              transition={DS_SPRING_SNAPPY}
              className="absolute inset-0 rounded-xl bg-[var(--ds-accent)]"
              aria-hidden="true"
            />
          )}
          <span className="relative z-10 flex items-center gap-2.5 min-w-0">
            <span className="shrink-0">{item.icon}</span>
            {!collapsed && <span className="truncate">{item.label}</span>}
          </span>
          {!collapsed && typeof item.badge === 'number' && item.badge > 0 && (
            <span
              className={`relative z-10 min-w-[22px] h-5 px-1.5 rounded-full text-[11px] font-extrabold flex items-center justify-center tabular-nums ${
                active ? 'bg-black/20 text-white' : 'bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)]'
              }`}
            >
              {item.badge > 99 ? '99+' : item.badge}
            </span>
          )}
        </button>
      );
    })}
  </nav>
);
