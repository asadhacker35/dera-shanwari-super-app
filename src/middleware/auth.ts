import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { adminAuth } from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

let authTestVerifier: ((token: string) => Promise<DecodedIdToken | null>) | null = null;

export function __setAuthMiddlewareTestVerifier(
  fn: ((token: string) => Promise<DecodedIdToken | null>) | null,
): void {
  authTestVerifier = fn;
}

async function verifyTokenWithIdentityToolkit(token: string): Promise<DecodedIdToken> {
  const apiKey = String((firebaseConfig as { apiKey?: string }).apiKey || '').trim();
  if (!apiKey) {
    throw new Error('Unauthorized: Missing Firebase API key configuration');
  }
  const resp = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }),
    },
  );
  if (!resp.ok) {
    throw new Error('Unauthorized: Invalid or expired Firebase session');
  }
  const data = (await resp.json()) as {
    users?: Array<{
      localId?: string;
      email?: string;
      emailVerified?: boolean;
      displayName?: string;
      photoUrl?: string;
      customAttributes?: string;
    }>;
  };
  const rawUser = data.users?.[0];
  if (!rawUser?.localId) {
    throw new Error('Unauthorized: Invalid Firebase user');
  }
  let customClaims: Record<string, unknown> = {};
  if (typeof rawUser.customAttributes === 'string' && rawUser.customAttributes.trim()) {
    try {
      const parsed = JSON.parse(rawUser.customAttributes) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') customClaims = parsed;
    } catch {
      // ignore malformed customAttributes
    }
  }
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    ...customClaims,
    aud: firebaseConfig.projectId,
    auth_time: nowSec,
    exp: nowSec + 3600,
    firebase: { identities: {}, sign_in_provider: 'custom' },
    iat: nowSec,
    iss: `https://securetoken.google.com/${firebaseConfig.projectId}`,
    sub: rawUser.localId,
    uid: rawUser.localId,
    email: rawUser.email,
    email_verified: rawUser.emailVerified === true,
    name: rawUser.displayName,
    picture: rawUser.photoUrl,
  } as DecodedIdToken;
}

async function verifyTokenInternal(token: string): Promise<DecodedIdToken> {
  if (authTestVerifier) {
    const mocked = await authTestVerifier(token);
    if (!mocked) {
      throw new Error('Unauthorized: Test token rejected');
    }
    return mocked;
  }
  try {
    return await adminAuth.verifyIdToken(token);
  } catch {
    return verifyTokenWithIdentityToolkit(token);
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    const decoded = await verifyTokenInternal(token);
    // Cyber audit 29 Dec: unverified email par owner/staff pehchan kabhi
    // nahi. Koi bhi owner email se unverified account bana kar Admin ban
    // sakta tha, is liye email sirf verified ho tab hi aage jayega.
    // Customer ka uid wala haq waisa hi rahega.
    if (decoded.email && decoded.email_verified !== true) {
      decoded.email = undefined;
    }
    req.user = decoded;
    next();
    return;
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
    return;
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) {
      try {
        req.user = await verifyTokenInternal(token);
      } catch {
        // Leave req.user undefined for anonymous/public callers
      }
    }
  }
  next();
};
