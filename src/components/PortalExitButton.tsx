import React from 'react';
import {ArrowLeft} from 'lucide-react';

interface PortalExitButtonProps {
  onClick?: () => void;
  className?: string;
  compact?: boolean;
}

/**
 * Unified top-left glassmorphic Exit button for every Dera Shanwari staff portal
 * (Admin, Counter, Waiter, Rider, Kitchen). Always navigates directly to
 * Customer Website -> Staff Portal Settings.
 */
export const PortalExitButton: React.FC<PortalExitButtonProps> = ({
  onClick,
  className = '',
  compact = false,
}) => {
  if (!onClick) return null;
  return (
    <button
      type="button"
      data-testid="portal-exit-btn"
      onClick={onClick}
      aria-label="Exit to Customer Staff Portal Settings"
      title="Exit to Customer Staff Portal Settings"
      className={`ds-glass-btn inline-flex items-center justify-center gap-1.5 ${
        compact ? 'h-9 px-2.5 text-xs' : 'h-9 sm:h-10 px-3 text-xs sm:text-[13px]'
      } rounded-xl font-semibold whitespace-nowrap shrink-0 cursor-pointer text-[var(--ds-text)] hover:text-[var(--ds-accent-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)] transition-all active:scale-[0.97] ${className}`}
    >
      <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>Exit</span>
    </button>
  );
};
