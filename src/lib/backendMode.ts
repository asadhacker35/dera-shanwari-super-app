/**
 * Backend Mode Controller — Pure Firebase Cloud Firestore Production Architecture.
 *
 * All five portals (Customer, Admin, Counter, Waiter, Rider) run exclusively on
 * Firebase Authentication and Cloud Firestore.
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
