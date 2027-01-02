import {signInWithCustomToken} from 'firebase/auth';
import {auth} from '../firebase';
import {apiUrl} from './apiClient';

export type StaffPasswordPortal = 'counter' | 'waiter' | 'rider' | 'kitchen';

export interface StaffLoginResponse {
  ok: boolean;
  customToken?: string;
  code?: string;
  staff?: {
    email: string;
    name: string;
    phone: string;
    role: string;
    roles: string[];
    uid: string;
  };
  error?: string;
}

/**
 * Signs a staff member into the isolated portal Firebase Auth instance
 * using an Admin-created custom Gmail + Password credential.
 * Multiple devices and separate tabs can sign in simultaneously without conflict.
 */
export const STAFF_AUTH_REFRESH_EVENT = 'dera-staff-auth-refresh';

export async function signInStaffWithPassword(params: {
  email: string;
  password: string;
  portal: StaffPasswordPortal;
}): Promise<{ok: true; staff: NonNullable<StaffLoginResponse['staff']>} | {ok: false; error: string}> {
  const email = params.email.trim().toLowerCase();
  const password = params.password;
  if (!email || !password) {
    return {ok: false, error: 'Please enter both Gmail and password.'};
  }

  try {
    const resp = await fetch(apiUrl('/api/auth/staff-login'), {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email, password, portal: params.portal}),
    });
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        error:
          resp.status === 404
            ? 'Login server is not connected on this link. Please open the app link provided by Admin.'
            : `Login server returned an unexpected response (HTTP ${resp.status}). Please retry in a moment.`,
      };
    }
    const data = (await resp.json().catch(() => ({}))) as StaffLoginResponse;
    if (!resp.ok || !data.ok || !data.customToken || !data.staff) {
      return {
        ok: false,
        error: data.error || 'Invalid Gmail or password. Please check with Admin.',
      };
    }

    const credential = await signInWithCustomToken(auth, data.customToken);
    try {
      await credential.user.reload();
    } catch {
      // ignore transient reload failure; custom token session is already established
    }
    try {
      await credential.user.getIdToken(true);
    } catch {
      // ignore transient token refresh failure
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(STAFF_AUTH_REFRESH_EVENT, {detail: {staff: data.staff, portal: params.portal}}),
      );
    }
    return {ok: true, staff: data.staff};
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to sign in right now. Please try again.',
    };
  }
}
