import { test, expect, type Page } from "@playwright/test";
import { TEST_CUSTOMER_1_ID, TEST_CUSTOMER_2_ID, TEST_CUSTOMER_3_ID, TEST_ROUTE_ID, testPrisma as makePrisma } from "./fixtures";

const testPrisma = makePrisma();

// The Billing Desk screen, /billing-desk, against the dev database.
// Uses a month far from any real work so it can create and remove its own
// bills, sequence rows and WhatsApp queue rows.

const MONTH = "2031-03";
const MONTH_DATE = new Date(`${MONTH}-01T00:00:00.000Z`);
const SHOTS = process.env.DESK_SHOTS_DIR;

async function cleanup() {
  const bills = await testPrisma.monthlyBill.findMany({ where: { billingMonth: MONTH_DATE, routeId: TEST_ROUTE_ID }, select: { id: true } });
  const ids = bills.map((bill) => bill.id);
  await testPrisma.notificationOutbox.deleteMany({ where: { dedupeKey: { in: ids } } });
  await testPrisma.payment.deleteMany({ where: { routeId: TEST_ROUTE_ID, notes: "e2e-board" } });
  await testPrisma.payment.deleteMany({ where: { routeId: TEST_ROUTE_ID, paymentDate: new Date("2031-04-02T00:00:00.000Z") } });
  await testPrisma.monthlyBillItem.deleteMany({ where: { monthlyBillId: { in: ids } } });
  await testPrisma.monthlyBill.deleteMany({ where: { id: { in: ids } } });
  await testPrisma.monthlyRouteCustomerSequence.deleteMany({ where: { routeId: TEST_ROUTE_ID, sequenceMonth: MONTH_DATE } });
}

