import type {LanguageMode, RiderAssignment} from '../types';
import {isRiderAuthorizedForCustomerDetails} from './orderStateMachine';

/**
 * Rider-easy (Zahid hukum 27 Dec raat): rider ko sirf agla kaam bara dikhe,
 * aik bara button, pata, call, raasta, aur baqi COD sirf baqi paisa.
 * Zaban sirf English ya Urdu script, Roman Urdu app mein nahi.
 * Ye pure helper hai, asal transition maujooda RiderApp handler hi karta hai.
 */

export type RiderNextAction = 'pickup' | 'delivered' | 'done';

export interface RiderNextStep {
  action: RiderNextAction;
  /** Bara button label, chuni hui zaban mein. */
  buttonLabel: string;
  /** Agla kaam aik jumle mein, bara text. */
  headline: string;
  /** Sirf baqi paisa jo customer se lena hai, total sale kabhi nahi. */
  codDuePkr: number;
  codLabel: string;
  callLabel: string;
  routeLabel: string;
  backLabel: string;
  addressLabel: string;
  /** Customer tafseel accept ke baad hi, maujooda bandish waisi ki waisi. */
  detailsUnlocked: boolean;
}

const COPY = {
  en: {
    pickupHeadline: 'Pick up this order',
    pickupButton: 'Picked up, on the way',
    deliveredHeadline: 'Deliver this order',
    deliveredButton: 'Delivered',
    doneHeadline: 'No next step',
    doneButton: 'Done',
    collect: (amount: string) => `Collect Rs ${amount} cash`,
    noCash: 'Paid online. Do not collect cash.',
    call: 'Call',
    route: 'Route',
    back: 'Back',
    address: 'Address',
  },
  ur: {
    pickupHeadline: 'یہ آرڈر اٹھائیں',
    pickupButton: 'اٹھا لیا، راستے میں ہوں',
    deliveredHeadline: 'یہ آرڈر پہنچائیں',
    deliveredButton: 'پہنچا دیا',
    doneHeadline: 'اگلا کام کوئی نہیں',
    doneButton: 'مکمل',
    collect: (amount: string) => `${amount} روپے نقد لیں`,
    noCash: 'آن لائن ادا شدہ ہے۔ نقد نہ لیں۔',
    call: 'کال کریں',
    route: 'راستہ',
    back: 'واپس',
    address: 'پتہ',
  },
} as const;

/**
 * Baqi COD: pehle assignment par likha codDuePkr, phir remainingBalancePkr,
 * phir total minus paid. Paid online ho to zero. Total sale rider ko
 * kabhi nahi dikhti, sirf lena wala baqi paisa dikhta hai.
 */
export function riderCodDuePkr(
  assignment: Pick<RiderAssignment, 'paymentStatus' | 'totalPkr'> & {
    codDuePkr?: number | null;
    remainingBalancePkr?: number | null;
    paidPkr?: number | null;
  },
): number {
  const status = String(assignment.paymentStatus || '').trim().toLowerCase();
  if (status === 'paid') return 0;
  const due = Number(assignment.codDuePkr);
  if (Number.isFinite(due) && due >= 0 && assignment.codDuePkr != null) {
    return Math.round(due);
  }
  const remaining = Number(assignment.remainingBalancePkr);
  if (Number.isFinite(remaining) && remaining >= 0 && assignment.remainingBalancePkr != null) {
    return Math.round(remaining);
  }
  const total = Math.max(0, Math.round(Number(assignment.totalPkr || 0)));
  const paid = Math.max(0, Math.round(Number(assignment.paidPkr || 0)));
  return Math.max(0, total - paid);
}

export function riderNextStep(
  assignment: Pick<RiderAssignment, 'status' | 'paymentStatus' | 'totalPkr'> & {
    codDuePkr?: number | null;
    remainingBalancePkr?: number | null;
    paidPkr?: number | null;
  },
  language: LanguageMode = 'en',
): RiderNextStep {
  const copy = language === 'ur' ? COPY.ur : COPY.en;
  const status = String(assignment.status || '').trim().toLowerCase();
  const action: RiderNextAction =
    status === 'picked_up' || status === 'arrived_customer'
      ? 'delivered'
      : status === 'delivered' || status === 'cancelled' || status === 'failed' || status === 'declined'
        ? 'done'
        : 'pickup';
  const codDuePkr = riderCodDuePkr(assignment);
  return {
    action,
    buttonLabel:
      action === 'pickup' ? copy.pickupButton : action === 'delivered' ? copy.deliveredButton : copy.doneButton,
    headline:
      action === 'pickup' ? copy.pickupHeadline : action === 'delivered' ? copy.deliveredHeadline : copy.doneHeadline,
    codDuePkr,
    codLabel:
      codDuePkr > 0 ? copy.collect(codDuePkr.toLocaleString('en-PK')) : copy.noCash,
    callLabel: copy.call,
    routeLabel: copy.route,
    backLabel: copy.back,
    addressLabel: copy.address,
    detailsUnlocked: isRiderAuthorizedForCustomerDetails(assignment.status),
  };
}
