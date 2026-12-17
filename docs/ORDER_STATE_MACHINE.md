# Order & Payment State Machine

Implemented in `src/lib/orderStateMachine.ts` and synchronized across Counter, Waiter, Rider, and Admin surfaces.

## Operational Lifecycle (`operationalState`)

```text
PENDING -> ACCEPTED -> PREPARING -> READY
   |
   +--> Dine-In / Takeaway:
   |       READY -> COMPLETED (Counter collects payment & completes; disappears from Counter active board)
   |
   +--> Delivery (Online Paid Verified):
   |       READY -> ASSIGNED_TO_RIDER -> OUT_FOR_DELIVERY -> COMPLETED
   |       (Rider sees "ONLINE PAID — DO NOT COLLECT CASH"; no COD handover required)
   |
   +--> Delivery (Cash on Delivery / COD):
           READY -> ASSIGNED_TO_RIDER -> OUT_FOR_DELIVERY -> DELIVERED_PENDING_HANDOVER
                                                                    |
                                                Counter counts cash v
                                         [Exact match]              [Shortage]
                                              |                         |
                                          COMPLETED            DELIVERED_PENDING_HANDOVER
                                     (COD_HANDED_TO_COUNTER)   (COD_DISCREPANCY -> Admin Alert)
```

## Exception Flow (`BUMP / INCOMPLETE`)
1. Counter staff taps **BUMP / INCOMPLETE** on an active order, selects a mandatory `IncompleteReason` (`customer_left`, `kitchen_unavailable`, `wrong_order`, `duplicate_order`, `payment_issue`, `other`), and enters optional notes.
2. Order transitions to `bumpedIncomplete: true`, `operationalState: 'BUMPED_INCOMPLETE'`.
3. Order **immediately disappears** from the Counter Active Board so the queue stays clean, without deleting the record.
4. Admin Website displays an urgent top alert banner and `BUMP / Incomplete` filter tab in `OrdersView.tsx`.
5. Admin resolves the exception via one of 3 audited actions:
   - **Reopen to Preparing** (`bumpedIncomplete: false`, `status: 'preparing'`)
   - **Cancel Order** (`bumpedIncomplete: false`, `status: 'cancelled'`)
   - **Resolve / Refunded** (`bumpedIncomplete: false`, `paymentState: 'REFUNDED'`, `status: 'cancelled'`)

## Counter Active Board Visibility Predicate
`isOrderVisibleInCounterActiveBoard(order)` returns `true` **if and only if**:
- `order.bumpedIncomplete !== true`
- `order.status !== 'cancelled'`
- Either:
  - `order.status` is not `'completed'` and not `'delivered'`, **OR**
  - `isAwaitingCodCashHandover(order)` is `true` (COD delivery delivered by rider, cash not yet confirmed at Counter).

Completed orders and resolved orders automatically vanish from the Counter App (no completed order history view exists in Counter).
