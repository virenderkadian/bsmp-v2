import { test, expect } from "@playwright/test";

// Below the lg breakpoint the sidebar does not exist, so the top bar's menu button and its
// drawer are the only way to move between screens.
test.describe("Navigation on a phone-sized screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the menu opens, lists the screens, navigates and closes", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("complementary").first()).toBeHidden();

    await page.getByRole("button", { name: "Open menu" }).click();
    const menu = page.getByRole("dialog", { name: "Main menu" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("link", { name: "Customers" })).toBeVisible();

    await menu.getByRole("link", { name: "Customers" }).click();
    // The first visit to a screen compiles it in dev, which can take a while.
    await expect(page).toHaveURL(/\/customers/, { timeout: 60_000 });
    await expect(menu).toHaveCount(0);
  });

  test("Escape and the backdrop close the menu without navigating", async ({ page }) => {
    await page.goto("/");
    const menu = page.getByRole("dialog", { name: "Main menu" });

    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    await page.getByRole("button", { name: "Open menu" }).click();
    await page.mouse.click(380, 400);
    await expect(menu).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });
});

test("the menu button is not shown on a desktop-sized screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open menu" })).toBeHidden();
});
