import { PrismaClient } from "@prisma/client";
import { test, expect, type Page } from "@playwright/test";
import { TEST_CITY_ID, TEST_CUSTOMER_1_ID } from "./fixtures";

// Needs the dev server started with NOTIFICATIONS_ENABLED=true and NOTIFICATIONS_AGENT_SECRET
// set, otherwise the WhatsApp screen is off and these are skipped.
const prisma = new PrismaClient();
const NUMBER = "9800012345";

let original: { mobile: string | null; code: string };

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  original = await prisma.customer.findFirstOrThrow({ where: { id: TEST_CUSTOMER_1_ID, cityId: TEST_CITY_ID }, select: { mobile: true, code: true } });
  await prisma.customer.update({ where: { id: TEST_CUSTOMER_1_ID }, data: { mobile: null } });
});

test.afterAll(async () => {
  await prisma.customer.update({ where: { id: TEST_CUSTOMER_1_ID }, data: { mobile: original.mobile } });
  await prisma.$disconnect();
});

async function openConsent(page: Page) {
  await page.goto("/whatsapp");
  test.skip((await page.getByText("WhatsApp messaging is not enabled").count()) > 0, "WhatsApp is not enabled on this server");
  await page.getByRole("button", { name: /^Consent/ }).click();
  await expect(page.getByText(/customers can get WhatsApp messages/)).toBeVisible();
}

test("overview, filters and chips", async ({ page }) => {
  await openConsent(page);
  await expect(page.getByText("Routes, most missing numbers first")).toBeVisible();
  await page.screenshot({ path: "test-results/consent-overview.png", fullPage: true });

  await page.getByRole("button", { name: /^Filters/ }).click();
  const panel = page.getByRole("dialog", { name: "Filters" });
  await panel.getByLabel("Mobile number").selectOption("missing");
  await panel.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Clear filter: Mobile number: No usable number" })).toBeVisible();
  await expect(page.getByText(/^Showing \d+ of \d+ customers/)).toBeVisible();
  await page.getByRole("button", { name: /^Customers/ }).click();
  await expect(page.getByText("Add missing numbers")).toBeVisible();

  await page.getByRole("button", { name: "Clear filter: Mobile number: No usable number" }).click();
  await expect(page.getByText(/^Showing \d+ of/)).toHaveCount(0);
});

test("a wrong number is refused, a good one is saved without recording consent", async ({ page }) => {
  await openConsent(page);
  await page.getByPlaceholder("Search any customer by code, name or number").fill(original.code);
  const input = page.getByRole("textbox", { name: /^Mobile number for / }).first();
  const row = page.locator("li", { has: input });

  await input.fill("12345");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(row.getByText(/Unrecognised number format/)).toBeVisible({ timeout: 30_000 });

  const before = await prisma.customer.findFirstOrThrow({ where: { id: TEST_CUSTOMER_1_ID, cityId: TEST_CITY_ID }, select: { whatsappOptInAt: true } });
  await input.fill("+91 98000 12345");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(new RegExp(`^Saved ${NUMBER}`))).toBeVisible({ timeout: 30_000 });

  const after = await prisma.customer.findFirstOrThrow({ where: { id: TEST_CUSTOMER_1_ID, cityId: TEST_CITY_ID }, select: { mobile: true, whatsappOptInAt: true } });
  expect(after.mobile).toBe(NUMBER);
  expect(after.whatsappOptInAt).toEqual(before.whatsappOptInAt);
});

test("a route opens and the phone layout renders", async ({ page }) => {
  await openConsent(page);
  await page.getByRole("button", { name: /^No route this month|^ROUTE|^E2E/ }).first().click();
  await expect(page.getByPlaceholder("Search this route")).toBeVisible();
  await expect(page.getByRole("button", { name: /All routes/ })).toBeVisible();
  await page.screenshot({ path: "test-results/consent-route.png", fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /All routes/ }).click();
  await page.screenshot({ path: "test-results/consent-phone.png" });
  // Nothing may push the page sideways on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
