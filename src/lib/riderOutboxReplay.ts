import type {DurableOutboxItem} from './offlineOutbox';

/**
 * Rider offline replay ka qanoon (Team 5, 29 Dec 2026).
 * Pehle flush sirf riderAssignments chalata tha, orders, notifications aur
 * riders wale item baghair likhe delete ho jate thay. Ab har queued item
 * apni asal collection mein poora payload ke saath replay hota hai, aur
 * na-maloom collection delete nahi hoti, error ban kar queue mein rehti hai.
 */
export const RIDER_REPLAY_COLLECTIONS = [
  'riderAssignments',
  'orders',
  'publicOrderTracking',
  'notifications',
  'riders',
] as const;

export function planRiderOutboxReplay(
  items: readonly DurableOutboxItem[],
  ownerUid: string,
  options: {nowMs?: number; forceRetry?: boolean; includeDeadLetter?: boolean} = {},
): {
  ready: DurableOutboxItem[];
  skippedDeadLetter: number;
  skippedOtherUser: number;
  skippedBackoff: number;
} {
  const nowMs = options.nowMs ?? Date.now();
  const ready: DurableOutboxItem[] = [];
  let skippedDeadLetter = 0;
  let skippedOtherUser = 0;
  let skippedBackoff = 0;
  for (const item of items) {
    // Shared phone: doosre rider ki op is rider ke naam par kabhi na jaye.
    if (item.userId && item.userId !== ownerUid) {
      skippedOtherUser += 1;
      continue;
    }
    if (item.syncState === 'dead_letter' && !options.includeDeadLetter) {
      skippedDeadLetter += 1;
      continue;
    }
    if (!options.forceRetry && item.nextRetryAt && Date.parse(item.nextRetryAt) > nowMs) {
      skippedBackoff += 1;
      continue;
    }
    ready.push(item);
  }
  return {ready, skippedDeadLetter, skippedOtherUser, skippedBackoff};
}

export function riderReplayWrite(item: DurableOutboxItem): {
  collectionName: string;
  entityId: string;
  payload: Record<string, unknown>;
} {
  if (!(RIDER_REPLAY_COLLECTIONS as readonly string[]).includes(item.collectionName)) {
    throw new Error(`Rider sync: unknown collection ${item.collectionName}, record queue mein mehfooz hai.`);
  }
  if (!item.entityId || !item.payload || typeof item.payload !== 'object') {
    throw new Error('Rider sync: adhoora record, queue mein mehfooz hai.');
  }
  // Poora payload jata hai: cash field, failureReason, order status sab.
  // Merge write hai, dobara replay duplicate nahi banata.
  return {
    collectionName: item.collectionName,
    entityId: item.entityId,
    payload: {...item.payload},
  };
}
