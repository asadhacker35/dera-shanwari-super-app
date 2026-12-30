import React, {lazy, Suspense} from 'react';
import type {PortalAiChatBotProps} from './PortalAiChatBot';

const PortalAiChatBotInner = lazy(() =>
  import('./PortalAiChatBot').then((m) => ({default: m.PortalAiChatBot})),
);

/**
 * Lazy-loaded wrapper around PortalAiChatBot so the ~228 KB AI chat chunk
 * is never downloaded until a user actually opens the AI Chat tab.
 */
export const PortalAiChatBot: React.FC<PortalAiChatBotProps> = (props) => (
  <Suspense
    fallback={
      <div className="flex items-center justify-center min-h-[240px] rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-8 text-xs font-medium text-[var(--ds-text-muted)]">
        Loading AI Chat...
      </div>
    }
  >
    <PortalAiChatBotInner {...props} />
  </Suspense>
);

export default PortalAiChatBot;
