import { validateTaskGraphDag } from "../core/dag";
import {
  type Archetype,
  type EventInput,
  type TaskGraph,
  TaskGraphSchema,
  type TaskStep,
} from "../core/schemas";
import type { LlmClient, LlmFailureReason } from "../llm/types";
import { buildSharedContextBlock, MASTERMIND_SYSTEM_PROMPT } from "./prompts";

export type MastermindFailureReason = LlmFailureReason | "invalid_task_graph_dag";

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
}

function buildMastermindPrompt(
  sharedContext: string,
  previousErrors?: string[]
): string {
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
    ...previousErrors.map((err, idx) => `${idx + 1}. ${err}`),
    "Fix ALL listed errors. Ensure dependsOn only references earlier steps, has zero cycles, zero dangling IDs, and includes budget, schedule, checklist, and exactly one devils_advocate audit step.",
  ].join("\n");
}

/**
 * Runs Mastermind to decompose the event brief into a TaskGraph and validates
 * the DAG deterministically. Retries once with error feedback if cyclic/dangling.
 */
export async function runMastermind(
  params: RunMastermindParams
): Promise<MastermindResult> {
  const sharedContext = buildSharedContextBlock(
    params.input,
    params.archetype,
    params.today
  );

  let totalAttempts = 0;
  let lastDagErrors: string[] | undefined;

  for (let pass = 1; pass <= 2; pass += 1) {
    const prompt = buildMastermindPrompt(sharedContext, lastDagErrors);
    const llmResult = await params.client.generateStructured({
      systemInstruction: MASTERMIND_SYSTEM_PROMPT,
      prompt,
      schema: TaskGraphSchema,
      temperature: 0.3,
    });

    totalAttempts += llmResult.attempts;

    if (!llmResult.ok) {
      return {
        ok: false,
        reason: llmResult.reason,
        message: llmResult.message,
        attempts: totalAttempts,
      };
    }

    const dagValidation = validateTaskGraphDag(llmResult.data);
    if (dagValidation.valid) {
      return {
        ok: true,
        taskGraph: llmResult.data,
        layers: dagValidation.layers,
        attempts: totalAttempts,
        modelUsed: llmResult.modelUsed,
      };
    }

    lastDagErrors = dagValidation.errors;
    if (pass === 2) {
      return {
        ok: false,
        reason: "invalid_task_graph_dag",
        message: `TaskGraph DAG validation failed after retry: ${dagValidation.errors.join("; ")}`,
        attempts: totalAttempts,
      };
    }
  }

  return {
    ok: false,
    reason: "invalid_task_graph_dag",
    message: "Mastermind failed to produce a valid TaskGraph DAG.",
    attempts: totalAttempts,
  };
}
