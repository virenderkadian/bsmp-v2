import { test, expect } from "@playwright/test";

// Payments list, the collection sheet and the WhatsApp Today tab on a phone: no sideways
// page scroll, and the card layout is what shows. Nothing here sends or saves anything.
const SHOTS = process.env.SHOTS_DIR;

test.describe("Phone layouts", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const noOverflow = async (page: import("@playwright/test").Page, name: string) => {
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(extra, `${name} overflows sideways`).toBeLessThanOrEqual(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-${name}.png`, fullPage: true });
  };

  test("payments list shows cards and collapsible filters", async ({ page }) => {
    await page.goto("/payments", { timeout: 90_000 });
    await expect(page.getByRole("link", { name: "Collect payments" })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("table")).toBeHidden();
    await expect(page.getByRole("button", { name: /^Filters/ })).toBeVisible();
    await expect(page.getByLabel("From date")).toBeHidden();
    await page.getByRole("button", { name: /^Filters/ }).click();
    await expect(page.getByLabel("From date")).toBeVisible();
    await noOverflow(page, "payments");
  });

  test("collection sheet has no sideways overflow", async ({ page }) => {
    await page.goto("/payments/bulk-entry", { timeout: 90_000 });
    await expect(page.getByRole("heading", { name: "Payment entry sheet" }).or(page.getByText(/Load a route/)).first()).toBeVisible({ timeout: 60_000 });
    await noOverflow(page, "bulk-entry");
  });

  test("WhatsApp Today tab opens from the link and fits", async ({ page }) => {
    await page.goto("/whatsapp?tab=today", { timeout: 90_000 });
    const group = page.getByRole("group", { name: "Group by" });
    test.skip(!(await group.isVisible({ timeout: 30_000 }).catch(() => false)), "Notifications are switched off");
    await expect(page.getByRole("button", { name: /Send all not sent/ })).toBeVisible();
    await noOverflow(page, "whatsapp-today");
  });
});
