import { getSupabaseClient } from './supabaseClient';

export interface SupabaseRealtimeCallbacks {
  onOrderChange?: () => void;
  onTableChange?: () => void;
  onRiderAssignmentChange?: () => void;
  onPrintJobChange?: () => void;
}

/**
 * Subscribes to Supabase Realtime PostgreSQL changes when configured.
 * Automatically returns a safe cleanup function and never breaks when secrets are missing.
 */
export function subscribeSupabaseOperationalChanges(
  callbacks: SupabaseRealtimeCallbacks,
): () => void {
  const client = getSupabaseClient();
  if (!client) {
    return () => {};
  }

  const channel = client.channel('dera-operational-live');

  if (callbacks.onOrderChange) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'orders' },
      () => callbacks.onOrderChange?.(),
    );
  }
  if (callbacks.onTableChange) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'restaurant_tables' },
      () => callbacks.onTableChange?.(),
    );
  }
  if (callbacks.onRiderAssignmentChange) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'rider_assignments' },
      () => callbacks.onRiderAssignmentChange?.(),
    );
  }
  if (callbacks.onPrintJobChange) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'print_jobs' },
      () => callbacks.onPrintJobChange?.(),
    );
  }

  channel.subscribe();

  return () => {
    void client.removeChannel(channel).catch(() => {});
  };
}
