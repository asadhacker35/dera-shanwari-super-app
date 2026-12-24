import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('customer'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const orderCounters = pgTable('order_counters', {
  dateKey: text('date_key').primaryKey(),
  seq: integer('seq').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    orderNumber: text('order_number').notNull(),
    idempotencyKey: text('idempotency_key').unique(),
    dailySequence: integer('daily_sequence'),
    dailyDateKey: text('daily_date_key'),
    channel: text('channel').notNull().default('customer_web'),
    orderType: text('order_type').notNull().default('delivery'),
    status: text('status').notNull().default('new'),
    operationalState: text('operational_state'),
    tableId: text('table_id'),
    tableLabel: text('table_label'),
    guestCount: integer('guest_count'),
    customerUid: text('customer_uid'),
    customerName: text('customer_name'),
    customerPhone: text('customer_phone'),
    deliveryAddress: text('delivery_address'),
    riderId: text('rider_id'),
    riderName: text('rider_name'),
    riderPhone: text('rider_phone'),
    subtotalPkr: integer('subtotal_pkr').notNull().default(0),
    discountPkr: integer('discount_pkr').notNull().default(0),
    taxPkr: integer('tax_pkr').notNull().default(0),
    deliveryFeePkr: integer('delivery_fee_pkr').notNull().default(0),
    extraChargesPkr: integer('extra_charges_pkr').notNull().default(0),
    totalPkr: integer('total_pkr').notNull().default(0),
    paidPkr: integer('paid_pkr').notNull().default(0),
    paymentMethod: text('payment_method').notNull().default('Cash'),
    paymentStatus: text('payment_status').notNull().default('unpaid'),
    paymentVerificationStatus: text('payment_verification_status'),
    codCollectionStatus: text('cod_collection_status'),
    kitchenPrintCount: integer('kitchen_print_count').notNull().default(0),
    customerPrintCount: integer('customer_print_count').notNull().default(0),
    orderRevision: integer('order_revision').notNull().default(1),
    isServed: boolean('is_served').notNull().default(false),
    notes: text('notes'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    statusIdx: index('orders_status_idx').on(table.status),
    orderTypeIdx: index('orders_order_type_idx').on(table.orderType),
    createdAtIdx: index('orders_created_at_idx').on(table.createdAt),
    tableIdIdx: index('orders_table_id_idx').on(table.tableId),
    riderIdIdx: index('orders_rider_id_idx').on(table.riderId),
    customerUidIdx: index('orders_customer_uid_idx').on(table.customerUid),
  }),
);

export const orderEvents = pgTable(
  'order_events',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    actorUid: text('actor_uid'),
    actorName: text('actor_name'),
    actorRole: text('actor_role'),
    note: text('note'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    orderIdIdx: index('order_events_order_id_idx').on(table.orderId),
  }),
);

export const riderAssignments = pgTable(
  'rider_assignments',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    orderNumber: text('order_number'),
    riderId: text('rider_id').notNull(),
    riderName: text('rider_name'),
    riderPhone: text('rider_phone'),
    status: text('status').notNull().default('assigned'),
    customerName: text('customer_name'),
    customerPhone: text('customer_phone'),
    deliveryAddress: text('delivery_address'),
    totalPkr: integer('total_pkr').notNull().default(0),
    paymentMethod: text('payment_method'),
    codExpectedPkr: integer('cod_expected_pkr').notNull().default(0),
    codCollectedPkr: integer('cod_collected_pkr').notNull().default(0),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    assignedAt: text('assigned_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    riderIdIdx: index('rider_assignments_rider_id_idx').on(table.riderId),
    orderIdIdx: index('rider_assignments_order_id_idx').on(table.orderId),
    statusIdx: index('rider_assignments_status_idx').on(table.status),
  }),
);

export const printJobs = pgTable(
  'print_jobs',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id'),
    orderNumber: text('order_number'),
    jobType: text('job_type').notNull().default('kitchen'),
    status: text('status').notNull().default('printed'),
    actorUid: text('actor_uid'),
    actorName: text('actor_name'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    createdAtIdx: index('print_jobs_created_at_idx').on(table.createdAt),
    orderIdIdx: index('print_jobs_order_id_idx').on(table.orderId),
  }),
);

export const ordersRelations = relations(orders, ({ many }) => ({
  events: many(orderEvents),
  assignments: many(riderAssignments),
}));

export const orderEventsRelations = relations(orderEvents, ({ one }) => ({
  order: one(orders, {
    fields: [orderEvents.orderId],
    references: [orders.id],
  }),
}));

export const riderAssignmentsRelations = relations(riderAssignments, ({ one }) => ({
  order: one(orders, {
    fields: [riderAssignments.orderId],
    references: [orders.id],
  }),
}));
