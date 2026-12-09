import { CONTINGENCY_TARGET_PCT } from "../rulesCatalog";
import type { BudgetTemplateEntry } from "./types";

export interface BudgetTemplateContext {
  cateringNoteSuffix: string;
  avNoteSuffix: string;
  weatherVenueSuffix: string;
  wantsLivestream: boolean;
  isUltraTight: boolean;
}

export interface BudgetRowSpec {
  id: string;
  category: string;
  ultraTightCategory?: string;
  weight: number;
  streamWeight?: number;
  rationale: string;
  ultraTightRationale?: string;
  isCatering?: boolean;
  isContingency?: boolean;
  isAv?: boolean;
  isSafety?: boolean;
}

function fillBudgetText(raw: string, ctx: BudgetTemplateContext): string {
  return raw
    .replaceAll("{WEATHER}", ctx.weatherVenueSuffix)
    .replaceAll("{AV}", ctx.avNoteSuffix)
    .replaceAll("{CAT}", ctx.cateringNoteSuffix)
    .replaceAll("{CONTINGENCY}", String(CONTINGENCY_TARGET_PCT));
}

function resolveRowWeight(row: BudgetRowSpec, ctx: BudgetTemplateContext): number {
  if (row.isCatering && ctx.isUltraTight) return 0;
  if (row.isAv && ctx.wantsLivestream && row.streamWeight !== undefined) return row.streamWeight;
  return row.weight;
}

function buildRowFlags(row: BudgetRowSpec): Partial<BudgetTemplateEntry> {
  return {
    ...(row.isCatering ? { isCatering: true } : {}),
    ...(row.isContingency ? { isContingency: true } : {}),
    ...(row.isAv ? { isAv: true } : {}),
    ...(row.isSafety ? { isSafety: true } : {}),
  };
}

function buildSingleBudgetEntry(
  row: BudgetRowSpec,
  ctx: BudgetTemplateContext
): BudgetTemplateEntry {
  const tightCat = Boolean(row.isCatering && ctx.isUltraTight);
  const category = tightCat && row.ultraTightCategory ? row.ultraTightCategory : row.category;
  const rawNote = tightCat && row.ultraTightRationale ? row.ultraTightRationale : row.rationale;
  return {
    id: row.id,
    category,
    weight: resolveRowWeight(row, ctx),
    rationale: fillBudgetText(rawNote, ctx),
    ...buildRowFlags(row),
  };
}

export function materializeBudgetRows(
  rows: readonly BudgetRowSpec[],
  ctx: BudgetTemplateContext
): BudgetTemplateEntry[] {
  return rows.map((row) => buildSingleBudgetEntry(row, ctx));
}
