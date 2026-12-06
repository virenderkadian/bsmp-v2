import { test, expect } from "@playwright/test";
import { RECON_V2_COOKIE } from "../../src/lib/feature-flags";
import { testPrisma, testDate, TEST_PRODUCT_ID, TEST_VEHICLE_ID } from "./fixtures";

// Both come from ensureTestData() rather than being hardcoded — the previous
// literals pointed at rows that only exist in the production database.
const VEHICLE_ID = TEST_VEHICLE_ID;
const BUFFALO_MILK_ID = TEST_PRODUCT_ID;

test.describe("Reconciliation", () => {
  // The upgraded screen is opt-in per browser.
  test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([{ name: RECON_V2_COOKIE, value: "1", url: baseURL! }]);
  });

  const cycleDate = testDate("20");

  test.afterAll(async () => {
    await testPrisma().vehicleCycleStock.deleteMany({
      where: { vehicleId: VEHICLE_ID, cycleDate: new Date(`${cycleDate}T00:00:00.000Z`) },
    });
    await testPrisma().vehicleCashSalePayment.deleteMany({
      where: { vehicleId: VEHICLE_ID, cycleDate: new Date(`${cycleDate}T00:00:00.000Z`) },
    });
  });

  const day = new Date(`${cycleDate}T00:00:00.000Z`);
  const savedStock = () =>
    testPrisma().vehicleCycleStock.findUnique({
      where: { vehicleId_productId_cycleDate: { vehicleId: VEHICLE_ID, productId: BUFFALO_MILK_ID, cycleDate: day } },
    });
  const figures = async () => {
    const row = await savedStock();
    return row ? [Number(row.givenQty), Number(row.returnedQty)] : null;
  };

  test("the evening sheet saves what was given", async ({ page }) => {
    await testPrisma().vehicleCycleStock.deleteMany({ where: { vehicleId: VEHICLE_ID, cycleDate: day } });
    await page.goto(`/reconciliation?cycleDate=${cycleDate}&view=entry&step=given&vehicle=${VEHICLE_ID}`);
    await page.waitForLoadState("networkidle");

    const { name } = await testPrisma().vehicle.findUniqueOrThrow({ where: { id: VEHICLE_ID }, select: { name: true } });
    await page.getByRole("textbox", { name: `${name} Buffalo Milk given`, exact: true }).fill("100");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect.poll(figures, { timeout: 30_000 }).toEqual([100, 0]);
  });

  test("a figure on the day becomes a box when clicked, and editing keeps the saved rate", async ({ page }) => {
    await testPrisma().vehicleCycleStock.update({
      where: { vehicleId_productId_cycleDate: { vehicleId: VEHICLE_ID, productId: BUFFALO_MILK_ID, cycleDate: day } },
      data: { rateSnapshot: 55 },
    });
    await page.goto(`/reconciliation?cycleDate=${cycleDate}#vehicle-${VEHICLE_ID}`);
    await page.waitForLoadState("networkidle");
    const vehicle = page.locator(`#vehicle-${VEHICLE_ID}`);
    const product = vehicle.locator('[data-product="Buffalo Milk"]');

    // Escape leaves the figure as it was.
    await product.getByRole("button", { name: "Change Buffalo Milk given" }).click();
    await product.getByRole("textbox").fill("999");
    await product.getByRole("textbox").press("Escape");
    await expect(product.getByRole("textbox")).toHaveCount(0);

    await product.getByRole("button", { name: "Change Buffalo Milk returned" }).click();
    await product.getByRole("textbox").fill("2");
    await product.getByRole("textbox").press("Enter");

    await expect.poll(figures, { timeout: 30_000 }).toEqual([100, 2]);
    expect(Number((await savedStock())?.rateSnapshot)).toBe(55);
  });

  test("fast entry takes a vehicle and its figures by keyboard", async ({ page }) => {
    const { code } = await testPrisma().vehicle.findUniqueOrThrow({ where: { id: VEHICLE_ID }, select: { code: true } });
    await page.goto(`/reconciliation?cycleDate=${cycleDate}&view=entry&step=given&mode=fast`);
    await page.waitForLoadState("networkidle");
    const box = page.getByPlaceholder("Number, code or name");
    await box.fill(code);
    await box.press("Enter");
    const boxes = page.locator('input[aria-label$=" given"]');
    const count = await boxes.count();
    for (let index = 0; index < count; index += 1) {
      const input = boxes.nth(index);
      await expect(input).toBeFocused();
      if ((await input.getAttribute("aria-label"))?.endsWith("Buffalo Milk given")) await input.fill("120");
      await input.press("Enter");
    }
    await expect(box).toBeFocused();
    await page.getByRole("button", { name: "Save all (1)" }).click();

    // Only the given figure was sent: the return and the rate stand.
    await expect.poll(figures, { timeout: 30_000 }).toEqual([120, 2]);
    expect(Number((await savedStock())?.rateSnapshot)).toBe(55);
  });

  test("missed days saves only what was changed", async ({ page }) => {
    const before = await savedStock();
    const earlier = testDate("19");
    const earlierDay = new Date(`${earlier}T00:00:00.000Z`);
    await testPrisma().vehicleCycleStock.deleteMany({ where: { vehicleId: VEHICLE_ID, cycleDate: earlierDay } });
    await page.goto(`/reconciliation?view=missed&vehicleId=${VEHICLE_ID}&from=${earlier}&to=${cycleDate}`);
    await page.waitForLoadState("networkidle");

    const row = page.locator(`[data-day="${earlier}"]`);
    await expect(row.getByText("Missing")).toBeVisible();
    await row.locator('input[aria-label$="Buffalo Milk given"]').fill("40");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible({ timeout: 30_000 });

    const created = await testPrisma().vehicleCycleStock.findMany({ where: { vehicleId: VEHICLE_ID, cycleDate: earlierDay } });
    expect(created.map((stock) => [Number(stock.givenQty), Number(stock.returnedQty)])).toEqual([[40, 0]]);
    expect((await savedStock())?.updatedAt).toEqual(before?.updatedAt);
    await testPrisma().vehicleCycleStock.deleteMany({ where: { vehicleId: VEHICLE_ID, cycleDate: earlierDay } });
  });

  test("records cash handed in for a cycle", async ({ page }) => {
    await page.goto(`/reconciliation?cycleDate=${cycleDate}&pay=${VEHICLE_ID}`);
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[name="amount"]').fill("450");
    await dialog.getByRole("button", { name: "Record ₹450" }).click();

    // The dialog closes on success.
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    const payment = await testPrisma().vehicleCashSalePayment.findFirst({
      where: { vehicleId: VEHICLE_ID, cycleDate: day },
    });

    expect(Number(payment?.amount)).toBe(450);
    expect(payment?.mode).toBe("CASH");
    expect(payment?.status).toBe("VERIFIED");
  });

  for (const [label, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 390, height: 844 }],
  ] as const) {
    test(`reconciliation fits a ${label} screen`, async ({ page }) => {
      await page.setViewportSize(viewport);
      for (const [name, path] of [
        ["day", `/reconciliation?cycleDate=2026-10-28`],
        ["given", `/reconciliation?cycleDate=2026-10-28&view=entry&step=given`],
        ["returned", `/reconciliation?cycleDate=2026-10-28&view=entry&step=returned`],
        ["fast", `/reconciliation?cycleDate=2026-10-28&view=entry&step=returned&mode=fast`],
        ["missed", `/reconciliation?view=missed&to=2026-10-28`],
        ["report", `/reconciliation?tab=cash-report&from=2026-10-22&to=2026-10-28`],
      ]) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        if (name === "day") {
          const toggle = page.locator("li button[aria-expanded]").first();
          await toggle.click();
          if (process.env.SHOTS_DIR) await page.locator('li button[aria-label$=" given"]').first().click().catch(() => {});
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), name).toBeLessThanOrEqual(0);
        if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/recon-${name}-${label}.png`, fullPage: true });
      }
    });
  }
});
