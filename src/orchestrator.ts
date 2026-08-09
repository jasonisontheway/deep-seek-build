import { writeCode as defaultWriteCode } from "./codeWriter.js";
import { applyFiles as defaultApplyFiles } from "./applyPatch.js";
import { runValidation as defaultRunValidation, type ValidationResult } from "./validate.js";
import { hasFailedTask, isPlanComplete, nextRunnableTask, savePlan as defaultSavePlan } from "./taskStore.js";
import type { CodeWriterResult, Plan, Task, WrittenFile } from "./types.js";

export interface OrchestratorOptions {
  repoRoot: string;
  validateCommand?: string;
  /** Injectable seams for testing; default to the real OpenAI-backed implementations. */
  writeCode?: (task: Task, repoRoot: string, options?: { validateCommand?: string }) => Promise<CodeWriterResult>;
  applyFiles?: (repoRoot: string, files: WrittenFile[]) => Promise<void>;
  runValidation?: (command: string | undefined, repoRoot: string) => Promise<ValidationResult>;
  persist?: (plan: Plan) => Promise<void>;
}

function resolveDeps(opts: OrchestratorOptions) {
  return {
    writeCode: opts.writeCode ?? defaultWriteCode,
    applyFiles: opts.applyFiles ?? defaultApplyFiles,
    runValidation: opts.runValidation ?? defaultRunValidation,
    persist: opts.persist ?? defaultSavePlan,
  };
}

async function runTask(
  task: Task,
  plan: Plan,
  opts: OrchestratorOptions,
  deps: ReturnType<typeof resolveDeps>
): Promise<void> {
  task.status = "in_progress";
  task.attempts += 1;
  await deps.persist(plan);

  console.log(`\n[orchestrator] dispatching task ${task.id} (attempt ${task.attempts}/${task.maxAttempts})`);
  console.log(`  ${task.description}`);

  try {
    const result = await deps.writeCode(task, opts.repoRoot, { validateCommand: opts.validateCommand });
    await deps.applyFiles(opts.repoRoot, result.files);

    const validation = await deps.runValidation(opts.validateCommand, opts.repoRoot);
    if (!validation.passed) {
      task.feedback.push(`Validation failed:\n${validation.output}`);
      task.status = task.attempts >= task.maxAttempts ? "failed" : "needs_revision";
      console.log(`  validation failed${task.status === "failed" ? " (max attempts reached)" : ", will retry"}`);
    } else {
      task.status = "done";
      task.lastSummary = result.summary;
      console.log(`  done: ${result.summary}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    task.feedback.push(`Error: ${message}`);
    const isConfigError = message.includes("OPENAI_API_KEY");
    task.status = isConfigError || task.attempts >= task.maxAttempts ? "failed" : "needs_revision";
    console.log(`  error: ${message}`);
  }

  await deps.persist(plan);
}

export interface SimulationResult {
  order: string[];
  unreachable: string[];
}

/**
 * Simulates dependency resolution assuming every task succeeds on its first attempt.
 * Does not call any external service or touch disk. Useful for validating a plan's
 * task graph (including catching cycles or typo'd dependency ids, which surface as
 * `unreachable`) before spending API calls.
 */
export function simulateOrder(plan: Plan): SimulationResult {
  const clone: Plan = structuredClone(plan);
  const order: string[] = [];

  for (let task = nextRunnableTask(clone); task; task = nextRunnableTask(clone)) {
    task.status = "done";
    order.push(task.id);
  }

  const unreachable = clone.tasks.filter((t) => t.status !== "done").map((t) => t.id);
  return { order, unreachable };
}

/** Runs every runnable task in the plan to completion (all done) or until nothing more can proceed. */
export async function runPlan(plan: Plan, opts: OrchestratorOptions): Promise<Plan> {
  const deps = resolveDeps(opts);

  while (!isPlanComplete(plan)) {
    const task = nextRunnableTask(plan);
    if (!task) {
      if (hasFailedTask(plan)) {
        console.log("\n[orchestrator] stopping: a task failed and remaining tasks depend on progress.");
      } else {
        console.log("\n[orchestrator] stopping: no runnable task (unmet dependencies or all blocked).");
      }
      break;
    }
    await runTask(task, plan, opts, deps);
  }

  const remaining = plan.tasks.filter((t) => t.status !== "done");
  if (remaining.length === 0) {
    console.log("\n[orchestrator] plan complete. Review the changes with `git diff` before committing.");
  } else {
    console.log(
      `\n[orchestrator] plan stopped with ${remaining.length} task(s) not done: ${remaining
        .map((t) => `${t.id} (${t.status})`)
        .join(", ")}`
    );
  }

  return plan;
}
