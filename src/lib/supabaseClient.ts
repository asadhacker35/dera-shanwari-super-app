import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { auth } from '../firebase';

const supabaseUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabasePublishableKey = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();

export function isSupabaseClientConfigured(): boolean {
  return Boolean(supabaseUrl && supabasePublishableKey);
}

let cachedClient: SupabaseClient | null = null;

/**
 * Browser-safe Supabase client using ONLY the publishable key.
 * Uses Firebase Auth ID tokens (Third-Party Auth) — never uses Supabase Auth for Google Sign-In.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseClientConfigured()) return null;
  if (cachedClient) return cachedClient;
  cachedClient = createClient(supabaseUrl, supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    accessToken: async () => {
      try {
        await auth.authStateReady();
        if (!auth.currentUser) return null;
        return await auth.currentUser.getIdToken();
      } catch {
        return null;
      }
    },
  });
  return cachedClient;
}
