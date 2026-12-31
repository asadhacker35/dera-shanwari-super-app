import type {LanguageMode} from '../types';

/**
 * Single-language EN / UR dictionary for internal staff apps.
 * Rule: Never render mixed bracketed labels like "Delivered (ڈیلیور ہو گیا)".
 * Each screen renders either English (LTR) or Urdu (RTL) based on device language.
 */
const STAFF_EN = {
  // Navigation & sections
  navHome: 'Home',
  navOrders: 'Orders',
  navNewOrder: 'New order',
  navTables: 'Tables',
  navDelivery: 'Delivery',
  navMenu: 'Menu',
  navStaff: 'Staff',
  navMoney: 'Money',
  navSettings: 'Settings',
  navMore: 'More',
  navBackToStorefront: 'Customer site',

  // Order stages & actions
  stageNew: 'New',
  stagePreparing: 'Preparing',
  stageReady: 'Ready',
  stageOnWay: 'On the way',
  stageDelivered: 'Delivered',
  stageCompleted: 'Completed',
  stageCancelled: 'Cancelled',
  actionStartPreparing: 'Start preparing',
  actionMarkReady: 'Ready',
  actionAssignRider: 'Assign rider',
  actionHandedOver: 'Handed over',
  actionPickedUp: 'Picked up',
  actionDelivered: 'Delivered',
  actionReceiveCash: 'Receive cash',
  actionComplete: 'Complete',
  actionOpenInCounter: 'Open in Counter',
  actionPrint: 'Print',
  actionReprint: 'Reprint',
  actionSendToKitchen: 'Send to kitchen',
  actionCancel: 'Cancel',
  actionConfirm: 'Confirm',
  actionClose: 'Close',
  actionSave: 'Save',
  actionStartShift: 'Start shift',

  // Rider
  riderTodayJobs: "Today's jobs",
  riderCashInHand: 'Cash in hand',
  riderCurrentJob: 'Current delivery',
  riderNoActiveJob: 'No active delivery',
  riderOnlinePaidBanner: 'ONLINE PAID — do not collect cash',
  riderCollectCodLabel: 'Collect cash',
  riderCallCustomer: 'Call',
  riderWhatsApp: 'WhatsApp',
  riderOpenMap: 'Map',
  riderReportProblem: 'Report problem',
  riderSos: 'SOS',

  // Alerts
  alertsOk: 'Alerts: OK',
  alertsBlocked: 'Sound blocked',
  onlineOrdersPaused: 'Online orders are paused',

  // Auth
  signInWithGoogle: 'Sign in with Google',
  signOut: 'Sign out',
  accessDenied: 'Access denied',

  // Languages
  languageEnglish: 'English',
  languageUrdu: 'اردو',
} as const;

export type StaffCopyKey = keyof typeof STAFF_EN;

const STAFF_UR: Record<StaffCopyKey, string> = {
  // Navigation & sections
  navHome: 'ہوم',
  navOrders: 'آرڈرز',
  navNewOrder: 'نیا آرڈر',
  navTables: 'ٹیبلز',
  navDelivery: 'ڈیلیوری',
  navMenu: 'مینو',
  navStaff: 'عملہ',
  navMoney: 'حساب',
  navSettings: 'ترتیبات',
  navMore: 'مزید',
  navBackToStorefront: 'کسٹمر ویب سائٹ',

  // Order stages & actions
  stageNew: 'نیا',
  stagePreparing: 'تیار ہو رہا ہے',
  stageReady: 'تیار ہے',
  stageOnWay: 'راستے میں',
  stageDelivered: 'پہنچ گیا',
  stageCompleted: 'مکمل',
  stageCancelled: 'منسوخ',
  actionStartPreparing: 'تیاری شروع کریں',
  actionMarkReady: 'تیار ہے',
  actionAssignRider: 'رائیڈر تفویض کریں',
  actionHandedOver: 'حوالے کر دیا',
  actionPickedUp: 'اٹھا لیا',
  actionDelivered: 'پہنچا دیا',
  actionReceiveCash: 'کیش وصول کریں',
  actionComplete: 'مکمل کریں',
  actionOpenInCounter: 'کاؤنٹر میں کھولیں',
  actionPrint: 'پرنٹ',
  actionReprint: 'دوبارہ پرنٹ',
  actionSendToKitchen: 'کچن میں بھیجیں',
  actionCancel: 'منسوخ کریں',
  actionConfirm: 'تصدیق کریں',
  actionClose: 'بند کریں',
  actionSave: 'محفوظ کریں',
  actionStartShift: 'شفٹ شروع کریں',

  // Rider
  riderTodayJobs: 'آج کی ڈیلیوریاں',
  riderCashInHand: 'ہاتھ میں کیش',
  riderCurrentJob: 'موجودہ ڈیلیوری',
  riderNoActiveJob: 'کوئی جاری ڈیلیوری نہیں',
  riderOnlinePaidBanner: 'آن لائن ادا شدہ — کیش نہ لیں',
  riderCollectCodLabel: 'کیش وصول کریں',
  riderCallCustomer: 'کال',
  riderWhatsApp: 'واٹس ایپ',
  riderOpenMap: 'نقشہ',
  riderReportProblem: 'مسئلہ رپورٹ کریں',
  riderSos: 'ایمرجنسی',

  // Alerts
  alertsOk: 'الرٹس: ٹھیک ہیں',
  alertsBlocked: 'آواز بند ہے',
  onlineOrdersPaused: 'آن لائن آرڈرز عارضی طور پر بند ہیں',

  // Auth
  signInWithGoogle: 'گوگل سے سائن ان کریں',
  signOut: 'سائن آؤٹ',
  accessDenied: 'رسائی ممنوع',

  // Languages
  languageEnglish: 'English',
  languageUrdu: 'اردو',
};

export function staffText(key: StaffCopyKey, language: LanguageMode = 'en'): string {
  return language === 'ur' ? STAFF_UR[key] : STAFF_EN[key];
}

export function applyLanguageDirection(language: LanguageMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = language === 'ur' ? 'ur' : 'en';
  document.documentElement.dir = language === 'ur' ? 'rtl' : 'ltr';
}

export function formatRs(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  const rounded = Number.isFinite(num) ? Math.round(num) : 0;
  return `Rs ${rounded.toLocaleString('en-PK')}`;
}
