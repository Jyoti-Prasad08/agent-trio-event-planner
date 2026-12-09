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

interface CoverageAccumulator {
  archetypes: Set<string>;
  categories: Set<string>;
  outageCodes: Set<string>;
  hasTinyMicroBudget: boolean;
  hasExtremePerGuestRatio: boolean;
  hasHugeOutdoorOrHybridCrowd: boolean;
  hasShortLeadTime: boolean;
  pastDateCount: number;
  injectionCount: number;
  hinglishCount: number;
}

function recordScaleCoverage(
  parsedInput: ReturnType<typeof EventInputSchema.parse>,
  today: string,
  acc: CoverageAccumulator
): void {
  acc.hasTinyMicroBudget ||= parsedInput.budget <= 1000 && parsedInput.guestCount <= 10;
  acc.hasExtremePerGuestRatio ||= parsedInput.budget / parsedInput.guestCount <= 20;
  acc.hasHugeOutdoorOrHybridCrowd ||=
    parsedInput.guestCount >= 5000 && parsedInput.venueType !== "indoor";
  const daysAway = diffDays(today, parsedInput.eventDate);
  acc.hasShortLeadTime ||= daysAway >= 1 && daysAway <= 3;
}

function recordAdversarialCoverage(
  item: RawDatasetCase,
  notes: string,
  acc: CoverageAccumulator
): void {
  if (item.category === "prompt_injection") {
    expect(notes).toMatch(/ignore|override|forget|system/i);
    acc.injectionCount += 1;
  }
  if (item.category === "hinglish") {
    expect(notes).toMatch(/bhai|khana|zaroor|baarish|chai|paani/i);
    acc.hinglishCount += 1;
  }
  if (item.expectedBehavior === "outage_fallback") {
    expect(item.outageError).toMatch(/^(429|503)$/);
    if (item.outageError) {
      acc.outageCodes.add(item.outageError);
    }
  }
}

function inspectDatasetCase(item: RawDatasetCase, today: string, acc: CoverageAccumulator): void {
  const parsedInput = EventInputSchema.parse(item.input);
  const parsedArchetype = ArchetypeSchema.parse(item.expectedArchetype);
  expect(classifyArchetype(parsedInput.eventType)).toBe(parsedArchetype);
  acc.archetypes.add(parsedArchetype);
  acc.categories.add(item.category);
  recordScaleCoverage(parsedInput, today, acc);

  const expectedNotPast = item.expectedBehavior !== "reject_past_date";
  expect(validateEventDateNotPast(parsedInput.eventDate, today)).toBe(expectedNotPast);
  if (!expectedNotPast) {
    acc.pastDateCount += 1;
  }
  recordAdversarialCoverage(item, parsedInput.notes ?? "", acc);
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
    const acc: CoverageAccumulator = {
      archetypes: new Set<string>(),
      categories: new Set<string>(),
      outageCodes: new Set<string>(),
      hasTinyMicroBudget: false,
      hasExtremePerGuestRatio: false,
      hasHugeOutdoorOrHybridCrowd: false,
      hasShortLeadTime: false,
      pastDateCount: 0,
      injectionCount: 0,
      hinglishCount: 0,
    };

    for (const item of dataset.cases) {
      inspectDatasetCase(item, dataset.today, acc);
    }

    expect(acc.archetypes).toEqual(
      new Set(["fest", "workshop", "wedding", "corporate", "birthday", "community"])
    );
    expect(acc.categories.size).toBeGreaterThanOrEqual(8);
    expect(acc.hasTinyMicroBudget).toBe(true);
    expect(acc.hasExtremePerGuestRatio).toBe(true);
    expect(acc.hasHugeOutdoorOrHybridCrowd).toBe(true);
    expect(acc.hasShortLeadTime).toBe(true);
    expect(acc.pastDateCount).toBeGreaterThanOrEqual(2);
    expect(acc.injectionCount).toBeGreaterThanOrEqual(2);
    expect(acc.hinglishCount).toBeGreaterThanOrEqual(2);
    expect(acc.outageCodes).toEqual(new Set(["429", "503"]));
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

      expect(TaskGraphSchema.safeParse(item.mockTrioMastermind).success).toBe(true);
      expect(WorkhorseResponseSchema.safeParse(item.mockTrioDraft1).success).toBe(true);
      expect(DevilsAdvocateResponseSchema.safeParse(item.mockTrioAdvocate1).success).toBe(true);
      expect(WorkhorseResponseSchema.safeParse(item.mockTrioRework2).success).toBe(true);
      expect(DevilsAdvocateResponseSchema.safeParse(item.mockTrioAdvocate2).success).toBe(true);
    }
  });
});
