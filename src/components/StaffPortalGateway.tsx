import React, {useEffect, useState} from 'react';
import {
  Bike,
  ChefHat,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Store,
} from 'lucide-react';
import {doc, getDoc} from 'firebase/firestore';
import {useAdminData} from '../context/AdminDataContext';
import {db, isPrimaryOwnerEmail} from '../firebase';
import {
  getAuthorizedPortals,
  resolveEffectiveRoles,
} from '../lib/staffRoles';
import type {PortalKey} from '../types';

export function StaffPortalGateway({
  onSelectPortal,
  onBackToCustomer,
}: {
  onSelectPortal: (portal: PortalKey) => void;
  onBackToCustomer?: () => void;
}) {
  const {
    authReady,
    user,
    isOwner,
    isAuthorizedAdmin,
    isCounterAuthorized,
    isApprovedWaiter,
    isRiderStaff,
    assignedRoles,
    authError,
    signInWithGoogle,
    signInWithGoogleRedirect,
    logout,
  } = useAdminData();

  const [legacyRiderApproved, setLegacyRiderApproved] = useState(false);

  useEffect(() => {
    if (!user?.uid || !user.emailVerified) {
      setLegacyRiderApproved(false);
      return;
    }
    let active = true;
    void getDoc(doc(db, 'riders', user.uid))
      .then((snap) => {
        if (!active) return;
        setLegacyRiderApproved(snap.exists() && snap.data()?.status === 'approved');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.uid, user?.emailVerified]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#070b14] text-slate-100 flex items-center justify-center p-5">
        <div className="rounded-2xl bg-slate-900 border border-slate-800 px-5 py-4 flex items-center gap-3 text-sm font-semibold">
          <RefreshCw className="w-4 h-4 text-amber-400 animate-spin" />
          <span>Verifying Dera Shanwari Staff Access...</span>
        </div>
      </div>
    );
  }

  if (!user || !user.emailVerified || !user.email) {
    return (
      <div className="min-h-screen bg-[#070b14] text-slate-100 flex items-center justify-center p-5">
        <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 space-y-5 text-center">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/35 text-amber-400 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">Dera Shanwari Staff Portal</h1>
            <p className="text-xs text-slate-400 mt-1">
              Sign in with your authorized Gmail account. Only portals explicitly assigned to your account will appear.
            </p>
          </div>
          {authError && (
            <div role="alert" className="rounded-xl bg-rose-950/70 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200 text-left">
              {authError}
            </div>
          )}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign In with Google</span>
            </button>
            <button
              type="button"
              onClick={() => void signInWithGoogleRedirect()}
              className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs border border-slate-700 cursor-pointer transition"
            >
              Use Redirect Sign-In (Mobile / WebView)
            </button>
            {onBackToCustomer && (
              <button
                type="button"
                onClick={onBackToCustomer}
                className="w-full py-2 text-xs text-slate-400 hover:text-white cursor-pointer transition"
              >
                ← Back to Customer Website
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const ownerCheck = isOwner || isPrimaryOwnerEmail(user.email);
  const portals = new Set<PortalKey>(
    getAuthorizedPortals(
      assignedRoles.length > 0
        ? {
            role: assignedRoles[0],
            roles: resolveEffectiveRoles({role: assignedRoles[0], roles: assignedRoles}),
            active: true,
            status: 'active',
          }
        : null,
      ownerCheck,
    ),
  );
  if (isAuthorizedAdmin || ownerCheck) portals.add('admin');
  if (isCounterAuthorized || ownerCheck) portals.add('counter');
  if (isApprovedWaiter || ownerCheck) portals.add('waiter');
  if (isRiderStaff || legacyRiderApproved || ownerCheck) portals.add('rider');

  const portalCards: Array<{
    key: Exclude<PortalKey, 'customer'>;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    {
      key: 'admin',
      title: 'Admin Master Control',
      subtitle: 'Super Admin ERP, Staff Gmail RBAC, Orders & Finance',
      icon: <ShieldCheck className="w-5 h-5" />,
      accent: 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20',
    },
    {
      key: 'counter',
      title: 'Counter POS & Dispatch',
      subtitle: 'POS, Online Orders Board, Tables, Payments & RawBT Print',
      icon: <Store className="w-5 h-5" />,
      accent: 'border-blue-500/40 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20',
    },
    {
      key: 'waiter',
      title: 'Waiter Table Terminal',
      subtitle: 'Table Selection, Dine-In Orders & Kitchen Tickets',
      icon: <ChefHat className="w-5 h-5" />,
      accent: 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20',
    },
    {
      key: 'rider',
      title: 'Rider Delivery App',
      subtitle: 'Assigned Deliveries, Live GPS & COD Cash Collection',
      icon: <Bike className="w-5 h-5" />,
      accent: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20',
    },
  ];

  const visibleCards = portalCards.filter((c) => portals.has(c.key));

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100 flex items-center justify-center p-5">
      <div className="w-full max-w-lg rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
              Verified Staff Session
            </span>
            <h1 className="text-lg font-extrabold text-white mt-0.5">
              {user.displayName || 'Dera Shanwari Staff'}
            </h1>
            <p className="text-xs font-mono text-slate-400">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="px-3 py-2 rounded-xl bg-rose-950/60 hover:bg-rose-900/70 border border-rose-800/60 text-rose-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>

        {authError && (
          <div role="alert" className="rounded-xl bg-rose-950/70 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
            {authError}
          </div>
        )}

        {visibleCards.length === 0 ? (
          <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-5 text-center space-y-2.5">
            <ShieldAlert className="w-8 h-8 text-amber-400 mx-auto" />
            <h2 className="text-sm font-bold text-white">No Staff Portals Assigned</h2>
            <p className="text-xs text-slate-400">
              This Gmail account does not have active Counter, Waiter, Rider, or Admin access. Ask the Super Admin to assign your role in Staff Access Control.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-slate-400">
              Authorized Portals ({visibleCards.length}):
            </p>
            {visibleCards.map((card) => (
              <button
                key={card.key}
                type="button"
                onClick={() => onSelectPortal(card.key)}
                className={`w-full rounded-2xl border p-4 text-left flex items-center gap-3.5 transition cursor-pointer ${card.accent}`}
              >
                <div className="shrink-0">{card.icon}</div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-extrabold text-white">{card.title}</div>
                  <div className="text-[11px] text-slate-300 mt-0.5">{card.subtitle}</div>
                </div>
                <ShoppingBag className="w-4 h-4 opacity-0" />
              </button>
            ))}
          </div>
        )}

        {onBackToCustomer && (
          <button
            type="button"
            onClick={onBackToCustomer}
            className="w-full py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer transition"
          >
            ← Return to Customer Website
          </button>
        )}
      </div>
    </div>
  );
}
