import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";
import fs from "node:fs/promises";

interface CspViolationRecord {
  violatedDirective: string;
  blockedURI: string;
}

declare global {
  interface Window {
    __cspViolations?: CspViolationRecord[];
  }
}

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];

async function assertCleanAxeAndViewport(page: Page, label: string): Promise<void> {
  const axeResult = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(axeResult.violations, `Axe violations on ${label}`).toEqual([]);

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth, `Horizontal overflow on ${label}`).toBeLessThanOrEqual(
    overflow.innerWidth
  );
}

async function tabToAndActivate(
  page: Page,
  targetLocator: ReturnType<Page["locator"]>,
  key: "Space" | "Enter"
): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    const isFocused = await targetLocator.evaluate((el) => document.activeElement === el);
    if (isFocused) {
      await page.keyboard.press(key);
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error("Could not reach target element via Tab within 40 presses");
}

async function verifyTabsAndExplainDrawer(page: Page): Promise<void> {
  const scheduleTab = page.getByRole("tab", { name: "Schedule" });
  await scheduleTab.focus();
  for (const label of ["Budget", "Checklist", "Audit Trail", "Scenarios"]) {
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: label })).toHaveAttribute("aria-selected", "true");
    await assertCleanAxeAndViewport(page, `${label} tab`);
  }
  await page.keyboard.press("Home");
  await expect(scheduleTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Scenarios" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "Audit Trail" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await page.keyboard.press("Home");

  const firstScheduleItem = page.locator("#panel-schedule ul li button").first();
  await firstScheduleItem.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /Rule Provenance/i })).toBeFocused();
  await assertCleanAxeAndViewport(page, "Explain Drawer open");
  await page.keyboard.press("Escape");
  await expect(firstScheduleItem).toBeFocused();
}

async function verifyDownloadsAndReload(page: Page, eventTitle: string): Promise<void> {
  const [icsDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Export \.ics/i }).click(),
  ]);
  const icsPath = await icsDownload.path();
  expect(icsPath).toBeTruthy();
  if (icsPath) {
    const icsContent = await fs.readFile(icsPath, "utf8");
    expect(icsContent).toContain("BEGIN:VCALENDAR");
    expect(icsContent).toContain("END:VCALENDAR");
    expect(icsContent).toContain(eventTitle);
  }

  const [mdDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Export Markdown/i }).click(),
  ]);
  const mdPath = await mdDownload.path();
  expect(mdPath).toBeTruthy();
  if (mdPath) {
    const mdContent = await fs.readFile(mdPath, "utf8");
    expect(mdContent).toContain(`# Event Plan: ${eventTitle}`);
  }

  await page.reload();
  const resultsHeading = page.locator("#results-heading");
  await expect(resultsHeading).toBeVisible();
  await expect(resultsHeading).toContainText(eventTitle);
  const activeIdAfterReload = await page.evaluate(() => document.activeElement?.id ?? "");
  expect(activeIdAfterReload).not.toBe("results-heading");
}

test.describe("Agent Trio Production E2E Suite", () => {
  test("passes zero-CSP-violation, WCAG 2.2 AA axe, zero overflow, keyboard-only flow, reload persistence, and real downloads", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        window.__cspViolations?.push({
          violatedDirective: event.violatedDirective,
          blockedURI: event.blockedURI,
        });
      });
    });

    const homeRes = await page.goto("/");
    expect(homeRes?.status()).toBe(200);
    const cspHeader = homeRes?.headers()["content-security-policy"] ?? "";
    expect(cspHeader).not.toContain("'unsafe-inline'");
    expect(cspHeader).not.toContain("'unsafe-eval'");
    expect(homeRes?.headers()["cross-origin-opener-policy"]).toBe("same-origin");
    expect(homeRes?.headers()["cross-origin-resource-policy"]).toBe("same-origin");
    await assertCleanAxeAndViewport(page, "initial load");

    const eventTypeInput = page.locator("#field-eventType");
    await eventTypeInput.fill("A");
    const budgetInput = page.locator("#field-budget");
    await budgetInput.fill("500");
    const submitBtn = page.getByRole("button", { name: /Generate Verified Plan/i });
    await tabToAndActivate(page, submitBtn, "Enter");

    const errorSummary = page.locator('[role="alert"]', { hasText: /Please fix/i });
    await expect(errorSummary).toBeVisible();
    await expect(errorSummary).toBeFocused();
    await assertCleanAxeAndViewport(page, "validation error summary");

    const jumpLink = errorSummary.locator('a[href="#field-eventType"]');
    await jumpLink.focus();
    await page.keyboard.press("Enter");
    await expect(eventTypeInput).toBeFocused();

    const eventTitle = "E2E Resilience Summit";
    await eventTypeInput.fill(eventTitle);
    await budgetInput.fill("45000");

    const outageSwitch = page.getByRole("switch");
    await tabToAndActivate(page, outageSwitch, "Space");
    await expect(outageSwitch).toHaveAttribute("aria-checked", "true");
    await tabToAndActivate(page, submitBtn, "Enter");

    const resultsHeading = page.locator("#results-heading");
    await expect(resultsHeading).toBeVisible({ timeout: 20_000 });
    await expect(resultsHeading).toContainText(eventTitle);
    await expect(resultsHeading).toBeFocused();
    await assertCleanAxeAndViewport(page, "completed War Room + Schedule tab");

    await verifyTabsAndExplainDrawer(page);
    await verifyDownloadsAndReload(page, eventTitle);

    const cspViolations = await page.evaluate(() => window.__cspViolations ?? []);
    expect(cspViolations).toEqual([]);
  });

  test("enforces live API security invariants on /api/plan (403, 415, 413, 400)", async ({
    request,
  }) => {
    const crossOrigin = await request.post("/api/plan", {
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      data: {
        eventType: "Workshop",
        eventDate: "2027-01-15",
        budget: 25000,
        guestCount: 40,
        venueType: "indoor",
      },
    });
    expect(crossOrigin.status()).toBe(403);

    const wrongContentType = await request.post("/api/plan", {
      headers: { "Content-Type": "text/plain" },
      data: "not json",
    });
    expect(wrongContentType.status()).toBe(415);

    const oversized = await request.post("/api/plan", {
      headers: { "Content-Type": "application/json" },
      data: {
        eventType: "Workshop",
        eventDate: "2027-01-15",
        budget: 25000,
        guestCount: 40,
        venueType: "indoor",
        notes: "A".repeat(9 * 1024),
      },
    });
    expect(oversized.status()).toBe(413);

    const invalidPayload = await request.post("/api/plan", {
      headers: { "Content-Type": "application/json" },
      data: {
        eventType: "Workshop",
        eventDate: "2027-01-15",
        budget: 500,
        guestCount: 40,
        venueType: "indoor",
      },
    });
    expect(invalidPayload.status()).toBe(400);
  });
});
