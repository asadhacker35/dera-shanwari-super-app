import React from 'react';
import {Clock, LogOut, ShieldAlert} from 'lucide-react';
import {
  PENDING_APPROVAL_COPY,
  portalLabelEn,
  portalLabelUr,
  type StaffApprovalPortal,
} from '../lib/staffApproval';

/**
 * Pending page hi rahega jab tak Admin approve na kare (Zahid 29 Dec).
 * Is screen par portal ka koi data nahi: na order, na total sale.
 * English aur Urdu script dono lazmi hain.
 */
export const StaffApprovalPendingScreen: React.FC<{
  portal: StaffApprovalPortal;
  email?: string | null;
  name?: string | null;
  rejected?: boolean;
  onSignOut: () => void;
}> = ({portal, email, name, rejected = false, onSignOut}) => (
  <div
    data-testid={rejected ? 'staff-approval-rejected' : 'staff-approval-pending'}
    className="min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex items-center justify-center p-4"
  >
    <div className="w-full max-w-md rounded-3xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-6 sm:p-8 text-center space-y-4 shadow-xl">
      <div
        className={`w-14 h-14 rounded-2xl border flex items-center justify-center mx-auto ${
          rejected
            ? 'bg-red-500/10 border-red-500/40 text-red-600 dark:text-red-300'
            : 'bg-amber-500/10 border-amber-500/40 text-amber-600 dark:text-amber-300'
        }`}
      >
        {rejected ? <ShieldAlert className="w-7 h-7" /> : <Clock className="w-7 h-7" />}
      </div>
      <div className="space-y-1">
        <h1 className="text-xl font-extrabold">
          {rejected ? PENDING_APPROVAL_COPY.rejectedTitleEn : PENDING_APPROVAL_COPY.titleEn}
        </h1>
        <p dir="rtl" lang="ur" className="text-lg font-bold leading-relaxed">
          {rejected ? PENDING_APPROVAL_COPY.rejectedTitleUr : PENDING_APPROVAL_COPY.titleUr}
        </p>
      </div>
      <p className="text-sm text-[var(--ds-text-muted)] leading-relaxed">
        {portalLabelEn(portal)} app
        {name ? ` · ${name}` : ''}
        {email ? ` · ${email}` : ''}
      </p>
      <p className="text-sm leading-relaxed">
        {rejected ? PENDING_APPROVAL_COPY.rejectedBodyEn : PENDING_APPROVAL_COPY.bodyEn}
      </p>
      <p dir="rtl" lang="ur" className="text-sm leading-loose">
        {portalLabelUr(portal)} ایپ۔{' '}
        {rejected ? PENDING_APPROVAL_COPY.rejectedBodyUr : PENDING_APPROVAL_COPY.bodyUr}
      </p>
      {!rejected && (
        <p className="text-xs font-medium text-[var(--ds-text-muted)]">
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse mr-2 align-middle" />
          Checking approval automatically · <span dir="rtl" lang="ur">منظوری خودکار طور پر چیک ہو رہی ہے</span>
        </p>
      )}
      <button
        type="button"
        onClick={onSignOut}
        className="w-full min-h-[44px] rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
      >
        <LogOut className="w-4 h-4" />
        <span>
          Sign Out / Switch Account · <span dir="rtl" lang="ur">سائن آؤٹ کریں</span>
        </span>
      </button>
    </div>
  </div>
);
