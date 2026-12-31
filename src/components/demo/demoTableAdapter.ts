import type {DemoOrder, DemoTable} from '../../lib/demoStore';
import type {ResolvedTableState, TableVisualStatus} from '../../lib/tableOperations';
import type {DiningTable, Floor, OrderRecord} from '../../types';

export const DEMO_FLOORS: Floor[] = [
  {id: 'hall', name: 'Main Hall', sortOrder: 1, active: true},
  {id: 'family_lounge', name: 'Family Lounge', sortOrder: 2, active: true},
];

export function mapDemoFloorId(floor: DemoTable['floor']): string {
  return floor === 'Family Lounge' ? 'family_lounge' : 'hall';
}

export function mapFloorIdToDemoFloor(floorId: string): DemoTable['floor'] {
  return floorId === 'family_lounge' ? 'Family Lounge' : 'Main Hall';
}

export function demoTableToDiningTable(table: DemoTable): DiningTable {
  const defaultShape: 'round' | 'square' = Number(table.number) % 2 === 1 ? 'round' : 'square';
  return {
    id: table.id,
    floorId: mapDemoFloorId(table.floor),
    floorName: table.floor,
    number: table.number,
    label: table.label,
    shape: table.shape || defaultShape,
    seats: table.seats,
    status: table.status,
    activeOrderId: table.activeOrderId,
    guestCount: table.guestCount,
    serverName: table.waiterName,
    reservedFor:
      table.status === 'reserved'
        ? {
            guestName: 'Family Reservation (Demo)',
            partySize: table.guestCount || table.seats,
            time: '8:30 PM',
          }
        : undefined,
    posX: table.posX,
    posY: table.posY,
    rotationDeg: table.rotationDeg,
  };
}

export function resolveDemoTables(
  tables: DemoTable[],
  orders: DemoOrder[],
): ResolvedTableState[] {
  const nowMs = Date.now();
  return tables.map((demoTable) => {
    const diningTable = demoTableToDiningTable(demoTable);
    const activeDemoOrder = demoTable.activeOrderId
      ? orders.find((o) => o.id === demoTable.activeOrderId) || null
      : null;

    const mappedOrder: OrderRecord | null = activeDemoOrder
      ? ({
          id: activeDemoOrder.id,
          orderNumber: activeDemoOrder.orderNumber,
          channel: activeDemoOrder.channel,
          orderType: activeDemoOrder.orderType,
          status: activeDemoOrder.status,
          tableId: activeDemoOrder.tableId,
          tableNumber: demoTable.number,
          guestCount: activeDemoOrder.guestCount,
          serverName: activeDemoOrder.waiterName,
          customerName: activeDemoOrder.customerName,
          customerPhone: activeDemoOrder.customerPhone,
          items: activeDemoOrder.items.map((it, idx) => ({
            lineId: `${activeDemoOrder.id}_${idx}`,
            itemId: it.itemId,
            name: it.name,
            unitPricePkr: it.unitPricePkr,
            quantity: it.quantity,
            lineTotalPkr: it.unitPricePkr * it.quantity,
          })),
          subtotalPkr: activeDemoOrder.subtotalPkr,
          deliveryFeePkr: activeDemoOrder.deliveryFeePkr,
          discountPkr: activeDemoOrder.discountPkr,
          taxPkr: 0,
          extraChargesPkr: 0,
          totalPkr: activeDemoOrder.totalPkr,
          paidPkr: activeDemoOrder.paidPkr,
          paymentMethod: activeDemoOrder.paymentMethod,
          paymentStatus: activeDemoOrder.paymentStatus,
          isServed: Boolean(activeDemoOrder.isServed),
          createdAt: activeDemoOrder.createdAt,
          updatedAt: activeDemoOrder.updatedAt,
        } as unknown as OrderRecord)
      : null;

    const visualStatus: TableVisualStatus =
      demoTable.status === 'occupied' || Boolean(mappedOrder)
        ? 'occupied'
        : demoTable.status === 'reserved'
          ? 'reserved'
          : 'free';

    const elapsedMinutes = mappedOrder?.createdAt
      ? Math.max(0, Math.round((nowMs - new Date(mappedOrder.createdAt).getTime()) / 60000))
      : 0;

    return {
      table: diningTable,
      visualStatus,
      activeOrder: mappedOrder,
      isOrphan: false,
      elapsedMinutes,
    };
  });
}
