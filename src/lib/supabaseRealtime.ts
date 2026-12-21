import type {RealtimeChannel, RealtimePostgresChangesPayload} from '@supabase/supabase-js';
import {getSupabaseBrowserClient} from './supabaseClient';

export type RealtimeTableName =
  | 'orders'
  | 'order_items'
  | 'dining_tables'
  | 'restaurant_tables'
  | 'table_sessions'
  | 'payments'
  | 'rider_assignments'
  | 'riders'
  | 'public_order_tracking'
  | 'notifications'
  | 'print_jobs'
  | 'menu_items'
  | 'menu_categories'
  | 'daily_offers'
  | 'staff_access'
  | 'restaurant_settings'
  | 'khata_transactions'
  | 'inventory_items';

export interface PortalRealtimeHandlers {
  channelName: string;
  tables: RealtimeTableName[];
  onTableChange: (
    table: RealtimeTableName,
    eventType: 'INSERT' | 'UPDATE' | 'DELETE',
    record: Record<string, unknown>,
  ) => void;
  onStatusChange?: (status: string) => void;
  onReconnect?: () => void;
}

/**
 * Pure deduplication helper — prevents duplicate UI refreshes when multiple
 * postgres_changes events fire for the same row revision within a short window.
 */
export class RealtimeEventDeduplicator {
  private seen = new Map<string, number>();
  private readonly ttlMs: number;

  constructor(ttlMs = 4000) {
    this.ttlMs = ttlMs;
  }

  shouldProcess(
    table: string,
    eventType: string,
    record: Record<string, unknown>,
    nowMs = Date.now(),
  ): boolean {
    const id = String(record.id || record.table_id || record.external_id || '');
    const rev = String(record.order_revision ?? record.updated_at ?? '');
    const key = `${table}:${eventType}:${id}:${rev}`;

    // Periodic prune to keep memory bounded
    if (this.seen.size > 400) {
      for (const [k, ts] of this.seen.entries()) {
        if (nowMs - ts > this.ttlMs) this.seen.delete(k);
      }
    }

    const prev = this.seen.get(key);
    if (prev !== undefined && nowMs - prev < this.ttlMs) {
      return false;
    }
    this.seen.set(key, nowMs);
    return true;
  }
}

/**
 * Subscribes a portal (Admin, Counter, Waiter, Rider, Customer) to Supabase Realtime
 * postgres_changes with automatic deduplication and safe teardown.
 */
export function subscribePortalRealtime(handlers: PortalRealtimeHandlers): () => void {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return () => {};

  const deduper = new RealtimeEventDeduplicator(3000);
  let channel: RealtimeChannel = supabase.channel(handlers.channelName);
  let needsReconnectSync = false;

  for (const table of handlers.tables) {
    channel = channel.on(
      'postgres_changes',
      {event: '*', schema: 'public', table},
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        const record =
          (payload.eventType === 'DELETE'
            ? (payload.old as Record<string, unknown>)
            : (payload.new as Record<string, unknown>)) || {};

        if (!deduper.shouldProcess(table, payload.eventType, record)) {
          return;
        }
        console.info(`[RealtimeSync] Event ${payload.eventType} on public.${table}`);
        handlers.onTableChange(table, payload.eventType, record);
      },
    );
  }

  channel.subscribe((status) => {
    console.info(`[RealtimeSync] Channel ${handlers.channelName} status: ${status}`);
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      needsReconnectSync = true;
    } else if (status === 'SUBSCRIBED' && needsReconnectSync) {
      needsReconnectSync = false;
      console.info(`[RealtimeSync] Reconnected ${handlers.channelName} — requesting fresh DB sync.`);
      handlers.onReconnect?.();
    }
    handlers.onStatusChange?.(status);
  });

  return () => {
    supabase.removeChannel(channel);
  };
}
