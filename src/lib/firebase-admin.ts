import 'dotenv/config';
import { cert, initializeApp, getApps, getApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

function parseServiceAccountCert() {
  let raw = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').replace(/^\uFEFF/, '').trim();
  if (!raw) return null;
  if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
    const inner = raw.slice(1, -1).trim();
    if (inner.startsWith('{') || inner.startsWith('{\\"') || inner.startsWith('ew')) raw = inner;
  }
  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const first = JSON.parse(s) as unknown;
      const obj = typeof first === 'string' ? (JSON.parse(first) as unknown) : first;
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  let obj = tryParse(raw);
  if (!obj && raw.includes('\\"')) {
    obj = tryParse(raw.replace(/\\"/g, '"').replace(/\\\\n/g, '\\n'));
  }
  if (!obj && !raw.startsWith('{') && /^[A-Za-z0-9+/=_\-\s]+$/.test(raw) && raw.length > 80) {
    try {
      obj = tryParse(Buffer.from(raw.replace(/\s+/g, ''), 'base64').toString('utf8').trim());
    } catch {
      obj = null;
    }
  }
  const clientEmail = typeof obj?.client_email === 'string' ? obj.client_email : '';
  const privateKey = typeof obj?.private_key === 'string' ? obj.private_key.replace(/\\n/g, '\n') : '';
  if (!clientEmail || !privateKey || !privateKey.includes('BEGIN PRIVATE KEY')) return null;
  const projectId =
    typeof obj?.project_id === 'string' && obj.project_id ? obj.project_id : firebaseConfig.projectId;
  return cert({ projectId, clientEmail, privateKey });
}

function initAdminApp(): App {
  if (getApps().length) {
    return getApp();
  }
  const credential = parseServiceAccountCert();
  if (credential) {
    return initializeApp({
      credential,
      projectId: firebaseConfig.projectId,
    });
  }
  return initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminApp = initAdminApp();

export const adminAuth = getAuth(adminApp);
