export type LanguageMode = 'en' | 'ur';

export type AdminRole = 'owner' | 'manager' | 'cashier' | 'counter' | 'waiter' | 'kitchen' | 'accountant';

export type FoodDepartment = 'Pakistani Food' | 'Tandoor' | 'Bar Food' | 'Fast Food';

export const FOOD_DEPARTMENTS: FoodDepartment[] = [
  'Pakistani Food',
  'Tandoor',
  'Bar Food',
  'Fast Food',
];

export function resolveFoodDepartment(item: {
  name?: string;
  categoryName?: string;
  department?: FoodDepartment;
}): FoodDepartment {
  if (item.department && FOOD_DEPARTMENTS.includes(item.department)) {
    return item.department;
  }
  const text = `${item.name || ''} ${item.categoryName || ''}`.toLowerCase();
  if (/roti|naan|nan\b|paratha(?!\s*roll)|kulcha|tandoor|sheermal|taftan|chapati|khamiri|rogni|roghni|garlic naan|sada/i.test(text)) {
    return 'Tandoor';
  }
  if (/burger|zinger|shawarma|wrap|pizza|sandwich|fries|broast|wings|nugget|fast food|snack|roll|pasta|club|calzone|hot shot|crispy/i.test(text)) {
    return 'Fast Food';
  }
  if (/drink|cold drink|beverage|shake|juice|tea|chai|coffee|lassi|water|mineral|kheer|dessert|ice cream|mocktail|bar|pepsi|coke|coca|sprite|7up|fanta|dew|sting|marinda|bottle|soda|fresh lime|margarita|raita|salad|chutney/i.test(text)) {
    return 'Bar Food';
  }
  return 'Pakistani Food';
}

export const MENU_PRIMARY_CATEGORIES = [
  'Fast Food',
  'Tandoor',
  'Bar Food',
  'BBQ',
  'Pakistani Food',
] as const;

export type MenuPrimaryCategory = (typeof MENU_PRIMARY_CATEGORIES)[number];

export type PakistaniFoodSubcategory =
  | 'Karahi'
  | 'Handi'
  | 'Rice & Biryani'
  | 'Daal & Sabzi'
  | 'Traditional';

export interface MenuClassificationResult {
  primaryCategory: MenuPrimaryCategory;
  subcategory?: PakistaniFoodSubcategory | string;
  department: FoodDepartment;
  needsReview: boolean;
  confidence: number;
  reason: string;
}

export function resolveMenuClassification(item: {
  name?: string;
  categoryName?: string;
  primaryCategory?: MenuPrimaryCategory;
  subcategory?: string;
  department?: FoodDepartment;
  categoryNeedsReview?: boolean;
}): MenuClassificationResult {
  if (
    item.primaryCategory &&
    (MENU_PRIMARY_CATEGORIES as readonly string[]).includes(item.primaryCategory)
  ) {
    const inferredSub =
      item.subcategory ||
      (item.primaryCategory === 'Pakistani Food' &&
      /karahi|shinwari|shanwari/i.test(`${item.name || ''} ${item.categoryName || ''}`)
        ? 'Karahi'
        : undefined);
    const flagged = Boolean(item.categoryNeedsReview);
    return {
      primaryCategory: item.primaryCategory,
      subcategory: inferredSub,
      department:
        item.primaryCategory === 'BBQ' ? 'Pakistani Food' : item.primaryCategory,
      needsReview: flagged,
      confidence: flagged ? 0.4 : 1,
      reason: flagged
        ? 'Ambiguous item name — queued for Admin category confirmation'
        : 'Explicitly assigned primary category',
    };
  }

  const nameLower = (item.name || '').trim().toLowerCase();
  const catLower = (item.categoryName || '').trim().toLowerCase();
  const combined = `${nameLower} ${catLower}`.trim();

  if (!combined) {
    return {
      primaryCategory: 'Pakistani Food',
      subcategory: 'Traditional',
      department: 'Pakistani Food',
      needsReview: true,
      confidence: 0.2,
      reason: 'Missing dish and category title',
    };
  }

  // 1. Tandoor
  if (
    /\b(roti|naan|nan|paratha(?!\s*roll)|kulcha|tandoor|sheermal|taftan|chapati|khamiri|roghni|rogni|sada roti|garlic naan|kalwanji naan|cheese naan|tandoori)\b/i.test(
      combined,
    )
  ) {
    return {
      primaryCategory: 'Tandoor',
      department: 'Tandoor',
      needsReview: false,
      confidence: 0.96,
      reason: 'Matched Tandoor bread/oven keywords',
    };
  }

  // 2. BBQ (explicitly separated from Pakistani Food Karahi/Handi)
  if (
    /\b(tikka|seekh|boti|malai boti|bihari|reshmi|gola kabab|chapli|kabab|kebab|bbq|bar b q|chargha|grill|chest piece|leg piece|kastoori|afghani boti)\b/i.test(
      combined,
    )
  ) {
    return {
      primaryCategory: 'BBQ',
      department: 'Pakistani Food',
      needsReview: false,
      confidence: 0.94,
      reason: 'Matched charcoal BBQ & grill keywords',
    };
  }

  // 3. Fast Food
  if (
    /\b(burger|zinger|shawarma|wrap|pizza|sandwich|fries|broast|wings|nugget|fast food|snack|roll|pasta|club|calzone|hot shot|crispy|nuggets|patty|loaded fries|platter)\b/i.test(
      combined,
    )
  ) {
    return {
      primaryCategory: 'Fast Food',
      department: 'Fast Food',
      needsReview: false,
      confidence: 0.94,
      reason: 'Matched Fast Food keywords',
    };
  }

  // 4. Bar Food (Beverages, Shakes, Tea/Chai, Sweets/Desserts, Raita/Salad/Sides)
  if (
    /\b(drink|cold drink|beverage|shake|juice|tea|chai|coffee|lassi|water|mineral|kheer|halwa|dessert|ice cream|mocktail|bar food|pepsi|coke|coca|sprite|7up|fanta|dew|sting|marinda|bottle|soda|fresh lime|margarita|raita|salad|chutney|gulab jamun|kulfi|falooda|mint margarita)\b/i.test(
      combined,
    )
  ) {
    return {
      primaryCategory: 'Bar Food',
      department: 'Bar Food',
      needsReview: false,
      confidence: 0.93,
      reason: 'Matched Bar Food / Drinks / Dessert / Sides keywords',
    };
  }

  // 5. Pakistani Food -> Karahi Subcategory (check first within Pakistani Food)
  if (/karahi|shinwari|shanwari/i.test(combined)) {
    return {
      primaryCategory: 'Pakistani Food',
      subcategory: 'Karahi',
      department: 'Pakistani Food',
      needsReview: false,
      confidence: 0.97,
      reason: 'Matched Karahi inside Pakistani Food',
    };
  }

  // 6. Pakistani Food -> Handi / Rice & Biryani / Daal & Sabzi / Traditional
  if (/handi|makhani|mughlai/i.test(combined)) {
    return {
      primaryCategory: 'Pakistani Food',
      subcategory: 'Handi',
      department: 'Pakistani Food',
      needsReview: false,
      confidence: 0.92,
      reason: 'Matched Handi inside Pakistani Food',
    };
  }
  if (/biryani|pulao|rice|kabuli|chawal|matka/i.test(combined)) {
    return {
      primaryCategory: 'Pakistani Food',
      subcategory: 'Rice & Biryani',
      department: 'Pakistani Food',
      needsReview: false,
      confidence: 0.92,
      reason: 'Matched Rice & Biryani inside Pakistani Food',
    };
  }
  if (/daal|dal|sabzi|chana|palak|bhindi|mix veg|paneer/i.test(combined)) {
    return {
      primaryCategory: 'Pakistani Food',
      subcategory: 'Daal & Sabzi',
      department: 'Pakistani Food',
      needsReview: false,
      confidence: 0.9,
      reason: 'Matched Daal & Sabzi inside Pakistani Food',
    };
  }
  if (
    /mutton|beef|chicken|fish|nihari|haleem|paya|qorma|korma|curry|gosht|kunna|shinwari|pakistani/i.test(
      combined,
    )
  ) {
    return {
      primaryCategory: 'Pakistani Food',
      subcategory: 'Traditional',
      department: 'Pakistani Food',
      needsReview: false,
      confidence: 0.85,
      reason: 'Matched Traditional Pakistani Food keywords',
    };
  }

  // Unrecognized / ambiguous dish title -> route safely to Pakistani Food & flag for Admin review
  return {
    primaryCategory: 'Pakistani Food',
    subcategory: 'Traditional',
    department: item.department || 'Pakistani Food',
    needsReview: true,
    confidence: 0.4,
    reason: 'Ambiguous item name — queued for Admin category confirmation',
  };
}

