import {signInWithCustomToken} from 'firebase/auth';
import {auth} from '../firebase';

export type StaffPasswordPortal = 'counter' | 'waiter' | 'rider' | 'kitchen';

export interface StaffLoginResponse {
  ok: boolean;
  customToken?: string;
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
    const resp = await fetch('/api/auth/staff-login', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email, password, portal: params.portal}),
    });
    const data = (await resp.json().catch(() => ({}))) as StaffLoginResponse;
    if (!resp.ok || !data.ok || !data.customToken || !data.staff) {
      return {
        ok: false,
        error: data.error || 'Invalid Gmail or password. Please check with Admin.',
      };
    }

    await signInWithCustomToken(auth, data.customToken);
    return {ok: true, staff: data.staff};
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to sign in right now. Please try again.',
    };
  }
}
