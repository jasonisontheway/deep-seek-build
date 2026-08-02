import { readFile } from "node:fs/promises";
import path from "node:path";
import { createPlan } from "./taskStore.js";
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
  console.error("Usage: npm run orchestrate -- <tasks.json> [--validate \"<command>\"]");
  process.exit(1);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0) usage();

  const tasksFile = args[0];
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

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
