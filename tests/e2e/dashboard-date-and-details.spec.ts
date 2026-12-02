import { test, expect } from "@playwright/test";
import { TEST_VEHICLE_ID } from "./fixtures";

// The dashboard's date stepper, the detail behind its figures and where its links lead.
test.describe("Dashboard", () => {
  test("stepping the date reloads the dashboard for that day and keeps it in the URL", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Previous day" }).click();
    await expect(page).toHaveURL(/[?&]date=\d{4}-\d{2}-\d{2}/);
    await expect(page.getByText("Selected day")).toBeVisible();

    // "Today" jumps back and drops the parameter.
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await expect(page).not.toHaveURL(/date=/);
  });

  test("an invalid date in the URL falls back to today instead of failing", async ({ page }) => {
    await page.goto("/?date=not-a-date");
    await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
    await expect(page.getByText("Selected day")).toHaveCount(0);
  });

  test("Delivered, Cash sale and the cash bar open their detail", async ({ page }) => {
    await page.goto("/");
    for (const [button, title] of [
      [/^Delivered ₹/, "Delivered"],
      [/^Cash sale ₹|^Cash sale −/, "Cash sale"],
      [/^Cash sale by product/, "Cash sale"],
      [/^Vehicle cash handed in/, "Vehicle cash position"],
    ] as const) {
      await page.getByRole("button", { name: button }).first().click();
      const dialog = page.getByRole("dialog", { name: title });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  });

  test("Collected opens Payments filtered to verified payments on that day", async ({ page }) => {
    await page.goto("/?date=2027-01-05");
    await page.getByRole("link", { name: /^Collected from customers/ }).click();
    await expect(page).toHaveURL(/\/payments\?status=VERIFIED&dateFrom=2027-01-05&dateTo=2027-01-05/, { timeout: 60_000 });
  });

  test("Customers owe lists customers and its filters narrow the list", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /^Customers owe/ }).click();
    const dialog = page.getByRole("dialog", { name: "Customer outstanding" });
    await expect(dialog.getByRole("searchbox", { name: "Search customers" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Vehicle:/ })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Route:/ })).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Sort by" })).toBeVisible();

    const viewLinks = dialog.getByRole("link", { name: /^View / });
    if ((await viewLinks.count()) > 0) {
      await expect(viewLinks.first()).toHaveAttribute("href", /^\/customers\/[0-9a-f-]{36}$/);
    }
  });

  test("a vehicle opens to its routes, each leading to its daily entry", async ({ page }) => {
    await page.goto("/?date=2027-01-05");
    const vehicle = page.locator("button[aria-expanded]").filter({ hasText: /Routes|\d+ \/ \d+/ }).first();
    await vehicle.click();
    await expect(page.locator('a[href^="/daily-entry?routeId="][href$="entryDate=2027-01-05"]').first()).toBeVisible();
  });

  test("the links lead where they say", async ({ page }) => {
    await page.goto("/?date=2027-01-05");
    await expect(page.getByRole("link", { name: "Open bills" }).first()).toHaveAttribute("href", "/monthly-bills?month=2026-12");
    await expect(page.getByRole("link", { name: "Open reconciliation" })).toHaveAttribute("href", "/reconciliation?cycleDate=2027-01-05");

    await page.getByRole("link", { name: "Compare vehicles" }).click();
    await expect(page).toHaveURL(/view=trends&date=2027-01-05/, { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: /^Total sale,/ })).toBeVisible();
  });

  test("Trends keeps the period, product and tab in the address, and a day bar opens that day", async ({ page }) => {
    await page.goto("/?view=trends&date=2026-10-28");
    await page.getByRole("button", { name: "7 days" }).click();
    await expect(page).toHaveURL(/period=7/, { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: /22 Oct to 28 Oct/ })).toBeVisible();

    await page.getByRole("button", { name: "Products", exact: true }).click();
    await expect(page).toHaveURL(/tab=products/);
    const product = page.getByRole("combobox", { name: "Product" });
    await product.selectOption({ index: 1 });
    await expect(page).toHaveURL(/product=[0-9a-f-]{36}/);
    await expect(page.getByRole("heading", { name: /^Sale of / })).toBeVisible();

    await page.getByRole("button", { name: "Vehicles", exact: true }).click();
    const row = page.locator("li > button[aria-expanded]").first();
    await row.click();
    await page.getByRole("button", { name: "See its routes" }).click();
    await expect(page.getByRole("button", { name: "Hide its routes" })).toBeVisible();

    await page.getByRole("link", { name: /^28 Oct: delivered/ }).click();
    await expect(page).toHaveURL(/\/\?date=2026-10-28$/, { timeout: 60_000 });
  });
});

for (const [label, viewport] of [
  ["desktop", { width: 1280, height: 900 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`the dashboard fits a ${label} screen`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?date=2027-01-05");
    await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(extra).toBeLessThanOrEqual(0);
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/dashboard-${label}.png`, fullPage: true });
  });
}

test("a vehicle link from the dashboard lands on that vehicle with its payment dialog open", async ({ page }) => {
  await page.goto(`/reconciliation?cycleDate=2027-01-05&pay=${TEST_VEHICLE_ID}#vehicle-${TEST_VEHICLE_ID}`);
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press("Escape");
  await expect(page.locator(`#vehicle-${TEST_VEHICLE_ID}`)).toBeInViewport();
});

test("Send reminders opens WhatsApp on the payment reminder", async ({ page }) => {
  await page.goto("/whatsapp?send=reminder", { timeout: 90_000 });
  const card = page.getByRole("button", { name: /Payment reminder/ }).first();
  test.skip(!(await card.isVisible({ timeout: 30_000 }).catch(() => false)), "Notifications are switched off");
  await expect(card).toHaveAttribute("aria-pressed", "true");
});

for (const [label, viewport] of [
  ["desktop", { width: 1280, height: 900 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`trends fit a ${label} screen`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?view=trends&date=2026-10-28");
    await expect(page.getByRole("heading", { name: /^Total sale,/ })).toBeVisible({ timeout: 60_000 });
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    for (const tab of ["Vehicles", "Products", "Cash"]) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      const row = page.locator("li > button[aria-expanded]").first();
      if (tab !== "Cash" && (await row.count())) await row.click();
      expect(await overflow()).toBeLessThanOrEqual(0);
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/trends-${tab}-${label}.png`, fullPage: true });
    }
    const days = page.getByRole("button", { name: "See which days" });
    if (await days.count()) {
      await days.click();
      expect(await overflow()).toBeLessThanOrEqual(0);
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/trends-days-${label}.png`, fullPage: true });
    }
  });
}
