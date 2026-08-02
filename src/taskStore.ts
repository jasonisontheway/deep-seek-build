import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Plan, Task } from "./types.js";

const PLANS_DIR = path.resolve(process.cwd(), ".agent", "plans");

function planPath(planId: string): string {
  return path.join(PLANS_DIR, `${planId}.json`);
}

export async function createPlan(requirement: string, tasks: Task[]): Promise<Plan> {
  const now = new Date().toISOString();
  const plan: Plan = {
    id: `plan-${Date.now()}`,
    requirement,
    createdAt: now,
    updatedAt: now,
    tasks,
  };
  await savePlan(plan);
  return plan;
}

export async function savePlan(plan: Plan): Promise<void> {
  await mkdir(PLANS_DIR, { recursive: true });
  plan.updatedAt = new Date().toISOString();
  await writeFile(planPath(plan.id), JSON.stringify(plan, null, 2), "utf8");
}

export async function loadPlan(planId: string): Promise<Plan> {
  const raw = await readFile(planPath(planId), "utf8");
  return JSON.parse(raw) as Plan;
}

/** Returns the next task whose dependencies are all done, or undefined if none are runnable. */
export function nextRunnableTask(plan: Plan): Task | undefined {
  return plan.tasks.find((task) => {
    if (task.status !== "pending" && task.status !== "needs_revision") return false;
    return task.dependencies.every((depId) => {
      const dep = plan.tasks.find((t) => t.id === depId);
      return dep?.status === "done";
    });
  });
}

export function isPlanComplete(plan: Plan): boolean {
  return plan.tasks.every((t) => t.status === "done");
}

export function hasFailedTask(plan: Plan): boolean {
  return plan.tasks.some((t) => t.status === "failed");
}
