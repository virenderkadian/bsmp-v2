import { test, expect } from "@playwright/test";

// The upgraded Reconciliation screen is opt-in from Settings, per browser; the current screen stays the default.
test("the upgraded screen is off by default and switched on from Settings", async ({ page }) => {
  await page.goto("/reconciliation");
  await expect(page.getByRole("button", { name: "Cycle", exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("link", { name: "Enter stock" })).toHaveCount(0);

  await page.goto("/settings");
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  const toggle = page.getByLabel("Use the upgraded Reconciliation screen");
  await expect(toggle).not.toBeChecked();
  await toggle.check();

  await page.goto("/reconciliation");
  await expect(page.getByRole("button", { name: "Day", exact: true })).toBeVisible({ timeout: 60_000 });

  await page.goto("/settings");
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByLabel("Use the upgraded Reconciliation screen").uncheck();
  await page.goto("/reconciliation");
  await expect(page.getByRole("button", { name: "Cycle", exact: true })).toBeVisible({ timeout: 60_000 });
});
