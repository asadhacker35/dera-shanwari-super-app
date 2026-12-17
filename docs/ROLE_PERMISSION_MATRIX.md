# Role Permission Matrix (UI + Firestore Rules Enforced)

All role restrictions are enforced **both** in client UI/guards (`src/lib/orderStateMachine.ts`) **and** server-side in deployed `firestore.rules`.

| Capability / Resource | Owner / Admin | Counter Staff (`role: 'counter'`) | Waiter (`waiters/{uid}`) | Rider (`riders/{uid}`) | Customer (Web) |
|---|:---:|:---:|:---:|:---:|:---:|
| Read Menu, Categories, Floors, Dining Tables | Yes | Yes | Yes | Menu/Settings | Yes |
| Create Order (Dine-In / Takeaway / Delivery) | Yes | Yes | Dine-In Table Only | No | Yes |
| Edit Order Items / Add-ons | Yes | Yes | Add-ons on Active Table | No | Own QR Table Add-on |
| Transition Order -> `preparing` / `ready` / `dispatched` | Yes | Yes | No | `picked_up` / `on_the_way` | No |
| Mark Order `completed` | Yes | Yes (after payment / COD handover) | **BLOCKED (UI + Rules)** | Online-paid delivery only | No |
| Free Dining Table (`status: 'free'`) | Yes | Yes (PIN-gated) | **BLOCKED (UI + Rules)** | No | No |
| BUMP / INCOMPLETE Exception | Yes | Yes (escalates to Admin) | No | No | No |
| Resolve BUMP / Cancel / Refund Order | Yes | **BLOCKED** | **BLOCKED** | **BLOCKED** | No |
| Delete Order (`orders` delete) | Yes (PIN-gated) | **BLOCKED (UI + Rules)** | **BLOCKED (UI + Rules)** | **BLOCKED** | **BLOCKED** |
| View Completed Order History / Search | Yes | **BLOCKED (UI)** | **BLOCKED (UI)** | Own Shift Summary | Own Order Receipt |
| Read/Write Accounting (`expenses`, `cashSessions`, `backupLogs`) | Yes | **BLOCKED (UI + Rules)** | **BLOCKED (Rules)** | **BLOCKED (Rules)** | **BLOCKED (Rules)** |
| Read/Write HR & Inventory (`staff`, `attendance`, `inventoryItems`, `stockMovements`) | Yes | **BLOCKED (UI + Rules)** | **BLOCKED (Rules)** | **BLOCKED (Rules)** | **BLOCKED (Rules)** |
| Confirm Rider COD Cash Handover at Counter | Yes | Yes (with discrepancy alert to Admin) | No | **BLOCKED (UI + Rules)** | No |
| View Customer Phone / Full Address / GPS Pin | Yes | Yes (Active orders) | No | **Only after Accepting assignment** | Own Order |
| Trigger Thermal Print (`printJobs`) | Yes | Yes (KOT + Receipt) | Yes (KOT only) | No | No |
| Write Device Heartbeat (`deviceSyncState`) | Yes | Own Device | Own Device | Own Device | No |
