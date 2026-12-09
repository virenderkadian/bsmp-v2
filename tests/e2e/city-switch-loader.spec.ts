import { test, expect } from "@playwright/test";

// Switching city covers the page with a loader until the new city's data has arrived.
test("switching city shows a loader until the new data is in", async ({ page }) => {
  await page.goto("/customers");
  await expect(page.getByText("E2E Customer One").first()).toBeVisible({ timeout: 60_000 });
  const select = page.getByLabel("Switch city");

  await select.selectOption({ label: "Dev Test City" });
  await expect(page.getByRole("status").filter({ hasText: "Switching to Dev Test City" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Switching to" })).toHaveCount(0, { timeout: 60_000 });
  // Once the loader is gone the new city's data is what is on screen.
  await expect(page.getByText("E2E Customer One")).toHaveCount(0);

  await select.selectOption({ label: "Rohtak" });
  await expect(page.getByRole("status").filter({ hasText: "Switching to Rohtak" })).toBeVisible();
  await expect(page.getByText("E2E Customer One").first()).toBeVisible({ timeout: 60_000 });
});
