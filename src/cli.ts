import { readFile } from "node:fs/promises";
import path from "node:path";
import { createPlan, listPlanIds, loadPlan } from "./taskStore.js";
import { runPlan } from "./orchestrator.js";
import type { Task } from "./types.js";

interface TaskInput {
  id: string;
  description: string;
  files: string[];
  acceptanceCriteria: string[];
  dependencies?: string[];
  maxAttempts?: number;
}

interface PlanInput {
  requirement: string;
  tasks: TaskInput[];
}

function usage(): never {
  console.error(
    [
      "Usage:",
      "  npm run orchestrate -- run <tasks.json> [--validate \"<command>\"]",
      "  npm run orchestrate -- status [planId]   (defaults to the most recent plan)",
    ].join("\n")
  );
  process.exit(1);
}

async function runCommand(args: string[]): Promise<void> {
  const tasksFile = args[0];
  if (!tasksFile) usage();

  const validateIndex = args.indexOf("--validate");
  const validateCommand = validateIndex >= 0 ? args[validateIndex + 1] : undefined;

  const raw = await readFile(path.resolve(tasksFile), "utf8");
  const input = JSON.parse(raw) as PlanInput;

  const tasks: Task[] = input.tasks.map((t) => ({
    id: t.id,
    description: t.description,
    files: t.files,
    acceptanceCriteria: t.acceptanceCriteria,
    dependencies: t.dependencies ?? [],
    status: "pending",
    attempts: 0,
    maxAttempts: t.maxAttempts ?? 3,
    feedback: [],
  }));

  const plan = await createPlan(input.requirement, tasks);
  console.log(`[orchestrator] created ${plan.id} with ${tasks.length} task(s)`);

  await runPlan(plan, { repoRoot: process.cwd(), validateCommand });
}

async function statusCommand(args: string[]): Promise<void> {
  let planId = args[0];
  if (!planId) {
    const ids = await listPlanIds();
    if (ids.length === 0) {
      console.log("No plans found in .agent/plans.");
      return;
    }
    planId = ids[ids.length - 1];
  }

  const plan = await loadPlan(planId);
  console.log(`Plan ${plan.id}: ${plan.requirement}`);
  console.log(`Updated: ${plan.updatedAt}\n`);

  for (const task of plan.tasks) {
    console.log(`- [${task.status}] ${task.id} (attempt ${task.attempts}/${task.maxAttempts})`);
    console.log(`    ${task.description}`);
    if (task.lastSummary) console.log(`    summary: ${task.lastSummary}`);
    const lastFeedback = task.feedback[task.feedback.length - 1];
    if (lastFeedback && task.status !== "done") {
      console.log(`    last feedback: ${lastFeedback.split("\n")[0]}`);
    }
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  switch (command) {
    case "run":
      return runCommand(rest);
    case "status":
      return statusCommand(rest);
    default:
      usage();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
