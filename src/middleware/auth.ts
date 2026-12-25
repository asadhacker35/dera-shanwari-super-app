import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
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

async function verifyTokenInternal(token: string): Promise<DecodedIdToken> {
  if (authTestVerifier) {
    const mocked = await authTestVerifier(token);
    if (!mocked) {
      throw new Error('Unauthorized: Test token rejected');
    }
    return mocked;
  }
  return adminAuth.verifyIdToken(token);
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
    req.user = await verifyTokenInternal(token);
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