export type OrderChannel = 'pos_walkin' | 'counter_app' | 'whatsapp' | 'customer_web' | 'phone_call' | 'waiter_app';
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type OrderStatus =
  | 'new'
  | 'pending'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'dispatched'
  | 'delivered'
  | 'completed'
  | 'cancelled';

export type CounterStageKey = 'new' | 'preparing' | 'ready' | 'delivery' | 'completed';
export type CounterSixQueueKey = 'new' | 'preparing' | 'ready' | 'dispatch' | 'cash_due' | 'completed';

export type StaffAccessStatus = 'pending' | 'active' | 'suspended' | 'revoked';

export type StaffRoleOption = AdminRole | 'rider';

export type PortalKey = 'customer' | 'admin' | 'counter' | 'waiter' | 'rider';

export type StaffPermissionKey =
  | 'readOrders'
  | 'acceptOrders'
  | 'updateOrderStatus'
  | 'updateOrderInfo'
  | 'kitchenAccess'
  | 'printReceipts'
  | 'managePos'
  | 'manageTables'
  | 'releaseTables'
  | 'forceFreeTable'
  | 'applyDiscount'
  | 'manageOffers'
  | 'manageMenu'
  | 'assignRiders'
  | 'confirmCod'
  | 'viewReports';

export type StaffPermissions = Partial<Record<StaffPermissionKey, boolean>>;

export interface AuthorizedStaffEmail {
  id: string; // normalized lowercase email
  email: string;
  name: string;
  role: StaffRoleOption; // primary role (preserved for backward compatibility)
  roles?: StaffRoleOption[]; // multi-role array e.g. ['counter', 'waiter']
  canManageOffers?: boolean; // explicit offer management permission for Counter staff
  canReleaseTables?: boolean; // explicit table release permission (default false for Waiter)
  permissions?: StaffPermissions; // granular RBAC permission flags enforced dynamically in Firestore rules
  status: StaffAccessStatus;
  active: boolean;
  uid?: string;
  photoUrl?: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
  lastActivityAt?: string;
  // Naya sign-in kis app se aaya (29 Dec approval flow). Access nahi, sirf darkhwast ki pehchan.
  requestedPortal?: 'admin' | 'counter' | 'waiter' | 'rider' | 'kitchen';
  approvalRequestedAt?: string;
}

