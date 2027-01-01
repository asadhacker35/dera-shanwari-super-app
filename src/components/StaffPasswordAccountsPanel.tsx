import React, {useCallback, useEffect, useState} from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {auth} from '../firebase';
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
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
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
      const resp = await fetch('/api/admin/staff-credentials', {headers});
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        accounts?: StaffCredentialSummary[];
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        if (data.code) setErrorCode(data.code);
        throw new Error(data.error || 'Unable to load password login accounts.');
      }
      setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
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
      const resp = await fetch('/api/admin/staff-credentials', {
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
      const resp = await fetch(`/api/admin/staff-credentials/${encodeURIComponent(acc.emailKey)}`, {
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

  const handleResetPassword = async (acc: StaffCredentialSummary) => {
    if (resetPassword.length < 6) {
      onToast('warning', 'New password must be at least 6 characters.');
      return;
    }
    setBusyKey(acc.emailKey);
    try {
      const headers = await getOwnerBearerHeader();
      const resp = await fetch(`/api/admin/staff-credentials/${encodeURIComponent(acc.emailKey)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({password: resetPassword}),
      });
      const data = (await resp.json().catch(() => ({}))) as {ok?: boolean; error?: string};
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Reset failed.');
      setLastCreatedShare({email: acc.email, password: resetPassword, roles: acc.roles});
      setResetTarget(null);
      setResetPassword('');
      onToast('success', `Password updated for ${acc.email}.`);
      await loadAccounts();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleForceLogout = async (acc: StaffCredentialSummary) => {
    setBusyKey(acc.emailKey);
    try {
      const headers = await getOwnerBearerHeader();
      const resp = await fetch(
        `/api/admin/staff-credentials/${encodeURIComponent(acc.emailKey)}/force-logout`,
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
      const resp = await fetch(`/api/admin/staff-credentials/${encodeURIComponent(acc.emailKey)}`, {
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

        {lastCreatedShare && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-emerald-700 dark:text-emerald-300">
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
                className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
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
              <li>Open Google Cloud IAM for project <span className="font-mono font-semibold">gen-lang-client-0720723059</span>.</li>
              <li>Grant the server account <span className="font-mono font-semibold">roles/datastore.user</span> and <span className="font-mono font-semibold">roles/firebaseauth.admin</span> (not Owner/Editor).</li>
              <li>Wait 1–2 minutes, then tap <strong>Retry Check</strong> below.</li>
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
            const isResetting = resetTarget === acc.emailKey;
            return (
              <div
                key={acc.emailKey}
                className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[var(--ds-text)]">{acc.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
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
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      {acc.roles.map((r) => (
                        <span
                          key={r}
                          className="px-2 py-0.5 rounded-md border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[10px] font-semibold uppercase text-[var(--ds-text)]"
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

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setResetTarget(isResetting ? null : acc.emailKey);
                        setResetPassword('');
                      }}
                      className="h-8 px-2.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer hover:border-[var(--ds-accent)]"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleStatusToggle(acc)}
                      className="h-8 px-2.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {acc.active ? <PauseCircle className="w-3.5 h-3.5" /> : <PlayCircle className="w-3.5 h-3.5" />}
                      <span>{acc.active ? 'Pause' : 'Enable'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleForceLogout(acc)}
                      className="h-8 px-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Force Logout</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDelete(acc)}
                      className="h-8 px-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                {(acc.activeSessions && acc.activeSessions.length > 0) && (
                  <div className="pt-2 border-t border-[var(--ds-border)] space-y-1.5">
                    <div className="text-[11px] font-semibold text-[var(--ds-text-muted)]">
                      Active Logins ({acc.activeSessions.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {acc.activeSessions.map((sess) => (
                        <span
                          key={sess.id}
                          className="px-2 py-1 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[10px] text-[var(--ds-text)] inline-flex items-center gap-1.5"
                        >
                          <span className="font-bold uppercase text-[var(--ds-accent-text)]">{sess.portal}</span>
                          <span>· {sess.deviceLabel}</span>
                          {sess.ipHint ? <span className="font-mono text-[var(--ds-text-muted)]">({sess.ipHint})</span> : null}
                          <span className="text-[var(--ds-text-muted)]">· {formatKarachiTime(sess.loggedInAt)}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {acc.lastForceLogoutAt && (!acc.activeSessions || acc.activeSessions.length === 0) && (
                  <div className="text-[11px] text-[var(--ds-text-muted)] pt-1">
                    Last force logout: {formatKarachiTime(acc.lastForceLogoutAt)}
                  </div>
                )}

                {isResetting && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--ds-border)]">
                    <input
                      type="text"
                      value={resetPassword}
                      onChange={(e) => setResetPassword(e.target.value)}
                      placeholder="New password (min 6 chars)"
                      className="flex-1 min-w-[180px] h-9 px-3 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-xs font-mono text-[var(--ds-text)]"
                    />
                    <button
                      type="button"
                      onClick={() => setResetPassword(generateStrongPassword())}
                      className="h-9 px-2.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-xs font-semibold text-[var(--ds-text)] cursor-pointer"
                    >
                      Generate
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleResetPassword(acc)}
                      className="h-9 px-3 rounded-lg bg-[var(--ds-accent)] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      Save Password
                    </button>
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
