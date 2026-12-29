import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarCheck2,
  CheckCircle2,
  ChevronRight,
  Clock,
  Edit3,
  ExternalLink,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Smartphone,
  Star,
  Trash2,
  Truck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, getKarachiDateKey, sanitizeId} from '../lib/format';
import {buildGoogleMapsUrl} from '../lib/locationSharing';
import {getLocationFreshness} from '../lib/orderStateMachine';
import {StaffHistoryAndResetView} from './StaffHistoryAndResetView';
import type {
  AttendanceRecord,
  CashHandoverStatus,
  OrderReview,
  RiderAssignment,
  RiderRecord,
  StaffMember,
} from '../types';

type StaffSubScreen = 'home' | 'attendance' | 'add_staff' | 'payroll';

export const StaffView: React.FC = () => {
  const {user, staff, attendance, safeSetDoc, safeUpdateDoc, pushToast} = useAdminData();

  const [subScreen, setSubScreen] = useState<StaffSubScreen>('home');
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
    setSubScreen('attendance');
  };

  const markAttendance = async (member: StaffMember, status: AttendanceRecord['status']) => {
    const id = `${member.id}_${dateKey}`;
    const nowTime = new Date().toLocaleTimeString('en-PK', {
      timeZone: 'Asia/Karachi',
      hour: '2-digit',
      minute: '2-digit',
    });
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
  const markedTodayCount = useMemo(
    () => staff.filter((s) => attendance.some((a) => a.staffId === s.id && a.dateKey === dateKey)).length,
    [staff, attendance, dateKey],
  );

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

  const totalPayrollPkr = useMemo(
    () => payrollPreview.reduce((sum, p) => sum + p.payable, 0),
    [payrollPreview],
  );

  const subTitles: Record<Exclude<StaffSubScreen, 'home'>, string> = {
    attendance: 'Daily Attendance Sheet',
    add_staff: 'Add Staff Member',
    payroll: `Monthly Payroll (${monthPrefix})`,
  };

  return (
    <div className="space-y-4">
      {subScreen !== 'home' && (
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSubScreen('home')}
              className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] text-[var(--ds-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Staff</span>
            </button>
            <h2 className="text-sm font-bold text-[var(--ds-text)] truncate">{subTitles[subScreen]}</h2>
          </div>
        </div>
      )}

      {subScreen === 'home' && (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Staff</div>
              <div className="text-xl font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {staff.length}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Marked Today</div>
              <div className="text-xl font-bold tabular-nums text-[#16A34A] dark:text-emerald-400 mt-0.5">
                {markedTodayCount}/{staff.length}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">Est. Payroll</div>
              <div className="text-base sm:text-xl font-bold font-mono tabular-nums text-[#2563EB] dark:text-blue-400 mt-0.5 truncate">
                {formatPkr(totalPayrollPkr)}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl divide-y divide-stone-200 dark:divide-slate-800 overflow-hidden shadow-xs">
            <button
              type="button"
              onClick={() => setSubScreen('attendance')}
              className="w-full px-4 py-3.5 hover:bg-stone-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left cursor-pointer transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-[#16A34A] dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <CalendarCheck2 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    Daily Attendance Sheet
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {markedTodayCount}/{staff.length} marked · {dateKey}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setSubScreen('add_staff')}
              className="w-full px-4 py-3.5 hover:bg-stone-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left cursor-pointer transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                  <UserPlus className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    Add Staff Member
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    Create waiter, cashier, kitchen or manager profile
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setSubScreen('payroll')}
              className="w-full px-4 py-3.5 hover:bg-stone-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left cursor-pointer transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-[#D97706] dark:text-amber-400 flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    Monthly Payroll Estimate ({monthPrefix})
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    Total earned estimate: {formatPkr(totalPayrollPkr)}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          </div>
        </>
      )}

      {subScreen === 'add_staff' && (
        <form
          onSubmit={handleAddStaff}
          className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 sm:p-5 space-y-3 max-w-lg"
        >
          <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-[#2563EB]" />
            <span>New Staff Profile</span>
          </h3>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full name"
            className="w-full h-10 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            required
          />
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="h-10 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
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
              className="h-10 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
          </div>
          <input
            type="number"
            value={salary}
            onChange={(e) => setSalary(e.target.value)}
            placeholder="Monthly base salary PKR"
            className="w-full h-10 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
          />
          <button
            type="submit"
            className="w-full h-10 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-4 h-4" />
            <span>Save Staff Profile</span>
          </button>
        </form>
      )}

      {subScreen === 'attendance' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">Mark Attendance</h3>
            <input
              type="date"
              value={dateKey}
              onChange={(e) => setDateKey(e.target.value)}
              className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            />
          </div>

          {staff.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-slate-400 py-8 text-center">No staff members added yet.</p>
          ) : (
            <div className="space-y-2.5">
              {staff.map((member) => {
                const todayRec = attendance.find((a) => a.staffId === member.id && a.dateKey === dateKey);
                return (
                  <div
                    key={member.id}
                    className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-[#172033] dark:text-white">
                          {member.name}{' '}
                          <span className="font-normal text-[#667085] dark:text-slate-400">· {member.role}</span>
                        </div>
                        <div className="text-[11px] text-[#667085] dark:text-slate-400">
                          Status:{' '}
                          <strong className="text-[#2563EB] dark:text-blue-300 capitalize">
                            {(todayRec?.status || 'Unmarked').replace('_', ' ')}
                          </strong>
                          {todayRec?.clockIn ? ` · In ${todayRec.clockIn}` : ''}
                        </div>
                      </div>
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
                    <div className="flex flex-wrap gap-1.5">
                      {(['present', 'late', 'half_day', 'absent', 'leave'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => markAttendance(member, st)}
                          className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold capitalize cursor-pointer border transition ${
                            todayRec?.status === st
                              ? 'bg-[#2563EB] text-white border-[#2563EB]'
                              : 'bg-white dark:bg-slate-900 border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {st.replace('_', ' ')}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subScreen === 'payroll' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Monthly Attendance &amp; Payroll ({monthPrefix})
            </h3>
            <span className="font-mono font-bold text-sm text-[#2563EB] dark:text-blue-400">
              {formatPkr(totalPayrollPkr)}
            </span>
          </div>

          {/* Mobile cards */}
          <div className="sm:hidden space-y-2">
            {payrollPreview.map((p) => (
              <div
                key={p.member.id}
                className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-[#172033] dark:text-white">
                    {p.member.name}{' '}
                    <span className="font-normal text-[#667085] dark:text-slate-400">· {p.member.role}</span>
                  </div>
                  <div className="font-mono font-bold text-[#2563EB] dark:text-blue-400">
                    {formatPkr(p.payable)}
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#667085] dark:text-slate-400 font-mono">
                  <span>Base: {formatPkr(p.member.salaryBasePkr)}</span>
                  <span>
                    <strong className="text-[#16A34A]">{p.fullDays}F</strong> ·{' '}
                    <strong className="text-[#D97706]">{p.halfDays}H</strong> ·{' '}
                    <strong className="text-[#DC2626]">{p.absents}A</strong>
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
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
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#16A34A] font-semibold">
                      {p.fullDays}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#D97706] font-semibold">
                      {p.halfDays}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#DC2626] font-semibold">
                      {p.absents}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#2563EB] dark:text-blue-400">
                      {formatPkr(p.payable)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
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

type RiderSubScreen = 'home' | 'fleet' | 'cod' | 'add_rider' | 'assignments' | 'reviews' | 'sos' | 'devices' | 'history' | 'reset';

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
    deleteRiderProfile,
    pushToast,
  } = useAdminData();

  const [subScreen, setSubScreen] = useState<RiderSubScreen>('home');
  const [rName, setRName] = useState('');
  const [rPhone, setRPhone] = useState('');
  const [rPlate, setRPlate] = useState('');
  const [rEmail, setREmail] = useState('');
  const [expandedRiderReviewsId, setExpandedRiderReviewsId] = useState<string | null>(null);
  const [ledgerFilter, setLedgerFilter] = useState<
    'all' | 'with_rider' | 'submitted_by_rider' | 'received_at_counter' | 'disputed'
  >('all');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [deletingRider, setDeletingRider] = useState<RiderRecord | null>(null);
  const [deleteRiderReason, setDeleteRiderReason] = useState('');
  const [isDeletingRider, setIsDeletingRider] = useState(false);
  const [editingRider, setEditingRider] = useState<RiderRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editVehicle, setEditVehicle] = useState('Bike');
  const [editPlate, setEditPlate] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [isSavingRiderEdit, setIsSavingRiderEdit] = useState(false);

  // K1: Admin rider PIN set/reset. PIN server par hash mein jata hai,
  // yahan sirf aik dafa likha jata hai, save ya dikhaya nahi jata.
  const handleSetRiderPin = async (rider: RiderRecord) => {
    const pin = window.prompt(
      `Set Rider PIN for ${rider.name} (4 to 6 digits, not 1234 or 1111). Tell the rider this PIN.`,
      '',
    );
    if (pin === null) return;
    const clean = pin.trim();
    if (!/^\d{4,6}$/.test(clean)) {
      pushToast('warning', 'PIN must be 4 to 6 digits.');
      return;
    }
    try {
      const idToken = user ? await user.getIdToken().catch(() => null) : null;
      if (!idToken) {
        pushToast('warning', 'Sign in as Admin again, then set the PIN.');
        return;
      }
      const res = await fetch(`/api/admin/riders/${encodeURIComponent(rider.id)}/pin`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${idToken}`},
        body: JSON.stringify({pin: clean}),
      });
      const data = (await res.json().catch(() => ({}))) as {ok?: boolean; error?: string};
      if (!res.ok || !data.ok) {
        pushToast('warning', data.error || 'PIN was not set.');
        return;
      }
      pushToast('success', `PIN set for ${rider.name}. Tell the rider this PIN.`);
    } catch {
      pushToast('warning', 'PIN was not set, check the network.');
    }
  };

  const handleAddRider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rName.trim() || !rPhone.trim()) return;
    const id = `rider_${sanitizeId(rPhone)}`;
    const nowIso = new Date().toISOString();
    const rider: RiderRecord = {
      id,
      email: rEmail.trim().toLowerCase() || undefined,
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
    setSubScreen('fleet');
  };

  const riderMetrics = useMemo(() => {
    return riders.map((r) => {
      const assigned = riderAssignments.filter((a) => a.riderId === r.id || (r.uid && a.riderId === r.uid) || a.riderDocId === r.id || (r.email && a.riderEmail && a.riderEmail.toLowerCase() === r.email.toLowerCase()));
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

  const onlineCount = useMemo(() => riders.filter((r) => r.isOnline).length, [riders]);
  const pendingCount = useMemo(() => riders.filter((r) => r.status === 'pending').length, [riders]);
  const openSosCount = useMemo(() => riderSOS.filter((s) => s.status !== 'resolved').length, [riderSOS]);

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

  const subTitles: Record<Exclude<RiderSubScreen, 'home'>, string> = {
    fleet: `Riders List & Approval (${riders.length})`,
    cod: 'COD Cash Handover Ledger',
    add_rider: 'Register New Rider',
    assignments: `Delivery Assignments (${riderAssignments.length})`,
    reviews: `Rider Reviews (${totalRiderReviews})`,
    sos: `Rider SOS Alerts (${riderSOS.length})`,
    devices: 'Devices & Rider Policy',
    history: 'Unified History (Riders · Counter · Waiters)',
    reset: 'Fresh Start & Reset Data',
  };

  return (
    <div className="space-y-4">
      {subScreen !== 'home' && (
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSubScreen('home')}
              className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] text-[var(--ds-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Riders</span>
            </button>
            <h2 className="text-sm font-bold text-[var(--ds-text)] truncate">{subTitles[subScreen]}</h2>
          </div>
          {onOpenRiderApp && (
            <button
              type="button"
              onClick={onOpenRiderApp}
              className="h-8 px-2.5 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <ExternalLink className="w-3 h-3" />
              <span className="hidden sm:inline">Rider App</span>
            </button>
          )}
        </div>
      )}

      {/* HOME HUB */}
      {subScreen === 'home' && (
        <>
          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 text-[#16A34A] dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Truck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  Riders &amp; COD Control
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  Tap a button below to open its full list or ledger.
                </p>
              </div>
            </div>
            {onOpenRiderApp && (
              <button
                type="button"
                onClick={onOpenRiderApp}
                className="h-9 px-3.5 rounded-xl bg-[#16A34A] hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition shrink-0"
              >
                <Truck className="w-3.5 h-3.5" />
                <span>Open Rider App</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Online Riders</div>
              <div className="text-xl font-bold tabular-nums text-[#16A34A] dark:text-emerald-400 mt-0.5">
                {onlineCount}/{riders.length}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Pending Approval</div>
              <div className={`text-xl font-bold tabular-nums mt-0.5 ${pendingCount > 0 ? 'text-[#D97706]' : 'text-slate-900 dark:text-white'}`}>
                {pendingCount}
              </div>
            </div>
            <div className="rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 p-3">
              <div className="text-[11px] font-medium text-[#D97706] dark:text-amber-300">With Riders</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#D97706] dark:text-amber-200 mt-0.5 truncate">
                {formatPkr(cashLedger.pendingWithRidersPkr)}
              </div>
            </div>
            <div className="rounded-xl bg-blue-50/70 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 p-3">
              <div className="text-[11px] font-medium text-[#2563EB] dark:text-blue-300">Submitted / Verify</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#2563EB] dark:text-blue-200 mt-0.5 truncate">
                {formatPkr(cashLedger.submittedByRidersPkr)}
              </div>
            </div>
          </div>

          {openSosCount > 0 && (
            <button
              type="button"
              onClick={() => setSubScreen('sos')}
              className="w-full rounded-2xl bg-red-50 dark:bg-rose-950/40 border border-red-300 dark:border-rose-500/50 px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0 text-[#DC2626] dark:text-rose-200">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-bold truncate">Open SOS Alerts ({openSosCount})</div>
                  <div className="text-xs opacity-90 truncate">Tap to view coordinates &amp; resolve</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#DC2626] shrink-0" />
            </button>
          )}

          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl divide-y divide-stone-200 dark:divide-slate-800 overflow-hidden shadow-xs">
            {[
              {
                id: 'fleet' as const,
                label: `Riders List & Approval (${riders.length})`,
                sub: `${pendingCount} pending · ${onlineCount} online · Edit, suspend or delete`,
                icon: <Truck className="w-4 h-4 text-[#16A34A] dark:text-emerald-400" />,
                bg: 'bg-emerald-50 dark:bg-emerald-500/15',
              },
              {
                id: 'cod' as const,
                label: 'COD Cash Handover Ledger',
                sub: `${formatPkr(cashLedger.pendingWithRidersPkr + cashLedger.submittedByRidersPkr)} unsettled · ${cashLedger.codList.length} COD order(s)`,
                icon: <Wallet className="w-4 h-4 text-[#D97706] dark:text-amber-400" />,
                bg: 'bg-amber-50 dark:bg-amber-500/15',
              },
              {
                id: 'add_rider' as const,
                label: 'Register New Rider',
                sub: 'Add phone-only or Gmail rider with instant approval',
                icon: <UserPlus className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />,
                bg: 'bg-blue-50 dark:bg-blue-500/15',
              },
              {
                id: 'assignments' as const,
                label: `Delivery Assignments (${riderAssignments.length})`,
                sub: 'Recent rider order history & delivery notes',
                icon: <Clock className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />,
                bg: 'bg-cyan-50 dark:bg-cyan-500/15',
              },
              {
                id: 'reviews' as const,
                label: `Rider Reviews & Ratings (${totalRiderReviews})`,
                sub: 'Customer star ratings & feedback per rider',
                icon: <Star className="w-4 h-4 text-[#D97706] dark:text-amber-400" />,
                bg: 'bg-amber-50 dark:bg-amber-500/15',
              },
              {
                id: 'devices' as const,
                label: `Connected Devices & Policy (${deviceSyncStates.length})`,
                sub: 'Offline sync heartbeats & accept/decline step setting',
                icon: <Smartphone className="w-4 h-4 text-purple-600 dark:text-purple-400" />,
                bg: 'bg-purple-50 dark:bg-purple-500/15',
              },
              {
                id: 'history' as const,
                label: 'Unified History (Riders · Counter · Waiters)',
                sub: 'View, edit & delete all rider, counter & waiter records',
                icon: <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
                bg: 'bg-indigo-50 dark:bg-indigo-500/15',
              },
              {
                id: 'reset' as const,
                label: 'Fresh Start & Reset Data',
                sub: 'Zero out deliveries, cash, expenses, riders & non-owner accounts',
                icon: <RotateCcw className="w-4 h-4 text-red-600 dark:text-rose-400" />,
                bg: 'bg-red-50 dark:bg-rose-500/15',
              },
            ].map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => setSubScreen(row.id)}
                className="w-full px-4 py-3.5 hover:bg-stone-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left cursor-pointer transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${row.bg}`}>
                    {row.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{row.label}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{row.sub}</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        </>
      )}

      {/* SUB-SCREEN: COD LEDGER (Mobile Cards + Desktop Table — Zero Clipping!) */}
      {subScreen === 'cod' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 p-2.5">
              <div className="text-[10px] text-[#667085] dark:text-slate-400 font-medium">Total COD</div>
              <div className="text-sm font-bold text-[#172033] dark:text-white font-mono tabular-nums">
                {formatPkr(cashLedger.totalCollectedPkr)}
              </div>
            </div>
            <div className="rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 p-2.5">
              <div className="text-[10px] text-[#D97706] dark:text-amber-300 font-medium">With Riders</div>
              <div className="text-sm font-bold text-[#D97706] dark:text-amber-200 font-mono tabular-nums">
                {formatPkr(cashLedger.pendingWithRidersPkr)}
              </div>
            </div>
            <div className="rounded-xl bg-blue-50/70 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 p-2.5">
              <div className="text-[10px] text-[#2563EB] dark:text-blue-300 font-medium">Submitted</div>
              <div className="text-sm font-bold text-[#2563EB] dark:text-blue-200 font-mono tabular-nums">
                {formatPkr(cashLedger.submittedByRidersPkr)}
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 p-2.5">
              <div className="text-[10px] text-[#16A34A] dark:text-emerald-300 font-medium">Confirmed</div>
              <div className="text-sm font-bold text-[#16A34A] dark:text-emerald-200 font-mono tabular-nums">
                {formatPkr(cashLedger.receivedAtCounterPkr)}
              </div>
            </div>
            <div className="col-span-2 sm:col-span-1 rounded-xl bg-red-50/70 dark:bg-rose-500/10 border border-red-200 dark:border-rose-500/30 p-2.5">
              <div className="text-[10px] text-[#DC2626] dark:text-rose-300 font-medium">
                Short ({cashLedger.disputedCount})
              </div>
              <div className="text-sm font-bold text-[#DC2626] dark:text-rose-200 font-mono tabular-nums">
                {formatPkr(cashLedger.disputedShortPkr)}
              </div>
            </div>
          </div>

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
                  className={`h-8 px-2.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                    ledgerFilter === key
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[#F8FAFC] dark:bg-slate-800 border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-300'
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
                placeholder="Search order #, rider..."
                className="w-full h-9 ps-8 pe-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
              />
            </div>
          </div>

          {cashLedger.perRiderPending.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {cashLedger.perRiderPending.map((r) => (
                <div
                  key={r.riderName}
                  className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 text-[#B45309] dark:text-amber-200 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 font-bold tabular-nums">
                    <span>
                      {r.riderName} ({r.count})
                    </span>
                    <span className="font-mono">{formatPkr(r.amountPkr)}</span>
                  </div>
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    {r.orders.map((ord) => (
                      <span
                        key={`${r.riderName}_${ord.orderNumber}`}
                        className="px-1.5 py-0.5 rounded bg-white/90 dark:bg-slate-900/70 border border-amber-200 dark:border-amber-500/30 font-mono text-[#172033] dark:text-amber-100"
                      >
                        #{ord.orderNumber} · {formatPkr(ord.amountPkr)}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {cashLedger.filteredList.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-slate-400 py-6 text-center">
              No Cash-on-Delivery rider records match this filter.
            </p>
          ) : (
            <>
              {/* Mobile Cards (Zero Overflow!) */}
              <div className="md:hidden space-y-2.5">
                {cashLedger.filteredList.slice(0, 40).map((a) => {
                  const st = resolveHandoverStatus(a);
                  const expected = Math.round(
                    typeof a.collectedCashPkr === 'number' ? a.collectedCashPkr : a.totalPkr || 0,
                  );
                  const confirmedAmt =
                    typeof a.cashConfirmedPkr === 'number' ? Math.round(a.cashConfirmedPkr) : null;
                  const shortageAmt =
                    confirmedAmt !== null && confirmedAmt < expected ? expected - confirmedAmt : 0;

                  return (
                    <div
                      key={a.id}
                      className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-2 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-[#172033] dark:text-white truncate">
                            #{a.orderNumber || a.orderId}
                          </div>
                          <div className="text-[11px] text-[#667085] dark:text-slate-400">
                            {a.riderName} · {a.customerName || a.customerPhone}
                          </div>
                        </div>
                        <div className="font-mono font-bold text-[#D97706] dark:text-amber-300 shrink-0 tabular-nums">
                          {formatPkr(expected)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E5E7EB] dark:border-slate-800">
                        <div className="space-y-0.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold text-[11px] ${
                              st === 'received_at_counter'
                                ? 'bg-emerald-50 dark:bg-emerald-500/15 text-[#16A34A] dark:text-emerald-300'
                                : st === 'disputed'
                                  ? 'bg-red-50 dark:bg-rose-500/20 text-[#DC2626] dark:text-rose-200'
                                  : st === 'submitted_by_rider'
                                    ? 'bg-blue-50 dark:bg-blue-500/20 text-[#2563EB] dark:text-blue-200'
                                    : st === 'with_rider'
                                      ? 'bg-amber-50 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-200'
                                      : 'bg-slate-100 dark:bg-slate-800 text-[#667085] dark:text-slate-400'
                            }`}
                          >
                            {st === 'received_at_counter'
                              ? 'Confirmed'
                              : st === 'disputed'
                                ? 'Disputed / Short'
                                : st === 'submitted_by_rider'
                                  ? 'Submitted — Verify'
                                  : st === 'with_rider'
                                    ? 'With Rider'
                                    : 'On Delivery'}
                          </span>
                          <div className="text-[10px] text-[#667085] dark:text-slate-400 font-mono">
                            Counted: {confirmedAmt !== null ? formatPkr(confirmedAmt) : '—'}
                            {shortageAmt > 0 ? ` · Short -${formatPkr(shortageAmt)}` : ''}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                      <th className="py-2 px-3">Order #</th>
                      <th className="py-2 px-3">Rider</th>
                      <th className="py-2 px-3">Customer</th>
                      <th className="py-2 px-3 text-right">Expected COD</th>
                      <th className="py-2 px-3">Handover State</th>
                      <th className="py-2 px-3 text-right">Counted / Shortage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ds-border)]">
                    {cashLedger.filteredList.slice(0, 40).map((a) => {
                      const st = resolveHandoverStatus(a);
                      const expected = Math.round(
                        typeof a.collectedCashPkr === 'number' ? a.collectedCashPkr : a.totalPkr || 0,
                      );
                      const confirmedAmt =
                        typeof a.cashConfirmedPkr === 'number' ? Math.round(a.cashConfirmedPkr) : null;
                      const shortageAmt =
                        confirmedAmt !== null && confirmedAmt < expected ? expected - confirmedAmt : 0;

                      return (
                        <tr key={a.id} className="align-top hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-3">
                            <div className="font-mono font-bold text-[#172033] dark:text-white">
                              {a.orderNumber || a.orderId}
                            </div>
                            <div className="text-[11px] text-[#667085] dark:text-slate-400">
                              {formatKarachiTime(a.deliveredAt || a.updatedAt || a.assignedAt)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[#172033] dark:text-slate-200 font-semibold">
                            {a.riderName}
                          </td>
                          <td className="py-2.5 px-3 text-[#667085] dark:text-slate-400">
                            {a.customerName || a.customerPhone}
                          </td>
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
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 dark:bg-rose-500/20 text-[#DC2626] dark:text-rose-200 font-semibold">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>Disputed / Short</span>
                              </span>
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
                            <div className="flex flex-col items-end gap-1.5">
                              <div className="text-[11px] font-mono tabular-nums">
                                Counted: <strong>{confirmedAmt !== null ? formatPkr(confirmedAmt) : '—'}</strong>
                                {shortageAmt > 0 && (
                                  <div className="text-[var(--ds-danger)] font-semibold">
                                    Shortage: -{formatPkr(shortageAmt)}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* SUB-SCREEN: REGISTER NEW RIDER */}
      {subScreen === 'add_rider' && (
        <form
          onSubmit={handleAddRider}
          className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 sm:p-5 space-y-3 max-w-lg"
        >
          <p className="text-xs text-[#667085] dark:text-slate-400">
            Riders who request access from the Rider App also appear under Riders List as Pending.
          </p>
          <input
            type="text"
            value={rName}
            onChange={(e) => setRName(e.target.value)}
            placeholder="Rider name"
            className="w-full h-10 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            required
          />
          <input
            type="tel"
            value={rPhone}
            onChange={(e) => setRPhone(e.target.value)}
            placeholder="Phone (03XXXXXXXXX)"
            className="w-full h-10 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white font-mono"
            required
          />
          <input
            type="email"
            value={rEmail}
            onChange={(e) => setREmail(e.target.value)}
            placeholder="Google Email (optional)"
            className="w-full h-10 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
          />
          <input
            type="text"
            value={rPlate}
            onChange={(e) => setRPlate(e.target.value)}
            placeholder="Bike / Plate number"
            className="w-full h-10 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white uppercase font-mono"
          />
          <button
            type="submit"
            className="w-full h-10 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs cursor-pointer transition"
          >
            Add &amp; Approve Rider
          </button>
        </form>
      )}

      {/* SUB-SCREEN: RIDERS FLEET & APPROVAL */}
      {subScreen === 'fleet' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-3">
          {riderMetrics.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-slate-400 py-8 text-center">
              No riders registered yet.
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
                    <div className="flex flex-wrap items-start justify-between gap-2.5">
                      <div className="space-y-1 min-w-0">
                        <div className="font-bold text-sm text-[#172033] dark:text-white flex flex-wrap items-center gap-1.5">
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
                          {!rider.email && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-blue-50 dark:bg-blue-500/20 text-[#2563EB] dark:text-blue-300">
                              Phone-only
                            </span>
                          )}
                        </div>
                        <div className="text-[#667085] dark:text-slate-400">
                          {rider.vehicleType || 'Bike'} · Plate: {rider.plateNumber || '—'} · {totalAssigned} assigned ·{' '}
                          {deliveredCount} delivered
                        </div>
                        {rider.lastLat !== undefined && rider.lastLng !== undefined && (
                          <a
                            href={buildGoogleMapsUrl(rider.lastLat, rider.lastLng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#2563EB] dark:text-blue-400 font-semibold hover:underline"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                            <span>Open in Google Maps</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {rider.status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => {
                              void safeUpdateDoc('riders', rider.id, {
                                status: 'approved',
                                updatedAt: new Date().toISOString(),
                              });
                              pushToast(
                                'success',
                                rider.status === 'suspended'
                                  ? `${rider.name} reinstated & approved for deliveries.`
                                  : `${rider.name} approved for deliveries.`,
                              );
                            }}
                            className="h-8 px-2.5 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{rider.status === 'suspended' ? 'Reinstate & Approve' : 'Approve'}</span>
                          </button>
                        )}
                        {rider.status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => {
                              void safeUpdateDoc('riders', rider.id, {
                                status: 'suspended',
                                isOnline: false,
                                updatedAt: new Date().toISOString(),
                              });
                              pushToast('warning', `${rider.name} paused — rider access suspended.`);
                            }}
                            className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-300 font-semibold cursor-pointer"
                          >
                            Pause / Suspend
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleSetRiderPin(rider)}
                          className="h-8 px-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-[#B45309] dark:text-amber-300 font-semibold cursor-pointer inline-flex items-center gap-1"
                        >
                          <span>{rider.pinSet ? 'Reset PIN' : 'Set PIN'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingRider(rider);
                            setEditName(rider.name || '');
                            setEditPhone(rider.phone || '');
                            setEditVehicle(rider.vehicleType || 'Bike');
                            setEditPlate(rider.plateNumber || '');
                            setEditEmail(rider.email || '');
                          }}
                          className="h-8 px-2.5 rounded-lg bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 text-[#2563EB] dark:text-blue-300 font-semibold cursor-pointer inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpandedRiderReviewsId(isRevOpen ? null : rider.id)}
                          className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 text-[#D97706] font-semibold cursor-pointer inline-flex items-center gap-1"
                        >
                          <Star className="w-3.5 h-3.5" />
                          <span>{reviewCount > 0 ? `${avgRating} (${reviewCount})` : '0'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeletingRider(rider);
                            setDeleteRiderReason('');
                          }}
                          className="h-8 px-2.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-[#DC2626] dark:text-rose-300 font-semibold cursor-pointer inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {isRevOpen && (
                      <div className="border-t border-[#E5E7EB] dark:border-slate-800 pt-2.5 space-y-2">
                        {riderReviews.length === 0 ? (
                          <p className="text-[#667085] dark:text-slate-400 text-[11px]">
                            No reviews received for {rider.name} yet.
                          </p>
                        ) : (
                          riderReviews.map((rev) => (
                            <div
                              key={rev.id}
                              className="rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 p-2.5 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-[#172033] dark:text-white">
                                  {rev.customerName || 'Customer'} · #{rev.orderNumber}
                                </span>
                                <span className="text-[#D97706] font-bold">
                                  {'★'.repeat(rev.riderRating || 0)} ({rev.riderRating}/5)
                                </span>
                              </div>
                              {rev.riderComment && (
                                <p className="text-[#344054] dark:text-slate-300">{rev.riderComment}</p>
                              )}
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
      )}

      {/* SUB-SCREEN: REVIEWS */}
      {subScreen === 'reviews' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-3">
          {riderMetrics.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-slate-400 py-8 text-center">No riders registered yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {riderMetrics.map(({rider, deliveredCount, reviewCount, avgRating}) => (
                <div
                  key={rider.id}
                  className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#172033] dark:text-white truncate">{rider.name}</div>
                    <div className="text-[11px] text-[#667085] dark:text-slate-400">
                      {rider.isOnline ? 'Online' : 'Offline'} · {deliveredCount} delivered
                    </div>
                  </div>
                  {reviewCount > 0 ? (
                    <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 text-[#D97706] dark:text-amber-200 font-bold tabular-nums shrink-0">
                      <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                      <span>
                        {avgRating} ({reviewCount})
                      </span>
                    </div>
                  ) : (
                    <span className="text-[11px] text-[#667085] shrink-0">0 reviews</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-SCREEN: SOS ALERTS */}
      {subScreen === 'sos' && (
        <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-rose-500/40 rounded-2xl shadow-xs p-4 space-y-2.5">
          {riderSOS.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-slate-400 py-8 text-center">No SOS alerts recorded.</p>
          ) : (
            riderSOS.map((sos) => (
              <div
                key={sos.id}
                className="bg-red-50/50 dark:bg-rose-950/30 border border-red-200 dark:border-rose-500/40 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-bold text-[#172033] dark:text-white">
                    {sos.riderName} ({sos.riderPhone || '—'}) · {sos.reason}
                  </div>
                  <div className="text-[#667085] dark:text-slate-400">
                    {formatKarachiTime(sos.createdAt)} · Status: {sos.status}
                  </div>
                  {sos.lat !== undefined && sos.lng !== undefined && (
                    <a
                      href={buildGoogleMapsUrl(sos.lat, sos.lng)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#DC2626] dark:text-rose-300 font-semibold hover:underline"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>Open in Google Maps</span>
                      <ExternalLink className="w-3 h-3" />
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
                      className="h-8 px-3 rounded-lg bg-[#D97706] text-white font-semibold cursor-pointer"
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
                      className="h-8 px-3 rounded-lg bg-[#16A34A] text-white font-semibold cursor-pointer"
                    >
                      Resolve
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* SUB-SCREEN: UNIFIED HISTORY & FRESH START RESET */}
      {(subScreen === 'history' || subScreen === 'reset') && (
        <StaffHistoryAndResetView initialTab={subScreen === 'reset' ? 'reset' : 'riders'} />
      )}

      {/* SUB-SCREEN: DELIVERY ASSIGNMENTS (Mobile Cards + Desktop Table) */}
      {subScreen === 'assignments' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-3">
          {riderAssignments.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-slate-400 py-8 text-center">No delivery assignments yet.</p>
          ) : (
            <>
              <div className="md:hidden space-y-2">
                {riderAssignments.slice(0, 25).map((a) => (
                  <div
                    key={a.id}
                    className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-[#172033] dark:text-white">#{a.orderNumber}</span>
                      <span className="font-mono font-bold text-[#16A34A] dark:text-emerald-400">
                        {formatPkr(a.totalPkr)}
                      </span>
                    </div>
                    <div className="text-[#344054] dark:text-slate-200 font-medium">{a.riderName}</div>
                    <div className="text-[11px] text-[#667085] dark:text-slate-400 truncate">{a.deliveryAddress}</div>
                    <div className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 capitalize">
                      {String(a.status || 'assigned').replace(/_/g, ' ')}
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                      <th className="py-2 px-3">Order #</th>
                      <th className="py-2 px-3">Rider</th>
                      <th className="py-2 px-3">Customer / Address</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">COD Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                    {riderAssignments.slice(0, 25).map((a) => (
                      <tr key={a.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3 font-mono font-semibold text-[#172033] dark:text-white">
                          {a.orderNumber}
                        </td>
                        <td className="py-2.5 px-3 text-[#344054] dark:text-slate-200 font-medium">
                          {a.riderName} ({a.riderPhone})
                        </td>
                        <td className="py-2.5 px-3 text-[#667085] dark:text-slate-400">
                          {a.customerPhone} · {a.deliveryAddress}
                        </td>
                        <td className="py-2.5 px-3 text-[#2563EB] dark:text-blue-400 font-semibold capitalize">
                          {String(a.status || 'assigned').replace(/_/g, ' ')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-[#172033] dark:text-white">
                          {formatPkr(a.totalPkr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* SUB-SCREEN: DEVICES & POLICY */}
      {subScreen === 'devices' && (
        <div className="space-y-3">
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 text-xs">
            <label className="flex items-center justify-between gap-2 text-[#344054] dark:text-slate-200 font-semibold cursor-pointer">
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

          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-2.5 text-xs">
            <h3 className="font-bold text-[#172033] dark:text-white">
              Connected Devices ({deviceSyncStates.length})
            </h3>
            {deviceSyncStates.length === 0 ? (
              <p className="text-[#667085] dark:text-slate-400">No device heartbeats recorded yet.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {deviceSyncStates.map((dev) => {
                  const freshness = getLocationFreshness(dev.lastHeartbeatAt || dev.lastSeenAt);
                  const pendingCount = dev.pendingOutboxCount ?? dev.pendingOpsCount ?? 0;
                  const online = dev.isOnline ?? dev.online ?? false;
                  const roleLabel = dev.role || dev.appRole;
                  return (
                    <div
                      key={dev.id}
                      className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#172033] dark:text-white capitalize truncate">
                          {roleLabel} · {dev.userName || dev.userEmail || dev.id.slice(0, 12)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase shrink-0 ${
                            online && freshness.status === 'live'
                              ? 'bg-emerald-50 text-[#16A34A]'
                              : 'bg-slate-100 text-[#667085]'
                          }`}
                        >
                          {online ? freshness.status.toUpperCase() : 'OFFLINE'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-slate-400 flex justify-between">
                        <span>Outbox: {pendingCount}</span>
                        <span>{freshness.label}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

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
                className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#667085] dark:text-slate-300 leading-relaxed">
              Permanently delete rider <strong className="text-[#172033] dark:text-white">{deletingRider.name}</strong>{' '}
              ({deletingRider.phone})?
            </p>
            <input
              type="text"
              value={deleteRiderReason}
              onChange={(e) => setDeleteRiderReason(e.target.value)}
              placeholder="Reason (optional)"
              className="w-full h-9 px-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            />
            <div className="grid grid-cols-2 gap-2">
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
                {isDeletingRider ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Rider Modal */}
      {editingRider && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editName.trim() || !editPhone.trim()) return;
              setIsSavingRiderEdit(true);
              try {
                const nowIso = new Date().toISOString();
                await safeUpdateDoc('riders', editingRider.id, {
                  name: editName.trim().slice(0, 120),
                  phone: editPhone.trim().slice(0, 32),
                  vehicleType: (editVehicle.trim() || 'Bike').slice(0, 60),
                  plateNumber: editPlate.trim().toUpperCase().slice(0, 40),
                  ...(editEmail.trim() ? {email: editEmail.trim().toLowerCase().slice(0, 200)} : {}),
                  updatedAt: nowIso,
                });
                pushToast('success', `Updated rider "${editName.trim()}".`);
                setEditingRider(null);
              } finally {
                setIsSavingRiderEdit(false);
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-2xl p-5 space-y-3.5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#172033] dark:text-white flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#2563EB]" />
                <span>Edit Rider Details</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingRider(null)}
                className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="Full Name"
                className="w-full h-9 px-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
              />
              <input
                type="tel"
                required
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                placeholder="Phone Number"
                className="w-full h-9 px-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white font-mono"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={editVehicle}
                  onChange={(e) => setEditVehicle(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
                >
                  <option value="Bike">Bike</option>
                  <option value="Scooter">Scooter</option>
                  <option value="Car">Car</option>
                  <option value="Cycle">Cycle / E-Bike</option>
                </select>
                <input
                  type="text"
                  value={editPlate}
                  onChange={(e) => setEditPlate(e.target.value)}
                  placeholder="Plate Number"
                  className="w-full h-9 px-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white font-mono uppercase"
                />
              </div>
              <input
                type="email"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                placeholder="Optional Google email"
                className="w-full h-9 px-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingRider(null)}
                className="h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingRiderEdit}
                className="h-10 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-extrabold text-xs cursor-pointer disabled:opacity-50"
              >
                {isSavingRiderEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