async function seed() {
  await cleanup();
  const customers = [TEST_CUSTOMER_1_ID, TEST_CUSTOMER_2_ID, TEST_CUSTOMER_3_ID];
  await testPrisma.monthlyRouteCustomerSequence.createMany({
    data: customers.map((customerId, index) => ({ routeId: TEST_ROUTE_ID, customerId, sequenceMonth: MONTH_DATE, sequenceNo: index + 1 })),
  });
  const [b1, b2, b3] = await Promise.all(
    [
      { customerId: TEST_CUSTOMER_1_ID, status: "GENERATED" as const, opening: 100, delivery: 900, paid: 300 },
      { customerId: TEST_CUSTOMER_2_ID, status: "LOCKED" as const, opening: 0, delivery: 450, paid: 450 },
      { customerId: TEST_CUSTOMER_3_ID, status: "DRAFT" as const, opening: 50, delivery: 600, paid: 0 },
    ].map((bill) =>
      testPrisma.monthlyBill.create({
        data: {
          customerId: bill.customerId,
          routeId: TEST_ROUTE_ID,
          billingMonth: MONTH_DATE,
          status: bill.status,
          openingBalance: bill.opening,
          deliveryAmount: bill.delivery,
          paymentAmount: bill.paid,
          closingBalance: bill.opening + bill.delivery - bill.paid,
        },
      }),
    ),
  );
  // Customer 1's bill went out on WhatsApp; customer 2's failed.
  await testPrisma.notificationOutbox.createMany({
    data: [
      { customerId: TEST_CUSTOMER_1_ID, template: "monthly_bill_link_v2", recipient: "919000000001", variables: {}, dedupeKey: b1.id, status: "SENT", sentAt: new Date("2031-04-01T10:00:00Z"), createdAt: new Date("2031-04-01T09:59:00Z") },
      { customerId: TEST_CUSTOMER_2_ID, template: "monthly_bill_link_v2", recipient: "919000000002", variables: {}, dedupeKey: b2.id, status: "FAILED", lastError: "Number not on WhatsApp", createdAt: new Date("2031-04-01T09:59:00Z") },
    ],
  });
  return { b1, b2, b3 };
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.describe("Billing Desk", () => {
  test.afterAll(cleanup);

  test("shows a route's bills from stored fields and the WhatsApp queue", async ({ page }) => {
    const { b1 } = await seed();
    await page.goto(`/billing-desk?month=${MONTH}`);
    await expect(page.getByRole("button", { name: "Route summary", exact: true })).toBeVisible();
    await shot(page, "1-all-routes");

    await page.getByRole("navigation", { name: "Routes" }).getByRole("button").filter({ hasText: "ROUTE-01-M" }).first().click();
    const table = page.locator("table");
    await expect(table.getByRole("row")).toHaveCount(5); // header, 3 bills, totals
    await expect(table).toContainText("₹700.00"); // customer 1 closing: 100 + 900 − 300
    await expect(table).toContainText("Sent");
    await expect(table).toContainText("Failed");
    await expect(table.getByRole("row").last()).toContainText("3 bills");
    await shot(page, "2-route");

    // Needs a printed bill: the failed one (customer 2), plus customer 3 if their record can't be messaged.
    await page.getByRole("button", { name: "Needs printed bill" }).click();
    await expect(table).toContainText("Failed");
    await expect(table).not.toContainText("₹700.00");
    await page.getByRole("button", { name: /^All \d/ }).nth(1).click();

    // The bill card.
    await table.getByRole("button", { name: "View" }).first().click();
    const card = page.getByRole("dialog");
    await expect(card).toContainText("Add payment");
    await expect(card).toContainText("Closing");
    await shot(page, "3-card");

    // Status change, confirmed, settles through the existing path.
    await card.getByRole("button", { name: "Locked", exact: true }).click();
    await page.getByRole("button", { name: "Change to Locked" }).click();
    await expect(page.getByRole("status")).toContainText("1 bill changed to Locked.", { timeout: 30_000 });
    await expect.poll(async () => (await testPrisma.monthlyBill.findUniqueOrThrow({ where: { id: b1.id } })).status).toBe("LOCKED");
  });

  test("prints only the chosen bills of a route", async ({ page }) => {
    const { b2, b3 } = await seed();
    await page.goto(`/billing-desk/print?month=${MONTH}&routeId=${TEST_ROUTE_ID}&ids=${b2.id},${b3.id},not-an-id`);
    await expect(page.getByText("2 bill(s) chosen")).toBeVisible();
    await page.goto(`/billing-desk/print?month=${MONTH}&routeId=${TEST_ROUTE_ID}`);
    await expect(page.getByText("3 bill(s)", { exact: false })).toBeVisible();
  });

  test("records a payment from the bill card as Verified", async ({ page }) => {
    const { b3 } = await seed();
    await page.goto(`/billing-desk?month=${MONTH}`);
    await page.getByRole("navigation", { name: "Routes" }).getByRole("button").filter({ hasText: "ROUTE-01-M" }).first().click();
    await page.locator("table").getByRole("row").nth(3).getByRole("button", { name: "View" }).click();
    const card = page.getByRole("dialog");
    await card.getByLabel("Amount").fill("250");
    await card.getByLabel("Date").fill("2031-04-02");
    await card.getByRole("button", { name: "UPI" }).click();
    await card.getByLabel("Reference number").fill("e2e-ref");
    await card.getByRole("button", { name: "Save payment" }).click();
    // The first server action on a cold dev server compiles first, hence the wait.
    await expect(card).toContainText("₹250.00 saved as Verified.", { timeout: 30_000 });
    const payment = await testPrisma.payment.findFirstOrThrow({ where: { customerId: TEST_CUSTOMER_3_ID, paymentDate: new Date("2031-04-02T00:00:00.000Z") } });
    expect([Number(payment.amount), payment.mode, payment.status, payment.routeId, payment.notes]).toEqual([250, "UPI", "VERIFIED", TEST_ROUTE_ID, "Ref: e2e-ref"]);
    expect(b3.status).toBe("DRAFT");
  });

  test("works on a phone: route tabs, cards and the card as a sheet", async ({ page }) => {
    await seed();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/billing-desk?month=${MONTH}`);
    await page.getByRole("navigation", { name: "Routes" }).getByRole("button").filter({ hasText: "ROUTE-01-M" }).first().click();
    await expect(page.locator("table")).toBeHidden();
    await expect(page.getByRole("button", { name: "Payment", exact: true })).toHaveCount(3);
    await shot(page, "4-phone-route");
    await page.getByRole("button", { name: "Payment", exact: true }).first().click();
    await expect(page.getByRole("dialog")).toContainText("Add payment");
    await shot(page, "5-phone-card");
  });
});
