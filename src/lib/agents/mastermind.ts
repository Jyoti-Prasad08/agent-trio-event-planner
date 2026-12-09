import { validateTaskGraphDag } from "../core/dag";
import {
  type Archetype,
  type EventInput,
  type TaskGraph,
  TaskGraphSchema,
  type TaskStep,
} from "../core/schemas";
import type { LlmClient, LlmFailureReason } from "../llm/types";
import { MASTERMIND_SYSTEM_PROMPT, buildSharedContextBlock } from "./prompts";

type MastermindFailureReason = LlmFailureReason | "invalid_task_graph_dag";

export type MastermindResult =
  | {
      ok: true;
      taskGraph: TaskGraph;
      layers: TaskStep[][];
      attempts: number;
      modelUsed: string;
    }
  | {
      ok: false;
      reason: MastermindFailureReason;
      message: string;
      attempts: number;
    };

export interface RunMastermindParams {
  client: LlmClient;
  input: EventInput;
  archetype: Archetype;
  today: string;
  abortSignal?: AbortSignal | undefined;
}

function buildMastermindPrompt(sharedContext: string, previousErrors?: string[]): string {
  const basePrompt = [
    sharedContext,
    "",
    "Decompose this event brief into a valid, dependency-aware TaskGraph (4 to 9 steps).",
    "Ensure at least one step for budget, schedule, and checklist, plus exactly one final audit step assigned to devils_advocate.",
  ].join("\n");

  if (!previousErrors || previousErrors.length === 0) {
    return basePrompt;
  }

  return [
    basePrompt,
    "",
    "CORRECTION REQUIRED: Your previous TaskGraph failed deterministic DAG validation with these errors:",
    ...previousErrors.map((err, idx) => `${String(idx + 1)}. ${err}`),
    "Fix ALL listed errors. Ensure dependsOn only references earlier steps, has zero cycles, zero dangling IDs, and includes budget, schedule, checklist, and exactly one devils_advocate audit step.",
  ].join("\n");
}

type MastermindAttemptOutcome =
  | { kind: "success"; result: MastermindResult }
  | { kind: "llm_fail"; result: MastermindResult }
  | { kind: "dag_invalid"; errors: string[]; attempts: number };

function validateMastermindResult(
  data: TaskGraph,
  attempts: number,
  modelUsed: string
): MastermindAttemptOutcome {
  const dag = validateTaskGraphDag(data);
  return dag.valid
    ? {
        kind: "success",
        result: { ok: true, taskGraph: data, layers: dag.layers, attempts, modelUsed },
      }
    : { kind: "dag_invalid", errors: dag.errors, attempts };
}

async function runMastermindAttempt(
  client: LlmClient,
  prompt: string,
  abortSignal?: AbortSignal
): Promise<MastermindAttemptOutcome> {
  const llmResult = await client.generateStructured({
    systemInstruction: MASTERMIND_SYSTEM_PROMPT,
    prompt,
    schema: TaskGraphSchema,
    temperature: 0.3,
    abortSignal,
  });
  if (!llmResult.ok) {
    return {
      kind: "llm_fail",
      result: {
        ok: false,
        reason: llmResult.reason,
        message: llmResult.message,
        attempts: llmResult.attempts,
      },
    };
  }
  return validateMastermindResult(llmResult.data, llmResult.attempts, llmResult.modelUsed);
}

/**
 * Runs Mastermind to decompose the event brief into a TaskGraph and validates
 * the DAG deterministically. Retries once with error feedback if cyclic/dangling.
 */
export async function runMastermind(params: RunMastermindParams): Promise<MastermindResult> {
  const sharedContext = buildSharedContextBlock(params.input, params.archetype, params.today);
  let totalAttempts = 0;
  let lastDagErrors: string[] | undefined;

  for (let pass = 1; pass <= 2; pass += 1) {
    const prompt = buildMastermindPrompt(sharedContext, lastDagErrors);
    const outcome = await runMastermindAttempt(params.client, prompt, params.abortSignal);
    if (outcome.kind !== "dag_invalid") {
      return {
        ...outcome.result,
        attempts: totalAttempts + outcome.result.attempts,
      };
    }
    totalAttempts += outcome.attempts;
    lastDagErrors = outcome.errors;
  }

  return {
    ok: false,
    reason: "invalid_task_graph_dag",
    message: `TaskGraph DAG validation failed after retry: ${(lastDagErrors ?? []).join("; ")}`,
    attempts: totalAttempts,
  };
}
