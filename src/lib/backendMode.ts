/**
 * Backend Mode Controller — ordering ka aik sach (ORDERING-TRUTH.md).
 * Login aur menu catalog Firebase par hai. Chal raha order, table, print aur
 * payment record ka asal malik Supabase operational database hai jab server
 * configured ho, Firestore order copy sirf mirror hai.
 */

export type BackendProvider = 'firebase';

export function getActiveBackendProvider(): BackendProvider {
  return 'firebase';
}

export function getOperationalBackendConfigError(): string | null {
  return null;
}

export function isFirebaseActive(): boolean {
  return true;
}
