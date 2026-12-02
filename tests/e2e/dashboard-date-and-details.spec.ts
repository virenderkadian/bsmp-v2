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
    await expect(page.getByRole("heading", { name: "Analytics range" })).toBeVisible();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/view=trends/, { timeout: 60_000 });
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