export interface DailyOffer {
  id: string;
  title: string;
  description: string;
  imageUrl?: string;
  storagePath?: string;
  regularPricePkr: number;
  discountedPricePkr: number;
  discountPercent: number;
  startAt: string; // ISO timestamp
  expiresAt: string; // ISO timestamp
  available: boolean;
  published: boolean;
  terms?: string;
  linkedMenuItemIds?: string[];
  categoryLabel?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface PermissionAuditLog {
  id: string;
  action:
    | 'grant'
    | 'approve'
    | 'reject'
    | 'activate'
    | 'deactivate'
    | 'suspend'
    | 'revoke'
    | 'role_change'
    | 'delete';
  targetEmail: string;
  targetName?: string;
  previousRole?: string;
  newRole?: string;
  previousStatus?: string;
  newStatus?: string;
  reason?: string;
  actorEmail: string;
  actorUid?: string;
  createdAt: string;
}

export interface SecurityAlert {
  id: string;
  uid: string;
  email: string;
  displayName?: string;
  portal: 'admin' | 'counter' | 'waiter' | 'rider';
  attemptCount: number;
  severity: 'warning' | 'critical';
  status: 'open' | 'reviewed' | 'dismissed';
  reason: string;
  source?: string;
  firstAttemptAt: string;
  lastAttemptAt: string;
  reviewedBy?: string;
  reviewedAt?: string;
  updatedAt: string;
}

export interface RiderDeviceToken {
  id: string;
  deviceId: string;
  riderId: string;
  riderEmail?: string;
  fcmToken: string;
  platform: 'android' | 'web_pwa';
  active: boolean;
  permissionStatus?: string;
  lastRefreshedAt: string;
  updatedAt: string;
}

export type OperationalOrderState =
  | 'NEW'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'READY'
  | 'ASSIGNED_TO_RIDER'
  | 'PICKED_UP'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED_PENDING_HANDOVER'
  | 'COMPLETED'
  | 'BUMPED_INCOMPLETE'
  | 'CANCELLED'
  | 'ABANDONED';

export type PaymentLifecycleState =
  | 'UNPAID'
  | 'ONLINE_PAID_PENDING_VERIFY'
  | 'ONLINE_PAID_VERIFIED'
  | 'COD_PENDING_COLLECTION'
  | 'COD_COLLECTED_BY_RIDER'
  | 'COD_HANDED_TO_COUNTER'
  | 'PAID_COMPLETE'
  | 'PAYMENT_ISSUE'
  | 'REFUNDED';

export type IncompleteReason =
  | 'customer_cancelled'
  | 'customer_walked_out'
  | 'duplicate_order'
  | 'wrong_entry'
  | 'kitchen_unable_to_prepare'
  | 'payment_issue'
  | 'delivery_failed'
  | 'other';

export interface DeviceSyncRecord {
  id: string;
  deviceId: string;
  appRole: 'counter' | 'waiter' | 'rider' | 'admin';
  role?: 'counter' | 'waiter' | 'rider' | 'admin';
  userId?: string;
  userUid?: string;
  userEmail?: string;
  userName?: string;
  isOnline: boolean;
  online?: boolean;
  pendingOpsCount: number;
  pendingOutboxCount?: number;
  lastSyncedAt?: string;
  lastSeenAt: string;
  lastHeartbeatAt?: string;
  lastError?: string;
  appVersion?: string;
  updatedAt?: string;
}

export type ReceiptSectionKey =
  | 'topBanner'
  | 'orderMeta'
  | 'customerInfo'
  | 'items'
  | 'totals'
  | 'paymentInfo'
  | 'riderInfo'
  | 'bottomNote';

export interface ReceiptTemplateConfig {
  headerTitle: string;
  headerUrduName: string;
  headerSubtitle: string;
  headerPhone: string;
  topBannerText: string;
  kitchenHeaderTitle: string;
  preItemsNote: string;
  postTotalNote: string;
  footerText: string;
  urduGreeting: string;
  showBrandHeader: boolean;
  showAddress: boolean;
  showPhone: boolean;
  showOrderNumber: boolean;
  showOrderType: boolean;
  showChannel: boolean;
  showTableAndGuests: boolean;
  showDateTime: boolean;
  showCustomerName: boolean;
  showCustomerPhone: boolean;
  showCustomerAddress: boolean;
  showItemNotes: boolean;
  showItemModifiers: boolean;
  showItemPricesOnCustomer: boolean;
  showItemPricesOnKitchen: boolean;
  showSubtotalBreakdown: boolean;
  showPaymentMethod: boolean;
  showRiderDetails: boolean;
  showUrduGreeting: boolean;
  showTopBanner: boolean;
  showPreItemsNote: boolean;
  showPostTotalNote: boolean;
  showFooter: boolean;
  printKitchenBeforeCustomer: boolean;
  sectionOrder: ReceiptSectionKey[];
}

export interface RestaurantSettings {
  id: string;
  name: string;
  urduName: string;
  descriptor: string;
  logoUrl: string;
  officialWhatsApp: string;
  phone: string;
  address: string;
  openingHours: string;
  deliveryAreas: string;
  taxPercent: number;
  defaultDeliveryFeePkr: number;
  deliveryFeePresets: number[];
  allowCustomDeliveryFee: boolean;
  paymentMethods: string[];
  receiptFooter: string;
  prepTargetMinutes: number;
  language: LanguageMode;
  printerPaperWidth: '58mm' | '80mm';
  autoPrintOnAccept: boolean;
  autoPrintWebOrders: boolean;
  localBridgeUrl: string;
  receiptTemplate?: ReceiptTemplateConfig;
  easypaisaNumber?: string;
  easypaisaTitle?: string;
  jazzcashNumber?: string;
  jazzcashTitle?: string;
  dailyClosingTime?: string; // 24h HH:MM in Asia/Karachi (default "12:00" = 12:00 PM)
  deletePinCode?: string; // Optional extra confirmation PIN (Super Admin Firebase Auth always enforced)
  autoGenerateDailyPdf?: boolean; // Automatically generate & archive daily PDF on closing rollover
  lastDayClosedAt?: string; // Manual closing boundary override ISO
  openingCashPkr?: number; // Default cash drawer (daraj) opening float
  customerWebUrl?: string; // Deployed Customer Website base URL for table QR codes
  riderCanAcceptDecline?: boolean; // Whether rider app shows Accept/Decline step before pickup
  riderCommissionText?: string; // Admin-configured rider payout/commission note (if applicable)
  pauseOnlineOrders?: boolean; // Temporarily pause incoming customer web orders
  pauseOnlineOrdersMessage?: string; // Custom message shown when online orders are paused
  autoAcceptSeconds?: number; // 0 = off; >0 auto-moves new orders to preparing after N seconds
  kitchenModeEnabled?: boolean; // When true, only Kitchen view shows Preparing -> Ready buttons
  autoAssignRiderWhenReady?: boolean; // Default false; auto-assigns best available rider when order hits Ready
  minDeliveryOrderPkr?: number; // Minimum delivery subtotal (PKR)
  blockedPhones?: string[]; // Phone numbers blocked from placing online orders
  aiTrainingMemory?: Record<string, unknown>; // Admin AI trained stock/recipe rules & notes
  portalUiOverrides?: Record<string, unknown>; // Live Admin AI UI button/banner overrides across all 5 portals
  updatedAt?: string;
}

export interface AdminUser {
  uid: string;
  email: string;
  name: string;
  role: AdminRole;
  roles?: StaffRoleOption[];
  canManageOffers?: boolean;
  canReleaseTables?: boolean;
  active: boolean;
  permissions?: Record<string, boolean>;
  createdAt?: string;
  updatedAt?: string;
}

export interface MenuCategory {
  id: string;
  name: string;
  urduName?: string;
  primaryCategory?: MenuPrimaryCategory;
  subcategory?: string;
  imageUrl?: string;
  storagePath?: string;
  sortOrder: number;
  active: boolean;
  sourceId?: string;
  updatedAt?: string;
}

export interface MenuModifierOption {
  id: string;
  name: string;
  priceDeltaPkr: number;
  pricePkr?: number;
}

export function resolveVariantPricePkr(basePricePkr: number, variant: MenuModifierOption): number {
  if (typeof variant.pricePkr === 'number' && Number.isFinite(variant.pricePkr) && variant.pricePkr >= 0) {
    return Math.round(variant.pricePkr);
  }
  return Math.max(0, Math.round((Number(basePricePkr) || 0) + (Number(variant.priceDeltaPkr) || 0)));
}

export interface SelectableDishOption {
  key: string;
  label: string;
  pricePkr: number;
  variant: MenuModifierOption | null;
  isBasePriceOption: boolean;
}

export type MenuItemVariant = MenuModifierOption;

export function getSelectableDishOptions(item: {
  pricePkr: number;
  variants?: MenuModifierOption[];
}): SelectableDishOption[] {
  const variants = Array.isArray(item.variants) ? item.variants.filter((v) => v && String(v.name || '').trim()) : [];
  const basePrice = Math.max(0, Math.round(Number(item.pricePkr) || 0));
  if (variants.length === 0) return [];

  const seenLabels = new Set<string>();
  const options: SelectableDishOption[] = [];

  for (const v of variants) {
    const cleanName = String(v.name || '').trim();
    const normLabel = cleanName.toLowerCase();
    if (!cleanName || seenLabels.has(normLabel)) continue;
    seenLabels.add(normLabel);
    const resolvedPrice = resolveVariantPricePkr(basePrice, v);
    options.push({
      key: v.id || cleanName,
      label: cleanName,
      pricePkr: resolvedPrice,
      variant: {
        ...v,
        id: v.id || cleanName,
        name: cleanName,
        pricePkr: resolvedPrice,
      },
      isBasePriceOption: false,
    });
  }

  if (options.length === 0) return [];

  const hasHalfVariant = options.some((opt) => /\b(half|1\/2)\b/i.test(opt.label));
  const hasFullVariant = options.some((opt) => /\b(full|whole|1\s*kg|family)\b/i.test(opt.label));
  const hasExplicitBaseLabel = options.some((opt) =>
    /^(full|regular|standard|normal|main|whole|original)$/i.test(opt.label.trim()),
  );
  const hasPartialOnlyVariant = options.every((opt) =>
    /\b(half|quarter|mini|small|medium|single|slice)\b/i.test(opt.label),
  );

  // Case 1: Item defines Half (e.g. Half Karahi) without an explicit Full variant.
  // Always expose the base price as an explicit "Full" option so Half is never silently forced.
  if (hasHalfVariant && !hasFullVariant && basePrice > 0) {
    const fullVariant: MenuModifierOption = {
      id: '__base_full__',
      name: 'Full',
      priceDeltaPkr: 0,
      pricePkr: basePrice,
    };
    options.unshift({
      key: '__base_full__',
      label: 'Full',
      pricePkr: basePrice,
      variant: fullVariant,
      isBasePriceOption: true,
    });
  } else if (basePrice > 0 && !hasExplicitBaseLabel) {
    const exactBasePriceMatch = options.some((opt) => opt.pricePkr === basePrice);
    // Include base Regular/Full option if base price isn't represented OR if the only configured
    // variant(s) are partial portions (e.g. Medium/Small/Quarter) so the base dish remains selectable.
    if (!exactBasePriceMatch || (options.length === 1 && hasPartialOnlyVariant)) {
      const baseLabel = hasPartialOnlyVariant && !options.some((o) => /^regular$/i.test(o.label))
        ? 'Regular'
        : 'Full / Regular';
      const baseVariant: MenuModifierOption = {
        id: '__base__',
        name: baseLabel,
        priceDeltaPkr: 0,
        pricePkr: basePrice,
      };
      options.unshift({
        key: '__base__',
        label: baseLabel,
        pricePkr: basePrice,
        variant: baseVariant,
        isBasePriceOption: true,
      });
    }
  }

  // Ensure Full appears before Half when both exist so Half is never accidentally pre-selected by default.
  const fullIdx = options.findIndex((o) => /^full(\s*\/\s*regular)?$/i.test(o.label.trim()));
  const halfIdx = options.findIndex((o) => /^half$/i.test(o.label.trim()));
  if (fullIdx > -1 && halfIdx > -1 && halfIdx < fullIdx) {
    const [fullOpt] = options.splice(fullIdx, 1);
    options.splice(halfIdx, 0, fullOpt);
  }

  return options;
}

export function getItemStartingPricePkr(item: {pricePkr: number; variants?: MenuModifierOption[]}): number {
  const options = getSelectableDishOptions(item);
  if (options.length > 0) {
    return Math.min(...options.map((o) => o.pricePkr));
  }
  return Math.max(0, Math.round(Number(item.pricePkr) || 0));
}

export interface MenuItem {
  id: string;
  slug?: string;
  categoryId: string;
  categoryName: string;
  name: string;
  urduName?: string;
  description?: string;
  pricePkr: number;
  costPricePkr?: number;
  imageUrl?: string;
  storagePath?: string;
  available: boolean;
  department?: FoodDepartment;
  primaryCategory?: MenuPrimaryCategory;
  subcategory?: string;
  categoryNeedsReview?: boolean;
  classificationConfidence?: number;
  prepStation?: string;
  variants?: MenuModifierOption[];
  modifiers?: MenuModifierOption[];
  tags?: string[];
  sortOrder?: number;
  sourceId?: string;
  orderCount?: number;
  updatedAt?: string;
}

export interface Floor {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

export interface DiningTableReservation {
  guestName: string;
  phone?: string;
  time?: string;
  partySize?: number;
  note?: string;
}

export interface DiningTable {
  id: string;
  floorId: string;
  floorName?: string;
  number: string;
  label?: string;
  shape: 'round' | 'square';
  seats: number;
  status: 'free' | 'occupied' | 'reserved' | 'cleaning';
  activeOrderId?: string;
  guestCount?: number;
  serverName?: string;
  occupiedSince?: string;
  reservedFor?: DiningTableReservation;
  /** Optional normalized floor-plan coordinates (0–100) and rotation in degrees (backward compatible) */
  posX?: number;
  posY?: number;
  rotationDeg?: number;
  updatedBy?: string;
  version?: number;
  updatedAt?: string;
}

export interface OrderLineItem {
  lineId: string;
  itemId: string;
  name: string;
  unitPricePkr: number;
  quantity: number;
  note?: string;
  modifiers?: {name: string; priceDeltaPkr: number}[];
  department?: FoodDepartment;
  lineTotalPkr: number;
  addedAt?: string;
  source?: 'customer_qr' | 'waiter' | 'waiter_app' | 'counter' | 'counter_app' | 'admin' | 'admin_pos' | 'pos';
  isAddOn?: boolean;
  batchId?: string;
}

export type PaymentVerificationStatus =
  | 'not_required'
  | 'pending_verification'
  | 'verified'
  | 'rejected';

export type PaymentStatusNormalized =
  | 'UNPAID'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED';

export interface PaymentLedgerEntry {
  id: string;
  idempotencyKey?: string;
  orderId?: string;
  customerId?: string;
  deviceId?: string;
  reversalOfId?: string;
  method: string;
  amountPkr: number;
  action?: string;
  status?:
    | 'received'
    | 'verified'
    | 'rejected'
    | 'cod_collected'
    | 'cod_submitted'
    | 'cod_counter_confirmed'
    | 'disputed'
    | 'reversed'
    | 'refunded';
  receivedBy?: string;
  transactionId?: string;
  note?: string;
  createdAt: string;
}

export interface HeldSale {
  id: string;
  label: string;
  orderType: OrderType;
  tableId?: string;
  tableLabel?: string;
  customerPhone?: string;
  customerName?: string;
  items: OrderLineItem[];
  subtotalPkr: number;
  deliveryFeePkr?: number;
  discountPkr?: number;
  notes?: string;
  createdAt: string;
  createdBy?: string;
}

export interface OrderRecord {
  id: string;
  firestoreDocId?: string;
  orderNumber: string;
  idempotencyKey?: string;
  channel: OrderChannel;
  orderType: OrderType;
  status: OrderStatus;
  tableId?: string;
  tableLabel?: string;
  guestCount?: number;
  serverName?: string;
  customerId?: string;
  customerUid?: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  deliveryAddressLabel?: string;
  locationMapUrl?: string;
  deliveryInstructions?: string;
  items: OrderLineItem[];
  subtotalPkr: number;
  discountPkr: number;
  taxPkr: number;
  deliveryFeePkr: number;
  extraChargesPkr: number;
  totalPkr: number;
  paidPkr: number;
  remainingBalancePkr?: number;
  refundedPkr?: number;
  creditTransferredPkr?: number;
  paymentMethod: string;
  paymentStatus: 'unpaid' | 'partial' | 'paid' | 'refunded';
  paymentStateNormalized?: PaymentStatusNormalized;
  paymentVerificationStatus?: PaymentVerificationStatus;
  paymentVerifiedBy?: string;
  paymentVerifiedAt?: string;
  paymentRejectedReason?: string;
  paymentLedger?: PaymentLedgerEntry[];
  khataTransactionIds?: string[];
  codCollectionStatus?:
    | 'not_applicable'
    | 'pending'
    | 'collected_by_rider'
    | 'submitted_to_counter'
    | 'received_at_counter'
    | 'disputed';
  codConfirmedAmountPkr?: number;
  codShortagePkr?: number;
  transactionId?: string;
  paymentProofDataUrl?: string;
  lastAddOnId?: string;
  lastAddOnAt?: string;
  lastAddOnItems?: OrderLineItem[];
  qrVerifiedTable?: boolean;
  notes?: string;
  preparationStartedAt?: string;
  preparationTargetMinutes?: number;
  readyAt?: string;
  completedAt?: string;
  cancelReason?: string;
  riderId?: string;
  riderName?: string;
  riderPhone?: string;
  whatsappNotifiedAt?: string;
  pendingSync?: boolean;
  syncState?: 'pending' | 'syncing' | 'synced' | 'failed';
  syncStatus?: 'synced_to_admin' | 'waiting_for_internet' | 'syncing' | 'failed';
  syncError?: string;
  // Additive unified operational contract fields (backward-compatible)
  operationalState?: OperationalOrderState;
  operationalMode?: 'ONLINE_AUTOMATED' | 'LOCAL_HUMAN';
  orderSource?: string;
  automationState?: string;
  autoAcceptedAt?: string;
  acceptanceMode?: 'auto' | 'manual';
  acceptanceDueAt?: string;
  kitchenPrintedAt?: string;
  printStatus?: 'pending' | 'queued' | 'printing' | 'sent_to_rawbt' | 'printed' | 'failed';
  kitchenHold?: boolean;
  kitchenHoldReason?: string;
  prepStartedAt?: string;
  prepDueAt?: string;
  prepTargetMinutes?: number;
  prepExtendedMinutes?: number;
  menuPrepBreakdown?: Record<string, unknown>;
  automationException?: string;
  riderDispatchAttempts?: number;
  paymentState?: PaymentLifecycleState;
  orderRevision?: number;
  offlinePriceSnapshot?: boolean;
  lastTableTransferFrom?: string;
  lastTableTransferTo?: string;
  lastTableTransferAt?: string;
  lastTableTransferBy?: string;
  createdByUid?: string;
  createdByRole?: AdminRole | 'customer';
  createdDeviceId?: string;
  deviceId?: string;
  codExpectedPkr?: number;
  codCollectedPkr?: number;
  codCollectedByRiderPkr?: number;
  codHandedOverPkr?: number;
  codDiscrepancyPkr?: number;
  codReconciliationNote?: string;
  bumpedIncomplete?: boolean;
  incompleteReason?: IncompleteReason;
  incompleteNote?: string;
  bumpedAt?: string;
  bumpedBy?: string;
  bumpedRole?: string;
  bumpReason?: IncompleteReason;
  bumpNotes?: string;
  bumpResolvedAt?: string;
  bumpResolvedBy?: string;
  bumpResolutionAction?: 'reopened' | 'cancelled' | 'resolved' | 'refunded';
  bumpResolutionNote?: string;
  acceptedAt?: string;
  acceptedBy?: string;
  kitchenSentAt?: string;
  readyBy?: string;
  dispatchedAt?: string;
  deliveredAt?: string;
  completedBy?: string;
  updatedBy?: string;
  rejectedAt?: string;
  rejectedReason?: string;
  printCount?: number;
  kitchenPrintCount?: number;
  customerPrintCount?: number;
  kitchenPrintedRevision?: number;
  customerPrintedRevision?: number;
  lastPrintJobId?: string;
  lastPrintStatus?: 'queued' | 'sent_to_rawbt' | 'printed' | 'failed';
  lastPrintedAt?: string;
  isServed?: boolean;
  servedAt?: string;
  servedBy?: string;
  lastEditedAt?: string;
  lastEditedBy?: string;
  lastEditReason?: string;
  needsAdminReview?: boolean;
  legacyMigratedAt?: string;
  deletedAt?: string;
  deletedBy?: string;
  deleteReason?: string;
  supabaseId?: string;
  revision?: number;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicOrderTracking {
  id: string;
  orderNumber: string;
  orderType: OrderType;
  status: OrderStatus | 'served';
  isServed?: boolean;
  servedAt?: string;
  paymentMethod: string;
  paymentStatus: 'unpaid' | 'partial' | 'paid' | 'refunded';
  paymentStateNormalized?: PaymentStatusNormalized;
  paymentVerificationStatus?: PaymentVerificationStatus;
  paymentRejectedReason?: string;
  paidPkr?: number;
  remainingBalancePkr?: number;
  tableId?: string;
  tableLabel?: string;
  guestCount?: number;
  totalPkr: number;
  preparationStartedAt?: string;
  preparationTargetMinutes?: number;
  prepStartedAt?: string;
  prepTargetMinutes?: number;
  prepExtendedMinutes?: number;
  autoAcceptedAt?: string;
  kitchenPrintedAt?: string;
  automationState?: string;
  automationException?: string;
  cancelReason?: string;
  readyAt?: string;
  completedAt?: string;
  riderId?: string;
  riderName?: string;
  riderPhone?: string;
  riderLat?: number;
  riderLng?: number;
  riderLocationUpdatedAt?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  updatedAt: string;
}

export interface OrderReview {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  itemRating: number;
  itemComment?: string;
  itemIds: string[];
  itemNames: string[];
  riderId?: string;
  riderName?: string;
  riderRating?: number;
  riderTags?: string[];
  riderComment?: string;
  viaWhatsApp?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface OrderEvent {
  id: string;
  action: string;
  fromStatus?: string;
  toStatus?: string;
  note?: string;
  actorEmail: string;
  createdAt: string;
}

export interface PrintJob {
  id: string;
  idempotencyKey: string;
  orderId: string;
  orderNumber: string;
  orderRevision?: number;
  jobType:
    | 'customer_receipt'
    | 'kitchen_ticket'
    | 'kitchen_addon_ticket'
    | 'duplicate_receipt'
    | 'waiter_table_order'
    | 'counter_pos_receipt'
    | 'rider_delivery_slip';
  paperWidth: '56mm' | '58mm' | '80mm' | 'custom';
  customCols?: number;
  printerTarget: string;
  channel?: 'rawbt' | 'usb_serial' | 'bluetooth_ble' | 'wifi_lan_tcp' | 'local_bridge' | 'browser';
  status: 'queued' | 'sent' | 'sent_to_rawbt' | 'printed' | 'failed';
  isDuplicate: boolean;
  isReprint?: boolean;
  requestedByRole?: AdminRole | 'system';
  requestedByUserId?: string;
  requestedByEmail?: string;
  requestedByName?: string;
  deviceId?: string;
  payloadText: string;
  attempts: number;
  lastError?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CustomerRecord {
  id: string;
  phone: string;
  name: string;
  address?: string;
  deliveryInstructions?: string;
  addressLabel?: 'Home' | 'Office' | 'Other';
  lastLat?: number;
  lastLng?: number;
  locationMapUrl?: string;
  locationUpdatedAt?: string;
  websiteLoggedIn?: boolean;
  loggedInAt?: string;
  source?: 'customer_web' | 'pos' | 'admin';
  totalOrders: number;
  khataBalancePkr: number;
  creditLimitPkr?: number;
  totalCreditGivenPkr?: number;
  totalRepaidPkr?: number;
  lastKhataAt?: string;
  creditStatus?: 'good' | 'near_limit' | 'over_limit' | 'suspended';
  lastOrderAt?: string;
  updatedAt?: string;
}

export type KhataTransactionType = 'credit_charge' | 'repayment' | 'adjustment' | 'reversal';

export interface KhataTransaction {
  id: string;
  idempotencyKey: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  type: KhataTransactionType;
  amountPkr: number;
  signedDeltaPkr: number;
  balanceBeforePkr: number;
  balanceAfterPkr: number;
  orderId?: string;
  orderNumber?: string;
  paymentMethod?: string;
  referenceNote?: string;
  approvedByAdmin?: string;
  adminOverrideUsed?: boolean;
  createdBy: string;
  createdByRole: AdminRole | 'system';
  deviceId: string;
  dateKey: string;
  monthKey: string;
  createdAt: string;
}

export interface RiderRecord {
  id: string;
  uid?: string;
  email?: string;
  photoUrl?: string;
  name: string;
  phone: string;
  vehicleType?: string;
  plateNumber?: string;
  status: 'pending' | 'approved' | 'suspended';
  isOnline: boolean;
  activeOrderId?: string;
  lastLat?: number;
  lastLng?: number;
  lastLocationAt?: string;
  locationAccuracyMeters?: number;
  lastSeenAt?: string;
  fcmToken?: string;
  totalDeliveries?: number;
  authMethod?: 'google' | 'phone';
  pinSet?: boolean;
  pinUpdatedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface WaiterRecord {
  id: string;
  uid?: string;
  email?: string;
  photoUrl?: string;
  name: string;
  phone?: string;
  status: 'pending' | 'approved' | 'suspended';
  approvedBy?: string;
  approvedAt?: string;
  lastSeenAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type RiderAssignmentStatus =
  | 'assigned'
  | 'accepted'
  | 'arrived_restaurant'
  | 'picked_up'
  | 'arrived_customer'
  | 'delivered'
  | 'failed'
  | 'declined'
  | 'cancelled';

export type CashHandoverStatus =
  | 'not_applicable'
  | 'pending_collection'
  | 'with_rider'
  | 'submitted_by_rider'
  | 'received_at_counter'
  | 'disputed';

export interface RiderAssignment {
  id: string;
  orderId: string;
  orderNumber: string;
  riderId: string;
  riderDocId?: string;
  riderEmail?: string;
  riderName: string;
  riderPhone: string;
  customerName?: string;
  customerPhone: string;
  deliveryAddress: string;
  deliveryLat?: number;
  deliveryLng?: number;
  deliveryInstructions?: string;
  itemsSummary?: string;
  riderLat?: number;
  riderLng?: number;
  riderLocationUpdatedAt?: string;
  paymentMethod?: string;
  paymentStatus?: 'unpaid' | 'partial' | 'paid';
  totalPkr: number;
  /** Sirf baqi paisa jo rider ne customer se lena hai, total sale nahi. */
  codDuePkr?: number;
  remainingBalancePkr?: number;
  paidPkr?: number;
  status: RiderAssignmentStatus;
  automationException?: string;
  assignedAt: string;
  acceptedAt?: string;
  arrivedRestaurantAt?: string;
  pickedUpAt?: string;
  arrivedCustomerAt?: string;
  deliveredAt?: string;
  failedAt?: string;
  declinedAt?: string;
  failureReason?: string;
  declineReason?: string;
  collectedCashPkr?: number;
  cashConfirmedPkr?: number;
  cashShortagePkr?: number;
  cashMismatchNote?: string;
  cashHandoverNote?: string;
  cashHandoverEventId?: string;
  cashHandoverStatus?: CashHandoverStatus;
  cashCollectedAt?: string;
  cashSubmittedAt?: string;
  cashReceivedAtCounterAt?: string;
  cashReceivedByAdmin?: string;
  lastEventId?: string;
  updatedAt?: string;
}

export interface RiderSOS {
  id: string;
  riderId: string;
  riderName: string;
  riderPhone?: string;
  orderId?: string;
  reason: string;
  message?: string;
  lat?: number;
  lng?: number;
  status: 'open' | 'acknowledged' | 'resolved';
  resolvedBy?: string;
  resolvedReason?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  minThreshold: number;
  costPerUnitPkr: number;
  supplierId?: string;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  inventoryItemId: string;
  itemName: string;
  type: 'opening' | 'purchase' | 'consumption' | 'wastage' | 'adjustment' | 'return';
  quantityDelta: number;
  unitCostPkr: number;
  orderId?: string;
  notes?: string;
  actorEmail?: string;
  createdAt: string;
}

export interface SupplierRecord {
  id: string;
  name: string;
  phone?: string;
  category?: string;
  address?: string;
}

export interface ExpenseRecord {
  id: string;
  category: string;
  title: string;
  amountPkr: number;
  paymentSource: string;
  dateKey: string;
  notes?: string;
  actorEmail?: string;
  createdAt: string;
}

export interface CashSession {
  id: string;
  openedBy: string;
  openingBalancePkr: number;
  cashInPkr: number;
  cashOutPkr: number;
  actualClosingPkr?: number;
  differencePkr?: number;
  status: 'open' | 'closed';
  notes?: string;
  openedAt: string;
  closedAt?: string;
}

export type CustomSalePaymentMethod = 'Cash' | 'JazzCash' | 'EasyPaisa' | 'Card / Bank';

export type CustomSaleCategory =
  | 'Opening Balance / Day Start'
  | 'Manual Sale'
  | 'Cash Top-Up'
  | 'Catering / Bulk Order'
  | 'Other Income';

export interface CustomSaleRecord {
  id: string;
  title: string;
  amountPkr: number;
  paymentMethod: CustomSalePaymentMethod;
  category: CustomSaleCategory;
  dateKey: string;
  notes?: string;
  actorEmail?: string;
  createdAt: string;
}

export interface StaffMember {
  id: string;
  name: string;
  role: string;
  phone?: string;
  email?: string;
  joiningDate?: string;
  status: 'active' | 'inactive';
  salaryBasePkr: number;
}

export interface AttendanceRecord {
  id: string;
  staffId: string;
  staffName: string;
  dateKey: string;
  status: 'present' | 'absent' | 'late' | 'half_day' | 'leave' | 'off_day';
  clockIn?: string;
  clockOut?: string;
  notes?: string;
  updatedBy?: string;
}

export interface NotificationLog {
  id: string;
  idempotencyKey?: string;
  type: string;
  title: string;
  message: string;
  channel?: string;
  orderId?: string;
  riderId?: string;
  recipientPhone?: string;
  targetAudience?: string;
  deliveryMode?: 'fcm_push' | 'realtime_fallback' | 'in_app';
  deliveryError?: string;
  attempts?: number;
  status: 'logged' | 'sent' | 'pending_manual' | 'failed';
  read?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface BackupLog {
  id: string;
  type: 'menu_reset_backup' | 'full_export' | 'dry_run' | 'migration' | 'daily_closing_report';
  summary: string;
  affectedCount: number;
  backupDataJson?: string;
  actorEmail: string;
  createdAt: string;
}

export interface AiActionLog {
  id: string;
  prompt: string;
  intent?: string;
  actionType?: string;
  responseSummary: string;
  beforeState?: string;
  afterState?: string;
  resultStatus?: 'executed' | 'blocked' | 'denied' | 'clarification' | 'undone' | 'failed';
  idempotencyKey?: string;
  targetTable?: string;
  orderId?: string;
  orderNumber?: string;
  actorEmail: string;
  actorRole?: AdminRole;
  createdAt: string;
}

export interface DailyReportTableBreakdown {
  tableLabel: string;
  floorName: string;
  guestsCount: number;
  ordersCount: number;
  salesPkr: number;
}

export interface DailyReportTopDish {
  name: string;
  qty: number;
  revPkr: number;
}

export interface DailyReportRecord {
  id: string;
  cycleKey: string;
  businessDateLabel: string;
  cycleStartIso: string;
  cycleEndIso: string;
  closingTimeLabel: string;
  totalOrders: number;
  cancelledOrdersCount: number;
  dineInGuests: number;
  grossSalesPkr: number;
  discountsPkr: number;
  deliveryFeesPkr: number;
  netSalesPkr: number;
  cashSalesPkr: number;
  digitalSalesPkr: number;
  openingCashPkr: number;
  cashOutExpensesPkr: number;
  totalExpensesPkr: number;
  expectedCashInDrawerPkr: number;
  topDishes: DailyReportTopDish[];
  tableBreakdown: DailyReportTableBreakdown[];
  ordersSnapshot: OrderRecord[];
  expensesSnapshot: ExpenseRecord[];
  triggerMode: 'auto_closing' | 'manual_close';
  pdfAutoGenerated: boolean;
  createdAt: string;
  actorEmail: string;
}

export type AdminTab =
  | 'dashboard'
  | 'counter_monitor'
  | 'access_control'
  | 'departments'
  | 'pos'
  | 'orders'
  | 'offers'
  | 'waiter'
  | 'whatsapp_bot'
  | 'kds'
  | 'menu'
  | 'inventory'
  | 'finance'
  | 'staff'
  | 'waiters'
  | 'riders'
  | 'customers'
  | 'reports'
  | 'daily_reports'
  | 'ai_manager'
  | 'backend_health'
  | 'settings';

