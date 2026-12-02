import { test, expect } from "@playwright/test";

// The four WhatsApp tabs and the single Send flow. Nothing here queues or sends a message.
// Skips where notifications are switched off, because the screen is not served then.
const SHOTS = process.env.SHOTS_DIR;

for (const [label, viewport] of [
  ["desktop", { width: 1280, height: 900 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test.describe(`WhatsApp send screen (${label})`, () => {
    test.use({ viewport });

    test("four tabs, six message types, no sideways overflow", async ({ page }) => {
      test.setTimeout(180_000);
      await page.goto("/whatsapp", { timeout: 90_000 });
      const send = page.getByRole("button", { name: /^Send$/ });
      test.skip(!(await send.isVisible({ timeout: 30_000 }).catch(() => false)), "Notifications are switched off");

      const noOverflow = async (name: string) => {
        const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(extra, `${name} overflows sideways`).toBeLessThanOrEqual(0);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${label}-${name}.png`, fullPage: true });
      };

      for (const kind of ["Monthly bill", "Payment reminder", "Delivery update", "Payment receipt", "Rate change notice", "Delivery notice"]) {
        const card = page.getByRole("button", { name: new RegExp(kind) }).first();
        await card.click();
        await expect(card).toHaveAttribute("aria-pressed", "true");
        // A city with no generated bills has nothing to preview, and says so instead.
        await expect(
          page.getByRole("heading", { name: "What the customer receives" }).or(page.getByText("No generated bills yet")),
        ).toBeVisible();
        await noOverflow(kind.replaceAll(" ", "-"));
      }

      await page.getByRole("button", { name: /Payment reminder/ }).first().click();
      await page.getByRole("button", { name: "Check who is eligible" }).click();
      await expect(page.getByRole("status").filter({ hasText: /\S/ }).first()).toBeVisible({ timeout: 60_000 });
      await noOverflow("reminder-list");

      await page.getByRole("button", { name: /^Outbox/ }).click();
      await noOverflow("outbox");
    });
  });
}
