import "server-only";
import {
  billWhatsApp,
  compareDeskBills,
  decidingMessages,
  isMonthParam,
  type DeskBill,
  type DeskBillStatus,
} from "@/lib/billing-desk";
import { withDbTimeout } from "@/lib/db-timeout";
import { prisma } from "@/lib/prisma";

// Data for the Billing Desk screen. Reads only the columns the screen shows:
// one bill row per customer and route, the month's stop numbers, and the bill
// messages from the WhatsApp queue. Every rule lives in billing-desk.ts.

export type DeskRoute = {
  id: string;
  code: string;
  name: string;
  shift: string;
  driverName: string | null;
  vehicleLabel: string;
};

export type BillingDesk = {
  month: string; // YYYY-MM
  routes: DeskRoute[];
  bills: DeskBill[];
};

export type BillCard = {
  billId: string;
  items: Array<{ product: string; unit: string; qty: number; rate: number; amount: number }>;
  // The customer's payments from the bill's month on, so the office sees money
  // taken after the bill was made as well as what it already counts.
  payments: Array<{ id: string; date: string; amount: number; mode: string; status: string; afterBill: boolean }>;
  messages: Array<{ status: string; at: string; error: string | null; resend: boolean }>;
};

const OPEN_STATUSES: DeskBillStatus[] = ["DRAFT", "GENERATED", "LOCKED"];
const BILL_TEMPLATE_PREFIX = "monthly_bill";

// The month in the URL, or the previous month, as on the Monthly Bills
// screen: a month's bills are chased once it is over.
export function deskMonth(value?: string): string {
  if (isMonthParam(value)) return value;
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

export async function getBillingDesk(cityId: string, month: string): Promise<BillingDesk> {
  const start = new Date(`${month}-01T00:00:00.000Z`);

  const [routes, bills, stops, messages] = await withDbTimeout(
    Promise.all([
      prisma.route.findMany({
        where: { cityId, OR: [{ isActive: true }, { monthlyBills: { some: { billingMonth: start } } }] },
        orderBy: [{ code: "asc" }],
        select: { id: true, code: true, name: true, shift: true, driverName: true, vehicle: { select: { code: true, name: true } } },
      }),
      prisma.monthlyBill.findMany({
        where: { billingMonth: start, route: { cityId }, status: { in: OPEN_STATUSES } },
        select: {
          id: true,
          routeId: true,
          customerId: true,
          openingBalance: true,
          deliveryAmount: true,
          paymentAmount: true,
          closingBalance: true,
          status: true,
          customer: { select: { code: true, name: true, area: true, mobile: true, whatsappOptInAt: true } },
        },
      }),
      prisma.monthlyRouteCustomerSequence.findMany({
        where: { sequenceMonth: start, status: "ACTIVE", route: { cityId } },
        select: { routeId: true, customerId: true, sequenceNo: true },
      }),
      // A month's bill messages are only created after the month starts, so the
      // date bound keeps this to about one month of rows.
      prisma.notificationOutbox.findMany({
        where: { customer: { cityId }, template: { startsWith: BILL_TEMPLATE_PREFIX }, createdAt: { gte: start } },
        select: { dedupeKey: true, status: true, createdAt: true, sentAt: true, lastError: true },
      }),
    ]),
    "Loading the billing desk",
    20_000,
  );

  const stopOf = new Map(stops.map((stop) => [`${stop.routeId}:${stop.customerId}`, stop.sequenceNo]));
  const deciding = decidingMessages(messages);
  const routeOrder = new Map(routes.map((route, index) => [route.id, index]));

  return {
    month,
    routes: routes.map((route) => ({
      id: route.id,
      code: route.code,
      name: route.name,
      shift: route.shift,
      driverName: route.driverName,
      vehicleLabel: route.vehicle ? `${route.vehicle.code} · ${route.vehicle.name}` : "",
    })),
    bills: bills
      .map(
        (bill): DeskBill => ({
          id: bill.id,
          routeId: bill.routeId,
          customerId: bill.customerId,
          customerCode: bill.customer.code,
          customerName: bill.customer.name,
          area: bill.customer.area,
          mobile: bill.customer.mobile,
          stop: stopOf.get(`${bill.routeId}:${bill.customerId}`) ?? null,
          openingBalance: Number(bill.openingBalance),
          deliveryAmount: Number(bill.deliveryAmount),
          paymentAmount: Number(bill.paymentAmount),
          closingBalance: Number(bill.closingBalance),
          status: bill.status as DeskBillStatus,
          whatsApp: billWhatsApp(deciding.get(bill.id), bill.customer),
        }),
      )
      .sort(compareDeskBills(routeOrder)),
  };
}

// Loaded when a bill is opened, rather than sent with the whole month.
export async function getBillCard(cityId: string, billId: string): Promise<BillCard | null> {
  const bill = await prisma.monthlyBill.findFirst({
    where: { id: billId, customer: { cityId } },
    select: {
      id: true,
      customerId: true,
      billingMonth: true,
      updatedAt: true,
      items: {
        select: { totalQty: true, averageRate: true, totalAmount: true, product: { select: { name: true, shortName: true, unit: true, displayOrder: true } } },
      },
    },
  });
  if (!bill) return null;

  const [payments, messages] = await Promise.all([
    prisma.payment.findMany({
      where: { customerId: bill.customerId, paymentDate: { gte: bill.billingMonth }, status: { not: "CANCELLED" } },
      orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
      take: 20,
      select: { id: true, paymentDate: true, amount: true, mode: true, status: true, createdAt: true },
    }),
    prisma.notificationOutbox.findMany({
      where: {
        customerId: bill.customerId,
        template: { startsWith: BILL_TEMPLATE_PREFIX },
        OR: [{ dedupeKey: bill.id }, { dedupeKey: { startsWith: `${bill.id}:resend:` } }],
      },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { dedupeKey: true, status: true, createdAt: true, sentAt: true, lastError: true },
    }),
  ]);

  // The bill's received amount was settled when its status last changed.
  const settledAt = bill.updatedAt.getTime();
  return {
    billId: bill.id,
    items: bill.items
      .sort((a, b) => a.product.displayOrder - b.product.displayOrder)
      .map((item) => ({
        product: item.product.shortName || item.product.name,
        unit: item.product.unit,
        qty: Number(item.totalQty),
        rate: Number(item.averageRate),
        amount: Number(item.totalAmount),
      })),
    payments: payments.map((payment) => ({
      id: payment.id,
      date: payment.paymentDate.toISOString().slice(0, 10),
      amount: Number(payment.amount),
      mode: payment.mode,
      status: payment.status,
      afterBill: payment.createdAt.getTime() > settledAt,
    })),
    messages: messages.map((message) => ({
      status: message.status,
      at: (message.sentAt ?? message.createdAt).toISOString(),
      error: message.lastError,
      resend: message.dedupeKey.includes(":resend:"),
    })),
  };
}
