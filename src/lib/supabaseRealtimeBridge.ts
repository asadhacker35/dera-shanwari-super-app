import { ensureSupabaseClient } from './supabaseClient';

export interface SupabaseRealtimeCallbacks {
  onOrderChange?: () => void;
  onOrderItemChange?: () => void;
  onTableChange?: () => void;
  onRiderAssignmentChange?: () => void;
  onDeliveryRecordChange?: () => void;
  onPrintJobChange?: () => void;
  onNotificationChange?: () => void;
  onStatusChange?: (status: string) => void;
  debounceMs?: number;
}

/**
 * Subscribes to Supabase Realtime PostgreSQL changes when configured.
 * Includes duplicate-event coalescing/deduplication and honest connection status reporting.
 * Safely returns a no-op cleanup function when Supabase browser credentials are not configured.
 */
export function subscribeSupabaseOperationalChanges(
  callbacks: SupabaseRealtimeCallbacks,
): () => void {
  const debounceMs = Math.max(50, Math.min(2000, callbacks.debounceMs ?? 180));
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const recentEventFingerprints = new Map<string, number>();
  let disposed = false;
  let activeChannel: ReturnType<NonNullable<Awaited<ReturnType<typeof ensureSupabaseClient>>>['channel']> | null = null;
  let activeClient: Awaited<ReturnType<typeof ensureSupabaseClient>> = null;

  const scheduleDeduplicated = (
    bucket: string,
    payload: { eventType?: string; commit_timestamp?: string; new?: Record<string, unknown>; old?: Record<string, unknown> },
    handler?: () => void,
  ) => {
    if (!handler || disposed) return;
    const recordId = String(payload?.new?.id || payload?.old?.id || '');
    const fingerprint = `${bucket}:${payload?.eventType || '*'}:${recordId}:${payload?.commit_timestamp || ''}`;
    const now = Date.now();
    const prevSeen = recentEventFingerprints.get(fingerprint);
    if (prevSeen && now - prevSeen < 1500) {
      return;
    }
    recentEventFingerprints.set(fingerprint, now);
    if (recentEventFingerprints.size > 200) {
      for (const [k, ts] of recentEventFingerprints.entries()) {
        if (now - ts > 10_000) recentEventFingerprints.delete(k);
      }
    }

    const existing = timers.get(bucket);
    if (existing) clearTimeout(existing);
    timers.set(
      bucket,
      setTimeout(() => {
        timers.delete(bucket);
        if (!disposed) handler();
      }, debounceMs),
    );
  };

  void ensureSupabaseClient().then((client) => {
    if (disposed) return;
    if (!client) {
      callbacks.onStatusChange?.('UNCONFIGURED');
      return;
    }
    activeClient = client;
    const channelName = `dera-operational-live-${Math.random().toString(36).slice(2, 8)}`;
    const channel = client.channel(channelName);
    activeChannel = channel;

    if (callbacks.onOrderChange) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        (payload) => scheduleDeduplicated('orders', payload as Record<string, unknown>, callbacks.onOrderChange),
      );
    }
    if (callbacks.onOrderItemChange) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'order_items' },
        (payload) => scheduleDeduplicated('order_items', payload as Record<string, unknown>, callbacks.onOrderItemChange),
      );
    }
    if (callbacks.onTableChange) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'restaurant_tables' },
        (payload) => scheduleDeduplicated('restaurant_tables', payload as Record<string, unknown>, callbacks.onTableChange),
      );
    }
    if (callbacks.onRiderAssignmentChange) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rider_assignments' },
        (payload) =>
          scheduleDeduplicated('rider_assignments', payload as Record<string, unknown>, callbacks.onRiderAssignmentChange),
      );
    }
    if (callbacks.onDeliveryRecordChange) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'delivery_records' },
        (payload) =>
          scheduleDeduplicated('delivery_records', payload as Record<string, unknown>, callbacks.onDeliveryRecordChange),
      );
    }
    if (callbacks.onPrintJobChange) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'print_jobs' },
        (payload) => scheduleDeduplicated('print_jobs', payload as Record<string, unknown>, callbacks.onPrintJobChange),
      );
    }
    if (callbacks.onNotificationChange) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications' },
        (payload) =>
          scheduleDeduplicated('notifications', payload as Record<string, unknown>, callbacks.onNotificationChange),
      );
    }

    channel.subscribe((status) => {
      if (!disposed) {
        callbacks.onStatusChange?.(String(status));
      }
    });
  });

  return () => {
    disposed = true;
    for (const timer of timers.values()) {
      clearTimeout(timer);
    }
    timers.clear();
    recentEventFingerprints.clear();
    if (activeClient && activeChannel) {
      void activeClient.removeChannel(activeChannel).catch(() => {});
    }
  };
}
