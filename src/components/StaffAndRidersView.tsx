import React, {useMemo, useState} from 'react';
import {AlertTriangle, CheckCircle2, Clock, ExternalLink, MapPin, MessageCircle, Plus, Search, Smartphone, Star, Trash2, Truck, Users, Wallet, X} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, getKarachiDateKey, sanitizeId} from '../lib/format';
import {buildGoogleMapsUrl} from '../lib/locationSharing';
import {getLocationFreshness} from '../lib/orderStateMachine';
import type {AttendanceRecord, CashHandoverStatus, OrderReview, RiderAssignment, RiderRecord, StaffMember} from '../types';

export const StaffView: React.FC = () => {
  const {user, staff, attendance, safeSetDoc, safeUpdateDoc, pushToast} = useAdminData();

  const [name, setName] = useState('');
  const [role, setRole] = useState('Waiter');
  const [phone, setPhone] = useState('');
  const [salary, setSalary] = useState('25000');
  const [dateKey, setDateKey] = useState(() => getKarachiDateKey());

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const id = `staff_${sanitizeId(name)}_${Date.now().toString().slice(-4)}`;
    const member: StaffMember = {
      id,
      name: name.trim(),
      role,
      phone: phone.trim(),
      joiningDate: getKarachiDateKey(),
      status: 'active',
      salaryBasePkr: Math.max(0, Number(salary) || 0),
    };
    await safeSetDoc('staff', id, member as unknown as Record<string, unknown>);
    setName('');
    setPhone('');
    pushToast('success', `Added staff member ${member.name}.`);
  };

  const markAttendance = async (member: StaffMember, status: AttendanceRecord['status']) => {
    const id = `${member.id}_${dateKey}`;
    const nowTime = new Date().toLocaleTimeString('en-PK', {timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit'});
    const record: AttendanceRecord = {
      id,
      staffId: member.id,
      staffName: member.name,
      dateKey,
      status,
      clockIn: status === 'present' || status === 'late' || status === 'half_day' ? nowTime : undefined,
      updatedBy: user?.email || 'admin',
    };
    await safeSetDoc('attendance', id, record as unknown as Record<string, unknown>);
    pushToast('success', `${member.name} marked ${status.replace('_', ' ')} for ${dateKey}.`);
  };

  const monthPrefix = dateKey.slice(0, 7);
  const payrollPreview = useMemo(() => {
    return staff.map((s) => {
      const monthRecs = attendance.filter((a) => a.staffId === s.id && a.dateKey.startsWith(monthPrefix));
      const fullDays = monthRecs.filter((a) => a.status === 'present' || a.status === 'late').length;
      const halfDays = monthRecs.filter((a) => a.status === 'half_day').length;
      const absents = monthRecs.filter((a) => a.status === 'absent').length;
      const earnedDays = fullDays + halfDays * 0.5;
      const payable = s.salaryBasePkr > 0 ? Math.round((s.salaryBasePkr / 30) * earnedDays) : 0;
      return {member: s, fullDays, halfDays, absents, payable};
    });
  }, [staff, attendance, monthPrefix]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <form
          onSubmit={handleAddStaff}
          className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3"
        >
          <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-[#2563EB]" />
            <span>Add Staff Member</span>
          </h3>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full name"
            className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            required
          />
          <div className="grid grid-cols-2 gap-2 text-xs">
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            >
              <option>Manager</option>
              <option>Cashier</option>
              <option>Waiter</option>
              <option>Chef / Kitchen</option>
              <option>Helper / Cleaner</option>
            </select>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
          </div>
          <input
            type="number"
            value={salary}
            onChange={(e) => setSalary(e.target.value)}
            placeholder="Monthly base salary PKR"
            className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
          />
          <button
            type="submit"
            className="w-full h-9 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Save Staff Profile</span>
          </button>
        </form>

        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">Daily Attendance Sheet</h3>
            <input
              type="date"
              value={dateKey}
              onChange={(e) => setDateKey(e.target.value)}
              className="h-8 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            />
          </div>

          {staff.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-slate-400 py-8 text-center">No staff members added yet.</p>
          ) : (
            <div className="space-y-2">
              {staff.map((member) => {
                const todayRec = attendance.find((a) => a.staffId === member.id && a.dateKey === dateKey);
                return (
                  <div
                    key={member.id}
                    className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2.5"
                  >
                    <div>
                      <div className="text-xs font-bold text-[#172033] dark:text-white">
                        {member.name} <span className="font-normal text-[#667085] dark:text-slate-400">· {member.role}</span>
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-slate-400">
                        Status:{' '}
                        <strong className="text-[#2563EB] dark:text-blue-300 capitalize">
                          {(todayRec?.status || 'Unmarked').replace('_', ' ')}
                        </strong>
                        {todayRec?.clockIn ? ` · In ${todayRec.clockIn}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {(['present', 'late', 'half_day', 'absent', 'leave'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => markAttendance(member, st)}
                          className={`h-7 px-2.5 rounded-md text-[11px] font-semibold capitalize cursor-pointer border transition ${
                            todayRec?.status === st
                              ? 'bg-[#2563EB] text-white border-[#2563EB]'
                              : 'bg-white dark:bg-slate-900 border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {st.replace('_', ' ')}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          safeUpdateDoc('staff', member.id, {
                            status: member.status === 'active' ? 'inactive' : 'active',
                          })
                        }
                        className="h-7 px-2.5 rounded-md bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[11px] font-semibold text-[#667085] dark:text-slate-300 capitalize cursor-pointer"
                      >
                        {member.status}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Payroll Estimation from Real Attendance */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
        <h3 className="text-sm font-bold text-[#172033] dark:text-white">
          Monthly Attendance &amp; Payroll Estimate ({monthPrefix})
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                <th className="py-2 px-3">Staff</th>
                <th className="py-2 px-3">Role</th>
                <th className="py-2 px-3 text-right">Base Salary</th>
                <th className="py-2 px-3 text-right">Full Days</th>
                <th className="py-2 px-3 text-right">Half Days</th>
                <th className="py-2 px-3 text-right">Absents</th>
                <th className="py-2 px-3 text-right">Earned Pay</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
              {payrollPreview.map((p) => (
                <tr key={p.member.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-3 font-semibold text-[#172033] dark:text-white">{p.member.name}</td>
                  <td className="py-2.5 px-3 text-[#667085] dark:text-slate-300">{p.member.role}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#344054] dark:text-slate-300">
                    {formatPkr(p.member.salaryBasePkr)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#16A34A] font-semibold">{p.fullDays}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#D97706] font-semibold">{p.halfDays}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#DC2626] font-semibold">{p.absents}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#2563EB] dark:text-blue-400">
                    {formatPkr(p.payable)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

function isCodOrder(a: RiderAssignment): boolean {
  const paid = a.paymentStatus === 'paid';
  const method = (a.paymentMethod || '').toLowerCase();
  return !paid && (!method || method.includes('cash') || method.includes('cod'));
}

function resolveHandoverStatus(a: RiderAssignment): CashHandoverStatus {
  if (a.cashHandoverStatus) return a.cashHandoverStatus;
  if (!isCodOrder(a)) return 'not_applicable';
  if (a.status === 'delivered') return 'with_rider';
  return 'pending_collection';
}

export const RidersView: React.FC<{onOpenRiderApp?: () => void}> = ({onOpenRiderApp}) => {
  const {
    user,
    riders,
    riderAssignments,
    riderSOS,
    reviews,
    deviceSyncStates,
    settings,
    safeSetDoc,
    safeUpdateDoc,
    confirmRiderCashAtCounter,
    deleteRiderProfile,
    pushToast,
  } = useAdminData();
  const [rName, setRName] = useState('');
  const [rPhone, setRPhone] = useState('');
  const [rPlate, setRPlate] = useState('');
  const [rEmail, setREmail] = useState('');
  const [expandedRiderReviewsId, setExpandedRiderReviewsId] = useState<string | null>(null);
  const [confirmingCashId, setConfirmingCashId] = useState<string | null>(null);
  const [ledgerFilter, setLedgerFilter] = useState<
    'all' | 'with_rider' | 'submitted_by_rider' | 'received_at_counter' | 'disputed'
  >('all');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [countedInputs, setCountedInputs] = useState<Record<string, string>>({});
  const [noteInputs, setNoteInputs] = useState<Record<string, string>>({});
  const [deletingRider, setDeletingRider] = useState<RiderRecord | null>(null);
  const [deleteRiderReason, setDeleteRiderReason] = useState('');
  const [isDeletingRider, setIsDeletingRider] = useState(false);

  const handleAddRider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rName.trim() || !rPhone.trim()) return;
    const id = `rider_${sanitizeId(rPhone)}`;
    const nowIso = new Date().toISOString();
    const rider: RiderRecord = {
      id,
      email: rEmail.trim() || undefined,
      name: rName.trim(),
      phone: rPhone.trim(),
      vehicleType: 'Bike',
      plateNumber: rPlate.trim(),
      status: 'approved',
      isOnline: false,
      totalDeliveries: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await safeSetDoc('riders', id, rider as unknown as Record<string, unknown>);
    setRName('');
    setRPhone('');
    setRPlate('');
    setREmail('');
    pushToast('success', `Rider ${rider.name} registered and approved.`);
  };

  const riderMetrics = useMemo(() => {
    return riders.map((r) => {
      const assigned = riderAssignments.filter((a) => a.riderId === r.id);
      const delivered = assigned.filter((a) => a.status === 'delivered');
      const riderRevs: OrderReview[] = reviews.filter(
        (rev) =>
          typeof rev.riderRating === 'number' &&
          rev.riderRating > 0 &&
          (rev.riderId === r.id ||
            (rev.riderName && rev.riderName.trim().toLowerCase() === r.name.trim().toLowerCase())),
      );
      const avgRating =
        riderRevs.length > 0
          ? Math.round((riderRevs.reduce((s, rev) => s + (rev.riderRating || 0), 0) / riderRevs.length) * 10) / 10
          : 0;
      return {
        rider: r,
        totalAssigned: assigned.length,
        deliveredCount: delivered.length,
        riderReviews: riderRevs,
        reviewCount: riderRevs.length,
        avgRating,
      };
    });
  }, [riders, riderAssignments, reviews]);

  const totalRiderReviews = useMemo(
    () => reviews.filter((rev) => typeof rev.riderRating === 'number' && rev.riderRating > 0).length,
    [reviews],
  );

  const cashLedger = useMemo(() => {
    const codList = riderAssignments.filter(
      (a) => isCodOrder(a) && a.status !== 'cancelled' && a.status !== 'declined',
    );
    let totalCollectedPkr = 0;
    let pendingWithRidersPkr = 0;
    let submittedByRidersPkr = 0;
    let receivedAtCounterPkr = 0;
    let disputedShortPkr = 0;
    let disputedCount = 0;
    const perRiderPending = new Map<
      string,
      {
        riderName: string;
        amountPkr: number;
        count: number;
        submittedCount: number;
        orders: {orderNumber: string; amountPkr: number; status: CashHandoverStatus}[];
      }
    >();

    for (const a of codList) {
      const st = resolveHandoverStatus(a);
      const expected = Math.round(
        typeof a.collectedCashPkr === 'number' ? a.collectedCashPkr : a.totalPkr || 0,
      );
      if (a.status === 'delivered') {
        totalCollectedPkr += expected;
      }
      if (st === 'with_rider' || st === 'submitted_by_rider') {
        if (st === 'with_rider') pendingWithRidersPkr += expected;
        if (st === 'submitted_by_rider') submittedByRidersPkr += expected;
        const key = a.riderId || a.riderName || 'rider';
        const cur = perRiderPending.get(key) || {
          riderName: a.riderName || 'Rider',
          amountPkr: 0,
          count: 0,
          submittedCount: 0,
          orders: [],
        };
        cur.amountPkr += expected;
        cur.count += 1;
        if (st === 'submitted_by_rider') cur.submittedCount += 1;
        cur.orders.push({
          orderNumber: a.orderNumber || a.orderId,
          amountPkr: expected,
          status: st,
        });
        perRiderPending.set(key, cur);
      } else if (st === 'received_at_counter') {
        receivedAtCounterPkr += Math.round(
          typeof a.cashConfirmedPkr === 'number' ? a.cashConfirmedPkr : expected,
        );
      } else if (st === 'disputed') {
        disputedCount += 1;
        const confirmed = Math.round(typeof a.cashConfirmedPkr === 'number' ? a.cashConfirmedPkr : 0);
        receivedAtCounterPkr += confirmed;
        disputedShortPkr += Math.round(
          typeof a.cashShortagePkr === 'number'
            ? a.cashShortagePkr
            : Math.max(0, expected - confirmed),
        );
      }
    }

    const q = ledgerSearch.trim().toLowerCase();
    const filteredList = codList.filter((a) => {
      const st = resolveHandoverStatus(a);
      if (ledgerFilter !== 'all' && st !== ledgerFilter) return false;
      if (!q) return true;
      const dateStr = a.deliveredAt || a.updatedAt || a.assignedAt || '';
      return (
        (a.orderNumber || '').toLowerCase().includes(q) ||
        (a.riderName || '').toLowerCase().includes(q) ||
        (a.customerName || '').toLowerCase().includes(q) ||
        (a.customerPhone || '').toLowerCase().includes(q) ||
        dateStr.toLowerCase().includes(q)
      );
    });

    return {
      codList,
      filteredList,
      totalCollectedPkr,
      pendingWithRidersPkr,
      submittedByRidersPkr,
      receivedAtCounterPkr,
      disputedShortPkr,
      disputedCount,
      perRiderPending: Array.from(perRiderPending.values()).sort((a, b) => b.amountPkr - a.amountPkr),
    };
  }, [riderAssignments, ledgerFilter, ledgerSearch]);

  return (
    <div className="space-y-4">
      {/* Rider Cash Collection & Counter Handover Ledger */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[#D97706]" />
              <span>Rider Cash Collection &amp; Counter Handover Ledger</span>
            </h3>
            <p className="text-xs text-[#667085] dark:text-slate-400">
              4-stage COD reconciliation: Delivered → With Rider → Submitted → Confirmed at Counter.
            </p>
          </div>
          {onOpenRiderApp && (
            <button
              type="button"
              onClick={onOpenRiderApp}
              className="h-8 px-3 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <Truck className="w-3.5 h-3.5" />
              <span>Open Rider App</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* 5 Compact COD KPI Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 p-3">
            <div className="text-[11px] text-[#667085] dark:text-slate-400 font-medium">Total COD Collected</div>
            <div className="text-base font-bold text-[#172033] dark:text-white mt-0.5 tabular-nums font-mono">
              {formatPkr(cashLedger.totalCollectedPkr)}
            </div>
          </div>
          <div className="rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 p-3">
            <div className="text-[11px] text-[#D97706] dark:text-amber-300 font-medium">With Riders</div>
            <div className="text-base font-bold text-[#D97706] dark:text-amber-200 mt-0.5 tabular-nums font-mono">
              {formatPkr(cashLedger.pendingWithRidersPkr)}
            </div>
          </div>
          <div className="rounded-xl bg-blue-50/70 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 p-3">
            <div className="text-[11px] text-[#2563EB] dark:text-blue-300 font-medium">Submitted / Verify</div>
            <div className="text-base font-bold text-[#2563EB] dark:text-blue-200 mt-0.5 tabular-nums font-mono">
              {formatPkr(cashLedger.submittedByRidersPkr)}
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 p-3">
            <div className="text-[11px] text-[#16A34A] dark:text-emerald-300 font-medium">Confirmed Counter</div>
            <div className="text-base font-bold text-[#16A34A] dark:text-emerald-200 mt-0.5 tabular-nums font-mono">
              {formatPkr(cashLedger.receivedAtCounterPkr)}
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl bg-red-50/70 dark:bg-rose-500/10 border border-red-200 dark:border-rose-500/30 p-3">
            <div className="text-[11px] text-[#DC2626] dark:text-rose-300 font-medium">
              Short / Disputed ({cashLedger.disputedCount})
            </div>
            <div className="text-base font-bold text-[#DC2626] dark:text-rose-200 mt-0.5 tabular-nums font-mono">
              {formatPkr(cashLedger.disputedShortPkr)}
            </div>
          </div>
        </div>

        {/* Status Filter Tabs & Search */}
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center justify-between">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'All'],
                ['with_rider', 'With Rider'],
                ['submitted_by_rider', 'Submitted'],
                ['received_at_counter', 'Confirmed'],
                ['disputed', 'Disputed'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setLedgerFilter(key)}
                className={`h-8 px-3 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                  ledgerFilter === key
                    ? 'bg-[#2563EB] text-white border-[#2563EB]'
                    : 'bg-[#F8FAFC] dark:bg-slate-800 border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-300 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#667085] absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={ledgerSearch}
              onChange={(e) => setLedgerSearch(e.target.value)}
              placeholder="Search order #, rider, customer..."
              className="w-full h-9 ps-8 pe-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            />
          </div>
        </div>

        {cashLedger.perRiderPending.length > 0 && (
          <div className="space-y-2 text-xs">
            <div className="text-[#667085] dark:text-slate-400 font-semibold">Unsettled COD Cash by Rider (with underlying orders):</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {cashLedger.perRiderPending.map((r) => (
                <div
                  key={r.riderName}
                  className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 text-[#B45309] dark:text-amber-200 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 font-bold tabular-nums">
                    <span>{r.riderName} ({r.count})</span>
                    <span className="font-mono">{formatPkr(r.amountPkr)}</span>
                  </div>
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    {r.orders.map((ord) => (
                      <span
                        key={`${r.riderName}_${ord.orderNumber}`}
                        className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 border border-amber-200 dark:border-amber-500/30 font-mono text-[#172033] dark:text-amber-100"
                      >
                        #{ord.orderNumber} · {formatPkr(ord.amountPkr)}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {cashLedger.filteredList.length === 0 ? (
          <p className="text-xs text-[#667085] dark:text-slate-400 py-3">
            No Cash-on-Delivery rider records match this filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                  <th className="py-2 px-3">Order #</th>
                  <th className="py-2 px-3">Rider</th>
                  <th className="py-2 px-3">Customer</th>
                  <th className="py-2 px-3 text-right">Expected COD</th>
                  <th className="py-2 px-3">Handover State</th>
                  <th className="py-2 px-3 text-right">Counted PKR &amp; Confirm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                {cashLedger.filteredList.slice(0, 40).map((a) => {
                  const st = resolveHandoverStatus(a);
                  const expected = Math.round(
                    typeof a.collectedCashPkr === 'number' ? a.collectedCashPkr : a.totalPkr || 0,
                  );
                  const rawCounted = countedInputs[a.id] ?? String(expected);
                  const parsedCounted = Math.max(0, Math.round(Number(rawCounted) || 0));
                  const isShortDraft = parsedCounted < expected;

                  return (
                    <tr key={a.id} className="align-top hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-bold text-[#172033] dark:text-white">{a.orderNumber || a.orderId}</div>
                        <div className="text-[11px] text-[#667085] dark:text-slate-400">
                          {formatKarachiTime(a.deliveredAt || a.updatedAt || a.assignedAt)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[#172033] dark:text-slate-200 font-semibold">{a.riderName}</td>
                      <td className="py-2.5 px-3 text-[#667085] dark:text-slate-400">{a.customerName || a.customerPhone}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#D97706] dark:text-amber-300 tabular-nums">
                        {formatPkr(expected)}
                      </td>
                      <td className="py-2.5 px-3">
                        {st === 'received_at_counter' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/15 text-[#16A34A] dark:text-emerald-300 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Confirmed</span>
                          </span>
                        ) : st === 'disputed' ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 dark:bg-rose-500/20 text-[#DC2626] dark:text-rose-200 font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>Disputed / Short</span>
                            </span>
                            {a.cashHandoverNote && (
                              <div className="text-[10px] text-[#DC2626] dark:text-rose-300">{a.cashHandoverNote}</div>
                            )}
                          </div>
                        ) : st === 'submitted_by_rider' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/20 text-[#2563EB] dark:text-blue-200 font-semibold">
                            <Clock className="w-3.5 h-3.5" />
                            <span>Submitted — Verify</span>
                          </span>
                        ) : st === 'with_rider' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-200 font-semibold">
                            <Wallet className="w-3.5 h-3.5" />
                            <span>With Rider</span>
                          </span>
                        ) : (
                          <span className="text-[#667085] dark:text-slate-400">
                            On Delivery ({String(a.status || 'assigned').replace(/_/g, ' ')})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {st === 'received_at_counter' ? (
                          <div className="text-[11px] text-[#16A34A] dark:text-emerald-300 font-mono">
                            <div>Counted: {formatPkr(a.cashConfirmedPkr ?? expected)}</div>
                            <div className="text-[10px] text-[#667085] dark:text-slate-400">
                              {a.cashReceivedAtCounterAt ? formatKarachiTime(a.cashReceivedAtCounterAt) : 'Verified'}
                            </div>
                          </div>
                        ) : a.status === 'delivered' ? (
                          <div className="flex flex-col items-end gap-1.5">
                            <div className="flex items-center justify-end gap-1.5">
                              <input
                                type="number"
                                min={0}
                                value={rawCounted}
                                onChange={(e) =>
                                  setCountedInputs((prev) => ({...prev, [a.id]: e.target.value}))
                                }
                                title="Actual counted cash in PKR"
                                className="w-24 h-8 px-2 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-right font-mono font-bold text-[#172033] dark:text-white"
                              />
                              <button
                                type="button"
                                disabled={confirmingCashId === a.id}
                                onClick={async () => {
                                  setConfirmingCashId(a.id);
                                  try {
                                    await confirmRiderCashAtCounter(a, {
                                      confirmedAmountPkr: parsedCounted,
                                      note: noteInputs[a.id] || '',
                                      markDisputed: isShortDraft,
                                    });
                                  } finally {
                                    setConfirmingCashId(null);
                                  }
                                }}
                                className={`h-8 px-2.5 rounded-lg font-semibold text-[11px] text-white cursor-pointer disabled:opacity-50 transition ${
                                  isShortDraft
                                    ? 'bg-[#DC2626] hover:bg-red-700'
                                    : 'bg-[#16A34A] hover:bg-emerald-700'
                                }`}
                              >
                                {confirmingCashId === a.id
                                  ? 'Saving...'
                                  : isShortDraft
                                    ? `Log Short (-${formatPkr(expected - parsedCounted)})`
                                    : 'Confirm Cash'}
                              </button>
                            </div>
                            <input
                              type="text"
                              value={noteInputs[a.id] || ''}
                              onChange={(e) =>
                                setNoteInputs((prev) => ({...prev, [a.id]: e.target.value}))
                              }
                              placeholder="Optional note / shortage reason..."
                              className="w-56 h-7 px-2 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 text-[11px] text-[#344054] dark:text-slate-200"
                            />
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#667085] dark:text-slate-500">Awaiting delivery</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rider Status & Customer Review Summary */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
              <Star className="w-4 h-4 text-[#D97706] fill-[#D97706]" />
              <span>Rider Status &amp; Customer Reviews</span>
            </h3>
            <p className="text-xs text-[#667085] dark:text-slate-400">
              Live availability, completed deliveries, and ratings ({totalRiderReviews} review(s)).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-[#16A34A] dark:text-emerald-300 font-semibold">
              Online: {riders.filter((r) => r.isOnline).length}/{riders.length}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-[#D97706] dark:text-amber-200 font-semibold">
              Reviews: {totalRiderReviews}
            </span>
          </div>
        </div>

        {riderMetrics.length === 0 ? (
          <p className="text-xs text-[#667085] dark:text-slate-400">Add or approve riders below to track live status.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {riderMetrics.map(({rider, deliveredCount, reviewCount, avgRating}) => (
              <div
                key={rider.id}
                className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-bold text-[#172033] dark:text-white flex items-center gap-2 truncate">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        rider.isOnline ? 'bg-[#16A34A]' : 'bg-slate-400'
                      }`}
                    />
                    <span className="truncate">{rider.name}</span>
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-slate-400 truncate">
                    {rider.isOnline ? 'Online' : 'Offline'} · {deliveredCount} delivered
                  </div>
                </div>
                <div className="text-right shrink-0">
                  {reviewCount > 0 ? (
                    <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 text-[#D97706] dark:text-amber-200 font-bold tabular-nums">
                      <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                      <span>{avgRating}</span>
                      <span className="text-[10px]">({reviewCount})</span>
                    </div>
                  ) : (
                    <span className="text-[11px] text-[#667085] dark:text-slate-500">0 reviews</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Rider SOS Alerts */}
      {riderSOS.length > 0 && (
        <div className="bg-red-50/70 dark:bg-rose-950/30 border border-red-200 dark:border-rose-500/40 rounded-xl shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-bold text-[#DC2626] dark:text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" />
            <span>Rider SOS Alerts ({riderSOS.length})</span>
          </h3>
          <div className="space-y-2">
            {riderSOS.map((sos) => (
              <div
                key={sos.id}
                className="bg-white dark:bg-slate-900 border border-red-200 dark:border-slate-800 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-bold text-[#172033] dark:text-white">
                    {sos.riderName} ({sos.riderPhone || '—'}) · {sos.reason}
                  </div>
                  <div className="text-[#667085] dark:text-slate-400">
                    {sos.message || ''} · {formatKarachiTime(sos.createdAt)} · Status: {sos.status}
                    {sos.resolvedReason ? ` · Resolved note: ${sos.resolvedReason}` : ''}
                  </div>
                  {sos.lat !== undefined && sos.lng !== undefined && (
                    <a
                      href={buildGoogleMapsUrl(sos.lat, sos.lng)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#DC2626] dark:text-rose-300 font-semibold hover:underline"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>
                        SOS Pin: {sos.lat.toFixed(5)}, {sos.lng.toFixed(5)}
                      </span>
                    </a>
                  )}
                </div>
                <div className="flex gap-1.5">
                  {sos.status === 'open' && (
                    <button
                      type="button"
                      onClick={() =>
                        safeUpdateDoc('riderSOS', sos.id, {
                          status: 'acknowledged',
                          updatedAt: new Date().toISOString(),
                        })
                      }
                      className="h-8 px-3 rounded-lg bg-[#D97706] hover:bg-amber-700 text-white font-semibold cursor-pointer"
                    >
                      Acknowledge
                    </button>
                  )}
                  {sos.status !== 'resolved' && (
                    <button
                      type="button"
                      onClick={() =>
                        safeUpdateDoc('riderSOS', sos.id, {
                          status: 'resolved',
                          resolvedBy: user?.email || 'admin',
                          updatedAt: new Date().toISOString(),
                        })
                      }
                      className="h-8 px-3 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                    >
                      Resolve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Register / Approve Rider & Live Fleet */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="space-y-4">
          <form
            onSubmit={handleAddRider}
            className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3"
          >
            <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#2563EB]" />
              <span>Register Rider</span>
            </h3>
            <p className="text-xs text-[#667085] dark:text-slate-400">
              Riders who sign in via the Rider Web App or Android App appear automatically as Pending for one-click approval.
            </p>
            <input
              type="text"
              value={rName}
              onChange={(e) => setRName(e.target.value)}
              placeholder="Rider name"
              className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
              required
            />
            <input
              type="tel"
              value={rPhone}
              onChange={(e) => setRPhone(e.target.value)}
              placeholder="Phone (03XXXXXXXXX)"
              className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
              required
            />
            <input
              type="email"
              value={rEmail}
              onChange={(e) => setREmail(e.target.value)}
              placeholder="Google Email (optional)"
              className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            />
            <input
              type="text"
              value={rPlate}
              onChange={(e) => setRPlate(e.target.value)}
              placeholder="Bike / Plate number"
              className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            />
            <button
              type="submit"
              className="w-full h-9 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs cursor-pointer transition"
            >
              Add &amp; Approve Rider
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-2 text-xs">
            <div className="font-bold text-[#172033] dark:text-white">Rider App Policy Controls</div>
            <label className="flex items-center justify-between gap-2 text-[#344054] dark:text-slate-300 cursor-pointer">
              <span>Allow Rider Accept / Decline Step</span>
              <input
                type="checkbox"
                checked={Boolean(settings.riderCanAcceptDecline)}
                onChange={(e) =>
                  void safeSetDoc('restaurantSettings', 'default', {
                    name: settings.name,
                    riderCanAcceptDecline: e.target.checked,
                    updatedAt: new Date().toISOString(),
                  })
                }
                className="w-4 h-4 accent-[#2563EB]"
              />
            </label>
          </div>
        </div>

        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">
            Riders, Approval &amp; Live Location
          </h3>
          {riderMetrics.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-slate-400 py-8 text-center">
              No riders registered yet. Riders signing in via the Rider App or added here appear automatically.
            </p>
          ) : (
            <div className="space-y-2.5">
              {riderMetrics.map(({rider, totalAssigned, deliveredCount, riderReviews, reviewCount, avgRating}) => {
                const isRevOpen = expandedRiderReviewsId === rider.id;
                return (
                  <div
                    key={rider.id}
                    className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3.5 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="font-bold text-sm text-[#172033] dark:text-white flex flex-wrap items-center gap-2">
                          <span>{rider.name}</span>
                          <span className="font-mono text-xs text-[#2563EB] dark:text-blue-400">{rider.phone}</span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              rider.status === 'approved'
                                ? 'bg-emerald-50 dark:bg-emerald-500/20 text-[#16A34A] dark:text-emerald-300'
                                : rider.status === 'pending'
                                ? 'bg-amber-50 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-300'
                                : 'bg-red-50 dark:bg-rose-500/20 text-[#DC2626] dark:text-rose-300'
                            }`}
                          >
                            {rider.status}
                          </span>
                          {reviewCount > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-200 text-[11px] font-bold tabular-nums">
                              <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                              <span>{avgRating} ({reviewCount})</span>
                            </span>
                          )}
                        </div>
                        <div className="text-[#667085] dark:text-slate-400">
                          {rider.vehicleType || 'Bike'} · Plate: {rider.plateNumber || '—'} · Assigned: {totalAssigned} · Delivered: {deliveredCount} · Last seen:{' '}
                          {formatKarachiTime(rider.lastSeenAt)}
                        </div>
                        {rider.lastLat !== undefined && rider.lastLng !== undefined && (
                          <a
                            href={buildGoogleMapsUrl(rider.lastLat, rider.lastLng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#2563EB] dark:text-blue-400 font-medium hover:underline"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                            <span>
                              Pin: {rider.lastLat.toFixed(5)}, {rider.lastLng.toFixed(5)}
                              {rider.locationAccuracyMeters !== undefined ? ` (±${Math.round(rider.locationAccuracyMeters)}m)` : ''}
                            </span>
                          </a>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(() => {
                          const freshness = getLocationFreshness(rider.lastSeenAt);
                          return (
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                freshness.status === 'live'
                                  ? 'bg-emerald-50 dark:bg-emerald-500/15 text-[#16A34A] dark:text-emerald-300'
                                  : freshness.status === 'stale'
                                    ? 'bg-amber-50 dark:bg-amber-500/15 text-[#D97706] dark:text-amber-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-[#667085] dark:text-slate-400'
                              }`}
                            >
                              GPS {freshness.status.toUpperCase()} · {freshness.label}
                            </span>
                          );
                        })()}
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            rider.isOnline
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-[#16A34A] dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-[#667085] dark:text-slate-400'
                          }`}
                        >
                          {rider.isOnline ? 'Online' : 'Offline'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setExpandedRiderReviewsId(isRevOpen ? null : rider.id)}
                          className={`h-8 px-2.5 rounded-lg border font-semibold cursor-pointer inline-flex items-center gap-1 transition ${
                            isRevOpen
                              ? 'bg-[#D97706] text-white border-[#D97706]'
                              : 'bg-white dark:bg-slate-900 border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-amber-200 hover:bg-slate-50'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5" />
                          <span>Reviews ({reviewCount})</span>
                        </button>
                        {rider.status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() =>
                              safeUpdateDoc('riders', rider.id, {
                                status: 'approved',
                                updatedAt: new Date().toISOString(),
                              })
                            }
                            className="h-8 px-2.5 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            safeUpdateDoc('riders', rider.id, {
                              status: rider.status === 'suspended' ? 'approved' : 'suspended',
                              updatedAt: new Date().toISOString(),
                            })
                          }
                          className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-300 font-semibold hover:bg-slate-100 cursor-pointer transition"
                        >
                          {rider.status === 'suspended' ? 'Reinstate' : 'Suspend'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeletingRider(rider);
                            setDeleteRiderReason('');
                          }}
                          className="h-8 px-2.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-[#DC2626] dark:text-rose-300 font-semibold hover:bg-rose-100 cursor-pointer transition inline-flex items-center gap-1"
                          title="Permanently Delete Rider Profile"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>

                    {isRevOpen && (
                      <div className="border-t border-[#E5E7EB] dark:border-slate-800 pt-2.5 space-y-2">
                        {riderReviews.length === 0 ? (
                          <p className="text-[#667085] dark:text-slate-400 text-[11px]">
                            No customer reviews received for {rider.name} yet.
                          </p>
                        ) : (
                          riderReviews.map((rev) => (
                            <div
                              key={rev.id}
                              className="rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 p-2.5 space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-bold text-[#172033] dark:text-white flex items-center gap-2">
                                  <span>{rev.customerName || 'Customer'}</span>
                                  <span className="font-mono text-[11px] text-[#2563EB]">#{rev.orderNumber}</span>
                                  {rev.viaWhatsApp && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/20 text-[#16A34A] dark:text-emerald-300 text-[10px]">
                                      <MessageCircle className="w-2.5 h-2.5" />
                                      <span>WhatsApp</span>
                                    </span>
                                  )}
                                </div>
                                <div className="text-[#D97706] font-bold tabular-nums">
                                  {'★'.repeat(rev.riderRating || 0)}
                                  {'☆'.repeat(Math.max(0, 5 - (rev.riderRating || 0)))} ({rev.riderRating}/5)
                                </div>
                              </div>
                              {rev.riderTags && rev.riderTags.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {rev.riderTags.map((tg) => (
                                    <span
                                      key={tg}
                                      className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-200 text-[10px] font-semibold"
                                    >
                                      {tg}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {rev.riderComment && (
                                <p className="text-[#344054] dark:text-slate-300 leading-relaxed">{rev.riderComment}</p>
                              )}
                              <div className="text-[10px] text-[#667085] dark:text-slate-500">
                                {formatKarachiTime(rev.createdAt)}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Rider Assignment History */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
        <h3 className="text-sm font-bold text-[#172033] dark:text-white">
          Rider Delivery Assignments ({riderAssignments.length})
        </h3>
        {riderAssignments.length === 0 ? (
          <p className="text-xs text-[#667085] dark:text-slate-400">No delivery assignments yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                  <th className="py-2 px-3">Order #</th>
                  <th className="py-2 px-3">Rider</th>
                  <th className="py-2 px-3">Customer / Address</th>
                  <th className="py-2 px-3">Status &amp; Notes</th>
                  <th className="py-2 px-3 text-right">COD Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                {riderAssignments.slice(0, 20).map((a) => (
                  <tr key={a.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-mono font-semibold text-[#172033] dark:text-white">{a.orderNumber}</td>
                    <td className="py-2.5 px-3 text-[#344054] dark:text-slate-200 font-medium">
                      {a.riderName} ({a.riderPhone})
                    </td>
                    <td className="py-2.5 px-3 text-[#667085] dark:text-slate-400">
                      {a.customerPhone} · {a.deliveryAddress}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="text-[#2563EB] dark:text-blue-400 font-semibold capitalize">
                        {String(a.status || 'assigned').replace(/_/g, ' ')}
                      </span>
                      {(a.failureReason || a.declineReason || a.cashMismatchNote) && (
                        <div className="text-[11px] text-[#D97706] dark:text-amber-300">
                          {a.failureReason || a.declineReason || a.cashMismatchNote}
                        </div>
                      )}
                      {a.collectedCashPkr !== undefined && (
                        <div className="text-[11px] text-[#16A34A] dark:text-emerald-300">
                          Collected: {formatPkr(a.collectedCashPkr)}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-[#172033] dark:text-white">
                      {formatPkr(a.totalPkr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Connected Counter & Waiter Devices (Sync Freshness Oversight) */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#2563EB]" />
              <span>Connected Operations Devices &amp; Sync Freshness ({deviceSyncStates.length})</span>
            </h3>
            <p className="text-xs text-[#667085] dark:text-slate-400">
              Live heartbeat and offline outbox queue monitoring for Counter, Waiter, and Rider devices.
            </p>
          </div>
        </div>
        {deviceSyncStates.length === 0 ? (
          <p className="text-xs text-[#667085] dark:text-slate-400">
            No Counter or Waiter device heartbeats recorded yet. Devices report automatically once opened.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {deviceSyncStates.map((dev) => {
              const freshness = getLocationFreshness(dev.lastHeartbeatAt || dev.lastSeenAt);
              const pendingCount = dev.pendingOutboxCount ?? dev.pendingOpsCount ?? 0;
              const online = dev.isOnline ?? dev.online ?? false;
              const roleLabel = dev.role || dev.appRole;
              return (
                <div
                  key={dev.id}
                  className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#172033] dark:text-white capitalize">
                      {roleLabel} · {dev.userName || dev.userEmail || dev.id.slice(0, 12)}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                        freshness.status === 'live' && online
                          ? 'bg-emerald-50 dark:bg-emerald-500/20 text-[#16A34A] dark:text-emerald-300'
                          : freshness.status === 'stale'
                            ? 'bg-amber-50 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-[#667085] dark:text-slate-400'
                      }`}
                    >
                      {online ? freshness.status.toUpperCase() : 'OFFLINE'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-slate-400 flex flex-wrap items-center justify-between gap-1">
                    <span>Pending outbox: <strong className={pendingCount > 0 ? 'text-[#D97706]' : 'text-[#16A34A]'}>{pendingCount}</strong></span>
                    <span>Heartbeat: {freshness.label}</span>
                  </div>
                  {dev.lastError && (
                    <div className="text-[11px] text-[#DC2626] dark:text-rose-300 truncate">{dev.lastError}</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {/* Delete Rider Confirmation Modal */}
      {deletingRider && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-500/40 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#DC2626] dark:text-rose-300 flex items-center gap-2">
                <Trash2 className="w-5 h-5" />
                <span>Delete Rider Profile</span>
              </h3>
              <button
                type="button"
                onClick={() => setDeletingRider(null)}
                className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-700 dark:text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#667085] dark:text-slate-300 leading-relaxed">
              Are you sure you want to permanently delete rider <strong className="text-[#172033] dark:text-white">{deletingRider.name}</strong> ({deletingRider.phone})? This will remove the rider from Firestore and clear fleet assignments. An immutable audit log entry will be saved.
            </p>
            <div>
              <label className="text-[11px] font-semibold text-[#667085] dark:text-slate-400 block mb-1">
                Reason for Deletion (Optional)
              </label>
              <input
                type="text"
                value={deleteRiderReason}
                onChange={(e) => setDeleteRiderReason(e.target.value)}
                placeholder="e.g. Left service, duplicate account, request"
                className="w-full h-9 px-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeletingRider(null)}
                className="h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingRider}
                onClick={async () => {
                  setIsDeletingRider(true);
                  try {
                    await deleteRiderProfile(deletingRider.id, deleteRiderReason);
                    setDeletingRider(null);
                  } finally {
                    setIsDeletingRider(false);
                  }
                }}
                className="h-10 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-xs cursor-pointer disabled:opacity-50"
              >
                {isDeletingRider ? 'Deleting...' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
