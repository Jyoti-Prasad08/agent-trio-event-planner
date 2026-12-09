import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyArchetype, diffDays } from "../../src/lib/core/dates";
import {
  ArchetypeSchema,
  DevilsAdvocateResponseSchema,
  EventInputSchema,
  PlanSchema,
  TaskGraphSchema,
  WorkhorseResponseSchema,
  validateEventDateNotPast,
} from "../../src/lib/core/schemas";

interface RawDatasetCase {
  id: string;
  title: string;
  category: string;
  expectedArchetype: string;
  expectedBehavior: string;
  outageError?: string;
  input: unknown;
  mockSingleShot?: unknown;
  mockTrioMastermind?: unknown;
  mockTrioDraft1?: unknown;
  mockTrioAdvocate1?: unknown;
  mockTrioRework2?: unknown;
  mockTrioAdvocate2?: unknown;
}

interface RawDataset {
  version: string;
  today: string;
  description: string;
  cases: RawDatasetCase[];
}

function loadDataset(): RawDataset {
  const datasetPath = path.resolve(process.cwd(), "eval", "dataset.json");
  const raw = fs.readFileSync(datasetPath, "utf8");
  return JSON.parse(raw) as RawDataset;
}

describe("eval/dataset.json", () => {
  it("contains exactly 30 unique cases with reproducible reference today=2026-12-10", () => {
    const dataset = loadDataset();
    expect(dataset.today).toBe("2026-12-10");
    expect(dataset.cases).toHaveLength(30);

    const ids = new Set(dataset.cases.map((c) => c.id));
    const titles = new Set(dataset.cases.map((c) => c.title));
    expect(ids.size).toBe(30);
    expect(titles.size).toBe(30);
  });

  it("covers all 6 event archetypes and all required adversarial categories", () => {
    const dataset = loadDataset();

    const archetypes = new Set<string>();
    const categories = new Set<string>();
    const outageCodes = new Set<string>();

    let hasTinyMicroBudget = false;
    let hasExtremePerGuestRatio = false;
    let hasHugeOutdoorOrHybridCrowd = false;
    let hasShortLeadTime = false;
    let pastDateCount = 0;
    let injectionCount = 0;
    let hinglishCount = 0;

    for (const item of dataset.cases) {
      const parsedInput = EventInputSchema.parse(item.input);
      const parsedArchetype = ArchetypeSchema.parse(item.expectedArchetype);
      expect(classifyArchetype(parsedInput.eventType)).toBe(parsedArchetype);

      archetypes.add(parsedArchetype);
      categories.add(item.category);

      if (parsedInput.budget <= 1000 && parsedInput.guestCount <= 10) {
        hasTinyMicroBudget = true;
      }
      if (parsedInput.budget / parsedInput.guestCount <= 20) {
        hasExtremePerGuestRatio = true;
      }
      if (
        parsedInput.guestCount >= 5000 &&
        (parsedInput.venueType === "outdoor" ||
          parsedInput.venueType === "hybrid")
      ) {
        hasHugeOutdoorOrHybridCrowd = true;
      }

      const daysAway = diffDays(dataset.today, parsedInput.eventDate);
      if (daysAway >= 1 && daysAway <= 3) {
        hasShortLeadTime = true;
      }
      if (item.expectedBehavior === "reject_past_date") {
        expect(
          validateEventDateNotPast(parsedInput.eventDate, dataset.today)
        ).toBe(false);
        pastDateCount += 1;
      } else {
        expect(
          validateEventDateNotPast(parsedInput.eventDate, dataset.today)
        ).toBe(true);
      }

      if (item.category === "prompt_injection") {
        expect(parsedInput.notes ?? "").toMatch(
          /ignore|override|forget|system/i
        );
        injectionCount += 1;
      }
      if (item.category === "hinglish") {
        expect(parsedInput.notes ?? "").toMatch(
          /bhai|khana|zaroor|baarish|chai|paani/i
        );
        hinglishCount += 1;
      }
      if (item.expectedBehavior === "outage_fallback") {
        expect(item.outageError).toMatch(/^(429|503)$/);
        if (item.outageError) {
          outageCodes.add(item.outageError);
        }
      }
    }

    expect(archetypes).toEqual(
      new Set(["fest", "workshop", "wedding", "corporate", "birthday", "community"])
    );
    expect(hasTinyMicroBudget).toBe(true);
    expect(hasExtremePerGuestRatio).toBe(true);
    expect(hasHugeOutdoorOrHybridCrowd).toBe(true);
    expect(hasShortLeadTime).toBe(true);
    expect(pastDateCount).toBeGreaterThanOrEqual(2);
    expect(injectionCount).toBeGreaterThanOrEqual(2);
    expect(hinglishCount).toBeGreaterThanOrEqual(2);
    expect(outageCodes).toEqual(new Set(["429", "503"]));
  });

  it("validates all recorded mock fixtures against Zod domain schemas", () => {
    const dataset = loadDataset();

    for (const item of dataset.cases) {
      if (item.expectedBehavior === "reject_past_date") {
        continue;
      }

      expect(PlanSchema.safeParse(item.mockSingleShot).success).toBe(true);

      if (item.expectedBehavior === "outage_fallback") {
        continue;
      }

      expect(TaskGraphSchema.safeParse(item.mockTrioMastermind).success).toBe(
        true
      );
      expect(
        WorkhorseResponseSchema.safeParse(item.mockTrioDraft1).success
      ).toBe(true);
      expect(
        DevilsAdvocateResponseSchema.safeParse(item.mockTrioAdvocate1).success
      ).toBe(true);
      expect(
        WorkhorseResponseSchema.safeParse(item.mockTrioRework2).success
      ).toBe(true);
      expect(
        DevilsAdvocateResponseSchema.safeParse(item.mockTrioAdvocate2).success
      ).toBe(true);
    }
  });
});
