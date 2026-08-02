import { writeCode } from "./codeWriter.js";
import { applyFiles } from "./applyPatch.js";
import { runValidation } from "./validate.js";
import { hasFailedTask, isPlanComplete, nextRunnableTask, savePlan } from "./taskStore.js";
import type { Plan, Task } from "./types.js";

export interface OrchestratorOptions {
  repoRoot: string;
  validateCommand?: string;
}

async function runTask(task: Task, plan: Plan, opts: OrchestratorOptions): Promise<void> {
  task.status = "in_progress";
  task.attempts += 1;
  await savePlan(plan);

  console.log(`\n[orchestrator] dispatching task ${task.id} (attempt ${task.attempts}/${task.maxAttempts})`);
  console.log(`  ${task.description}`);

  try {
    const result = await writeCode(task, opts.repoRoot);
    await applyFiles(opts.repoRoot, result.files);

    const validation = await runValidation(opts.validateCommand, opts.repoRoot);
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

  await savePlan(plan);
}

/** Runs every runnable task in the plan to completion (all done) or until nothing more can proceed. */
export async function runPlan(plan: Plan, opts: OrchestratorOptions): Promise<Plan> {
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
    await runTask(task, plan, opts);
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
