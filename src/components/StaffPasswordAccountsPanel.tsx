import React, {useCallback, useEffect, useState} from 'react';
import {
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {auth} from '../firebase';
import {apiUrl} from '../lib/apiClient';
import {formatKarachiTime} from '../lib/format';
import type {StaffRoleOption} from '../types';

export interface StaffCredentialSummary {
  emailKey: string;
  email: string;
  name: string;
  phone: string;
  role: string;
  roles: string[];
  active: boolean;
  status: 'active' | 'suspended' | 'revoked';
  uid: string;
  notes: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string;
  lastForceLogoutAt?: string;
  activeSessions?: {
    id: string;
    portal: string;
    deviceLabel: string;
    ipHint: string;
    loggedInAt: string;
  }[];
  hasPassword: boolean;
  hasViewablePassword?: boolean;
}

const ROLE_CHOICES: {value: StaffRoleOption; label: string}[] = [
  {value: 'counter', label: 'Counter / POS'},
  {value: 'kitchen', label: 'Kitchen'},
  {value: 'waiter', label: 'Waiter'},
  {value: 'rider', label: 'Rider'},
  {value: 'manager', label: 'Manager'},
  {value: 'cashier', label: 'Cashier'},
  {value: 'accountant', label: 'Accountant'},
];

function generateStrongPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#';
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

async function getOwnerBearerHeader(): Promise<Record<string, string>> {
  const current = auth.currentUser;
  if (!current) throw new Error('Please sign in with your Admin Google account first.');
  const token = await current.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export const StaffPasswordAccountsPanel: React.FC<{
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  onOpenDirectoryTab?: () => void;
}> = ({onToast, onOpenDirectoryTab}) => {
  const [accounts, setAccounts] = useState<StaffCredentialSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');

  // Form state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(true);
  const [roles, setRoles] = useState<StaffRoleOption[]>(['counter']);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Per-account UI states
  const [vaultPersistent, setVaultPersistent] = useState<boolean>(true);
  const [serviceAccountConfigured, setServiceAccountConfigured] = useState<boolean>(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editRoles, setEditRoles] = useState<StaffRoleOption[]>(['counter']);
  const [editPassword, setEditPassword] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(true);
  const [revealingKey, setRevealingKey] = useState<string | null>(null);
  const [revealedPasswords, setRevealedPasswords] = useState<
    Record<string, {available: boolean; password?: string; reason?: string; visible: boolean}>
  >({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [lastCreatedShare, setLastCreatedShare] = useState<{
    email: string;
    password: string;
    roles: string[];
  } | null>(null);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError('');
    setErrorCode('');
    try {
      const headers = await getOwnerBearerHeader();
      const resp = await fetch(apiUrl('/api/admin/staff-credentials'), {headers});
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        accounts?: StaffCredentialSummary[];
        vaultPersistent?: boolean;
        serviceAccountConfigured?: boolean;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        if (data.code) setErrorCode(data.code);
        throw new Error(data.error || 'Unable to load password login accounts.');
      }
      setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
      if (typeof data.vaultPersistent === 'boolean') {
        setVaultPersistent(data.vaultPersistent);
      }
      if (typeof data.serviceAccountConfigured === 'boolean') {
        setServiceAccountConfigured(data.serviceAccountConfigured);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load staff accounts.';
      if (/PERMISSION_DENIED|Missing or insufficient permissions/i.test(msg)) {
        setErrorCode('SERVER_IAM_PERMISSION_DENIED');
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const toggleRole = (role: StaffRoleOption) => {
    setRoles((prev) => {
      if (prev.includes(role)) {
        return prev.length === 1 ? prev : prev.filter((r) => r !== role);
      }
      return [...prev, role];
    });
  };

  const copyText = async (text: string, key: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onToast('success', message);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      onToast('warning', 'Copy manually from the highlighted box.');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      onToast('warning', 'Gmail and password are both required.');
      return;
    }
    if (password.length < 6) {
      onToast('warning', 'Password must be at least 6 characters.');
      return;
    }
    setSaving(true);
    try {
      const headers = await getOwnerBearerHeader();
      const resp = await fetch(apiUrl('/api/admin/staff-credentials'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: name.trim(),
          email: cleanEmail,
          phone: phone.trim(),
          password,
          roles,
          notes: notes.trim(),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        account?: StaffCredentialSummary;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Failed to create staff password account.');
      }
      setLastCreatedShare({email: cleanEmail, password, roles: [...roles]});
      onToast('success', `Password login ready for ${cleanEmail}. Copy & share with staff.`);
      setName('');
      setEmail('');
      setPhone('');
      setPassword('');
      setNotes('');
      setRoles(['counter']);
      await loadAccounts();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save staff account.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusToggle = async (acc: StaffCredentialSummary) => {
    const nextStatus = acc.active ? 'suspended' : 'active';
    setBusyKey(acc.emailKey);
    try {
      const headers = await getOwnerBearerHeader();
      const resp = await fetch(apiUrl(`/api/admin/staff-credentials/${encodeURIComponent(acc.emailKey)}`), {
        method: 'PATCH',
        headers,
        body: JSON.stringify({status: nextStatus}),
      });
      const data = (await resp.json().catch(() => ({}))) as {ok?: boolean; error?: string};
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Update failed.');
      onToast('success', `${acc.email} is now ${nextStatus}.`);
      await loadAccounts();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusyKey(null);
    }
  };

  const openEditPanel = (acc: StaffCredentialSummary) => {
    if (editTarget === acc.emailKey) {
      setEditTarget(null);
      return;
    }
    setEditTarget(acc.emailKey);
    setEditName(acc.name || '');
    setEditPhone(acc.phone || '');
    setEditNotes(acc.notes || '');
    const validRoles = acc.roles.filter((r): r is StaffRoleOption =>
      ROLE_CHOICES.some((c) => c.value === r),
    );
    setEditRoles(validRoles.length > 0 ? validRoles : ['counter']);
    setEditPassword('');
    setShowEditPassword(true);
  };

  const toggleEditRole = (role: StaffRoleOption) => {
    setEditRoles((prev) => {
      if (prev.includes(role)) {
        return prev.length === 1 ? prev : prev.filter((r) => r !== role);
      }
      return [...prev, role];
    });
  };

  const handleSaveEdit = async (acc: StaffCredentialSummary) => {
    const trimmedName = editName.trim();
    if (!trimmedName) {
      onToast('warning', 'Staff name cannot be empty.');
      return;
    }
    if (editPassword.length > 0 && editPassword.length < 6) {
      onToast('warning', 'New password must be at least 6 characters.');
      return;
    }
    setBusyKey(acc.emailKey);
    try {
      const headers = await getOwnerBearerHeader();
      const body: Record<string, unknown> = {
        name: trimmedName,
        phone: editPhone.trim(),
        notes: editNotes.trim(),
        roles: editRoles,
      };
      if (editPassword.length > 0) {
        body.password = editPassword;
      }
      const resp = await fetch(apiUrl(`/api/admin/staff-credentials/${encodeURIComponent(acc.emailKey)}`), {
        method: 'PATCH',
        headers,
        body: JSON.stringify(body),
      });
      const data = (await resp.json().catch(() => ({}))) as {ok?: boolean; error?: string};
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Failed to save changes.');
      if (editPassword.length > 0) {
        setLastCreatedShare({email: acc.email, password: editPassword, roles: [...editRoles]});
        setRevealedPasswords((prev) => ({
          ...prev,
          [acc.emailKey]: {available: true, password: editPassword, visible: true},
        }));
      }
      setEditTarget(null);
      setEditPassword('');
      onToast(
        'success',
        editPassword.length > 0
          ? `Updated profile & password for ${acc.email}.`
          : `Updated profile details for ${acc.email}.`,
      );
      await loadAccounts();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update staff account.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevealPassword = async (acc: StaffCredentialSummary) => {
    const existing = revealedPasswords[acc.emailKey];
    if (existing && existing.available && existing.password) {
      setRevealedPasswords((prev) => ({
        ...prev,
        [acc.emailKey]: {...existing, visible: !existing.visible},
      }));
      return;
    }
    if (existing && !existing.available) {
      setRevealedPasswords((prev) => {
        const next = {...prev};
        delete next[acc.emailKey];
        return next;
      });
      return;
    }
    setRevealingKey(acc.emailKey);
    try {
      const headers = await getOwnerBearerHeader();
      const resp = await fetch(
        apiUrl(`/api/admin/staff-credentials/${encodeURIComponent(acc.emailKey)}/password`),
        {headers, cache: 'no-store'},
      );
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        available?: boolean;
        password?: string;
        reason?: string;
        vaultPersistent?: boolean;
        error?: string;
      };
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Unable to view password.');
      if (typeof data.vaultPersistent === 'boolean') setVaultPersistent(data.vaultPersistent);
      if (data.available && data.password) {
        setRevealedPasswords((prev) => ({
          ...prev,
          [acc.emailKey]: {available: true, password: data.password, visible: true},
        }));
      } else {
        setRevealedPasswords((prev) => ({
          ...prev,
          [acc.emailKey]: {
            available: false,
            reason: data.reason || 'Password unavailable — set a new one via Edit.',
            visible: true,
          },
        }));
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to reveal password.');
    } finally {
      setRevealingKey(null);
    }
  };

  const handleForceLogout = async (acc: StaffCredentialSummary) => {
    setBusyKey(acc.emailKey);
    try {
      const headers = await getOwnerBearerHeader();
      const resp = await fetch(
        apiUrl(`/api/admin/staff-credentials/${encodeURIComponent(acc.emailKey)}/force-logout`),
        {method: 'POST', headers},
      );
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        tokensRevoked?: boolean;
        error?: string;
      };
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Force logout failed.');
      onToast(
        'success',
        data.tokensRevoked
          ? `Signed out all devices for ${acc.email}.`
          : `Cleared active login list for ${acc.email}.`,
      );
      await loadAccounts();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to force logout.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelete = async (acc: StaffCredentialSummary) => {
    setBusyKey(acc.emailKey);
    try {
      const headers = await getOwnerBearerHeader();
      const resp = await fetch(apiUrl(`/api/admin/staff-credentials/${encodeURIComponent(acc.emailKey)}`), {
        method: 'DELETE',
        headers,
      });
      const data = (await resp.json().catch(() => ({}))) as {ok?: boolean; error?: string};
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Delete failed.');
      onToast('success', `Removed password login for ${acc.email}.`);
      await loadAccounts();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete account.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
              <UserPlus className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[var(--ds-text)]">
                Create Custom Gmail + Password Account
              </h3>
              <p className="text-xs text-[var(--ds-text-muted)]">
                Staff can log in to Counter, Waiter, Kitchen, or Rider on multiple devices at once. Admin stays Google-only.
              </p>
            </div>
          </div>
          <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
        </div>

        {!serviceAccountConfigured && !error && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
            <p className="font-bold">Setup Needed: Staff Password Login Key Missing</p>
            <p className="leading-relaxed opacity-90">
              You can save accounts here, but Counter, Waiter, Kitchen, and Rider sign-ins with Gmail + Password will fail until{' '}
              <span className="font-semibold">the Firebase service account secret</span> (downloaded from Firebase Console →{' '}
              <span className="font-mono">gen-lang-client-0720723059</span> → Project Settings → Service accounts → Generate new private key) is added in Secrets.
            </p>
          </div>
        )}

        {lastCreatedShare && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 space-y-2 text-xs overflow-hidden min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-emerald-700 dark:text-emerald-300 min-w-0">
                Credentials Ready — Share With Staff Now
              </span>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    `Dera Shanwari Login\nGmail: ${lastCreatedShare.email}\nPassword: ${lastCreatedShare.password}\nRoles: ${lastCreatedShare.roles.join(', ')}`,
                    'last-created',
                    'Login details copied!',
                  )
                }
                className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedKey === 'last-created' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copy Details</span>
              </button>
            </div>
            <div className="font-mono text-[11px] text-[var(--ds-text)] break-all">
              Gmail: {lastCreatedShare.email} · Password: {lastCreatedShare.password} · Roles:{' '}
              {lastCreatedShare.roles.join(', ')}
            </div>
          </div>
        )}

        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label htmlFor="sp-email" className="font-semibold text-[var(--ds-text)] block mb-1">
              Staff Gmail / Email *
            </label>
            <input
              id="sp-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="counter1@gmail.com"
              className="w-full h-10 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] font-mono focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
            />
          </div>

          <div>
            <label htmlFor="sp-name" className="font-semibold text-[var(--ds-text)] block mb-1">
              Staff Name
            </label>
            <input
              id="sp-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Bilal Counter"
              className="w-full h-10 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
            />
          </div>

          <div>
            <label htmlFor="sp-password" className="font-semibold text-[var(--ds-text)] block mb-1">
              Password * (min 6 characters)
            </label>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <input
                  id="sp-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create or generate password"
                  className="w-full h-10 pl-3 pr-9 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] font-mono focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPassword(generateStrongPassword());
                  setShowPassword(true);
                }}
                className="h-10 px-2.5 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-[var(--ds-text)] font-semibold hover:border-[var(--ds-accent)] cursor-pointer shrink-0"
              >
                Generate
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="sp-phone" className="font-semibold text-[var(--ds-text)] block mb-1">
              Mobile Number (optional — helpful for Riders)
            </label>
            <input
              id="sp-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0300-1234567"
              className="w-full h-10 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] font-mono focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
            />
          </div>

          <div className="sm:col-span-2">
            <span className="font-semibold text-[var(--ds-text)] block mb-1.5">
              Assign Portal Roles *
            </span>
            <div className="flex flex-wrap gap-1.5">
              {ROLE_CHOICES.map((r) => {
                const selected = roles.includes(r.value);
                return (
                  <button
                    key={r.value}
                    type="button"
                    onClick={() => toggleRole(r.value)}
                    className={`min-h-[34px] px-3 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                      selected
                        ? 'bg-[var(--ds-accent)] text-white border-transparent'
                        : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] border-[var(--ds-border)] hover:border-[var(--ds-accent)]'
                    }`}
                  >
                    {r.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="sp-notes" className="font-semibold text-[var(--ds-text)] block mb-1">
              Notes (optional)
            </label>
            <input
              id="sp-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Evening shift counter"
              className="w-full h-10 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
            />
          </div>

          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="h-10 px-5 rounded-xl bg-[var(--ds-accent)] hover:bg-[var(--ds-accent-hover)] text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{saving ? 'Creating...' : 'Create / Update Password Account'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Existing Password Accounts List */}
      <div className="rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--ds-text)]">
            Password Login Accounts ({accounts.length})
          </h3>
          <button
            type="button"
            onClick={() => void loadAccounts()}
            disabled={loading}
            className="h-8 px-2.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {!vaultPersistent && (
          <p className="text-[11px] rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200 px-3 py-2 leading-relaxed">
            <strong>Note:</strong> Set <span className="font-mono font-semibold">STAFF_CREDENTIAL_ENCRYPTION_KEY</span> in server Secrets so saved passwords stay viewable even after server restarts.
          </p>
        )}

        {error && errorCode === 'SERVER_IAM_PERMISSION_DENIED' ? (
          <div
            role="alert"
            className="text-xs rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-100 px-3.5 py-3 space-y-2.5"
          >
            <div className="space-y-1">
              <p className="font-bold">Server IAM Access Required (gen-lang-client-0720723059)</p>
              <p className="leading-relaxed opacity-90">{error}</p>
            </div>
            <ol className="list-decimal list-inside space-y-1 text-[11px] opacity-90">
              <li>Download the service account JSON from Firebase Console → <span className="font-mono font-semibold">gen-lang-client-0720723059</span> → Project Settings → Service accounts → Generate new private key.</li>
              <li>Save it in your app backend Secrets (the Firebase service account JSON secret) and restart the server.</li>
              <li>This enables Firestore, Firebase Auth, Custom Password Login, and Phone Request across every link (dev &amp; shared).</li>
            </ol>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => void loadAccounts()}
                disabled={loading}
                className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Retry Check</span>
              </button>
              <a
                href="https://console.cloud.google.com/iam-admin/iam?project=gen-lang-client-0720723059"
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-3 rounded-lg border border-amber-500/40 bg-[var(--ds-surface)] text-[var(--ds-text)] font-semibold inline-flex items-center gap-1.5"
              >
                <span>Open IAM Console</span>
              </a>
              {onOpenDirectoryTab && (
                <button
                  type="button"
                  onClick={onOpenDirectoryTab}
                  className="h-8 px-3 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>View Staff Directory</span>
                </button>
              )}
            </div>
          </div>
        ) : error ? (
          <p role="alert" className="text-xs text-[var(--ds-danger)] bg-[var(--ds-danger-bg)] border border-[var(--ds-danger)]/35 rounded-xl px-3 py-2">
            {error}
          </p>
        ) : null}

        {!loading && !error && accounts.length === 0 && (
          <p className="text-xs text-[var(--ds-text-muted)] py-6 text-center">
            No custom password accounts created yet. Use the form above to add one for Counter, Waiter, Kitchen, or Rider.
          </p>
        )}

        <div className="space-y-2.5">
          {accounts.map((acc) => {
            const busy = busyKey === acc.emailKey;
            const isEditing = editTarget === acc.emailKey;
            const revealState = revealedPasswords[acc.emailKey];
            const isRevealing = revealingKey === acc.emailKey;
            return (
              <div
                key={acc.emailKey}
                className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] p-3.5 space-y-2.5 overflow-hidden min-w-0"
              >
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start sm:justify-between gap-2.5 min-w-0">
                  <div className="min-w-0 max-w-full">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[var(--ds-text)] break-words">{acc.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase whitespace-nowrap shrink-0 ${
                          acc.active
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {acc.active ? 'Active' : acc.status}
                      </span>
                    </div>
                    <div className="font-mono text-xs text-[var(--ds-text-muted)] break-all mt-0.5">
                      {acc.email}
                      {acc.phone ? ` · ${acc.phone}` : ''}
                    </div>
                    {acc.notes && (
                      <div className="text-[11px] text-[var(--ds-text-muted)] break-words mt-0.5">
                        {acc.notes}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      {acc.roles.map((r) => (
                        <span
                          key={r}
                          className="px-2 py-0.5 rounded-md border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[10px] font-semibold uppercase text-[var(--ds-text)] whitespace-nowrap"
                        >
                          {r}
                        </span>
                      ))}
                      {acc.lastLoginAt && (
                        <span className="text-[11px] text-[var(--ds-text-muted)]">
                          Last login: {formatKarachiTime(acc.lastLoginAt)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 w-full min-w-0 sm:w-auto sm:justify-end">
                    <button
                      type="button"
                      disabled={busy || isRevealing}
                      onClick={() => void handleRevealPassword(acc)}
                      data-testid={`staff-view-pw-${acc.emailKey}`}
                      className="h-8 px-2.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer hover:border-[var(--ds-accent)] disabled:opacity-50"
                    >
                      {isRevealing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : revealState?.visible && revealState?.available ? (
                        <EyeOff className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{revealState?.visible && revealState?.available ? 'Hide PW' : 'View PW'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openEditPanel(acc)}
                      data-testid={`staff-edit-${acc.emailKey}`}
                      className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                        isEditing
                          ? 'border-[var(--ds-accent)] bg-[var(--ds-accent)] text-white'
                          : 'border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] hover:border-[var(--ds-accent)]'
                      }`}
                    >
                      <Edit3 className="w-3.5 h-3.5 shrink-0" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleStatusToggle(acc)}
                      className="h-8 px-2.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      {acc.active ? <PauseCircle className="w-3.5 h-3.5 shrink-0" /> : <PlayCircle className="w-3.5 h-3.5 shrink-0" />}
                      <span>{acc.active ? 'Pause' : 'Enable'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleForceLogout(acc)}
                      className="h-8 px-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5 shrink-0" />
                      <span>Force Logout</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDelete(acc)}
                      className="h-8 px-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                {/* On-demand Owner-only Password Reveal Bar */}
                {revealState && revealState.visible && (
                  <div className="pt-2 border-t border-[var(--ds-border)]">
                    {revealState.available && revealState.password ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <KeyRound className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span className="font-mono font-bold text-[var(--ds-text)] break-all">
                            {revealState.password}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(
                                `Gmail: ${acc.email}\nPassword: ${revealState.password}`,
                                `pw-${acc.emailKey}`,
                                `Password copied for ${acc.email}.`,
                              )
                            }
                            className="h-7 px-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedKey === `pw-${acc.emailKey}` ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>Copy</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedPasswords((prev) => ({
                                ...prev,
                                [acc.emailKey]: {...revealState, visible: false},
                              }))
                            }
                            className="h-7 px-2 rounded-md border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] text-[11px] font-semibold cursor-pointer"
                          >
                            Hide
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                        <span className="min-w-0">{revealState.reason}</span>
                        <button
                          type="button"
                          onClick={() => openEditPanel(acc)}
                          className="h-7 px-2.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0 cursor-pointer"
                        >
                          Set Password
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {(acc.activeSessions && acc.activeSessions.length > 0) && (
                  <div className="pt-2 border-t border-[var(--ds-border)] space-y-1.5">
                    <div className="text-[11px] font-semibold text-[var(--ds-text-muted)]">
                      Active Logins ({acc.activeSessions.length})
                    </div>
                    <div className="flex flex-col gap-1.5 w-full min-w-0">
                      {acc.activeSessions.map((sess) => (
                        <div
                          key={sess.id}
                          className="w-full max-w-full px-2.5 py-1.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[10px] text-[var(--ds-text)] flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 overflow-hidden"
                        >
                          <span className="font-bold uppercase text-[var(--ds-accent-text)] whitespace-nowrap shrink-0">{sess.portal}</span>
                          <span className="whitespace-nowrap">· {sess.deviceLabel}</span>
                          {sess.ipHint ? (
                            <span className="font-mono text-[var(--ds-text-muted)] break-all min-w-0">
                              ({sess.ipHint})
                            </span>
                          ) : null}
                          <span className="text-[var(--ds-text-muted)] whitespace-nowrap">· {formatKarachiTime(sess.loggedInAt)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {acc.lastForceLogoutAt && (!acc.activeSessions || acc.activeSessions.length === 0) && (
                  <div className="text-[11px] text-[var(--ds-text-muted)] pt-1">
                    Last force logout: {formatKarachiTime(acc.lastForceLogoutAt)}
                  </div>
                )}

                {/* Full Inline Edit Form (Name, Phone, Roles, Notes, Optional New Password) */}
                {isEditing && (
                  <div className="pt-3 border-t border-[var(--ds-border)] grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label className="font-semibold text-[var(--ds-text)] block mb-1">
                        Staff Name *
                      </label>
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Staff name"
                        className="w-full h-9 px-3 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)]"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-[var(--ds-text)] block mb-1">
                        Phone Number
                      </label>
                      <input
                        type="tel"
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        placeholder="0300-1234567"
                        className="w-full h-9 px-3 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] font-mono text-[var(--ds-text)]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <span className="font-semibold text-[var(--ds-text)] block mb-1">
                        Portal Roles
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {ROLE_CHOICES.map((r) => {
                          const selected = editRoles.includes(r.value);
                          return (
                            <button
                              key={r.value}
                              type="button"
                              onClick={() => toggleEditRole(r.value)}
                              className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition ${
                                selected
                                  ? 'bg-[var(--ds-accent)] text-white border-transparent'
                                  : 'bg-[var(--ds-surface)] text-[var(--ds-text)] border-[var(--ds-border)] hover:border-[var(--ds-accent)]'
                              }`}
                            >
                              {r.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="font-semibold text-[var(--ds-text)] block mb-1">
                        New Password (optional — leave blank to keep current)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                          <input
                            type={showEditPassword ? 'text' : 'password'}
                            value={editPassword}
                            onChange={(e) => setEditPassword(e.target.value)}
                            placeholder="Enter new password (min 6 chars)"
                            className="w-full h-9 pl-3 pr-9 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] font-mono text-[var(--ds-text)]"
                          />
                          <button
                            type="button"
                            aria-label={showEditPassword ? 'Hide password' : 'Show password'}
                            onClick={() => setShowEditPassword((v) => !v)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ds-text-muted)] cursor-pointer"
                          >
                            {showEditPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditPassword(generateStrongPassword());
                            setShowEditPassword(true);
                          }}
                          className="h-9 px-2.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] font-semibold cursor-pointer shrink-0"
                        >
                          Generate
                        </button>
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="font-semibold text-[var(--ds-text)] block mb-1">
                        Notes
                      </label>
                      <input
                        type="text"
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        placeholder="e.g. Evening shift counter"
                        className="w-full h-9 px-3 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)]"
                      />
                    </div>
                    <div className="sm:col-span-2 flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditTarget(null);
                          setEditPassword('');
                        }}
                        className="h-9 px-3 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveEdit(acc)}
                        className="h-9 px-4 rounded-lg bg-[var(--ds-accent)] hover:bg-[var(--ds-accent-hover)] text-white font-bold cursor-pointer disabled:opacity-50"
                      >
                        {busy ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
