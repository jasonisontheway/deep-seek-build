import { test } from "node:test";
import assert from "node:assert/strict";
import { hasFailedTask, isPlanComplete, nextRunnableTask } from "./taskStore.js";
import type { Plan, Task } from "./types.js";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    description: "test task",
    files: [],
    acceptanceCriteria: [],
    dependencies: [],
    status: "pending",
    attempts: 0,
    maxAttempts: 3,
    feedback: [],
    ...overrides,
  };
}

function makePlan(tasks: Task[]): Plan {
  return {
    id: "plan-test",
    requirement: "test",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    tasks,
  };
}

test("nextRunnableTask returns a pending task with no dependencies", () => {
  const plan = makePlan([makeTask({ id: "a" })]);
  assert.equal(nextRunnableTask(plan)?.id, "a");
});

test("nextRunnableTask skips a task whose dependency is not done", () => {
  const plan = makePlan([
    makeTask({ id: "a", status: "pending" }),
    makeTask({ id: "b", dependencies: ["a"] }),
  ]);
  assert.equal(nextRunnableTask(plan)?.id, "a");
});

test("nextRunnableTask returns a task once its dependency is done", () => {
  const plan = makePlan([
    makeTask({ id: "a", status: "done" }),
    makeTask({ id: "b", dependencies: ["a"] }),
  ]);
  assert.equal(nextRunnableTask(plan)?.id, "b");
});

test("nextRunnableTask returns undefined when nothing is runnable", () => {
  const plan = makePlan([
    makeTask({ id: "a", status: "failed" }),
    makeTask({ id: "b", dependencies: ["a"] }),
  ]);
  assert.equal(nextRunnableTask(plan), undefined);
});

test("nextRunnableTask picks up needs_revision tasks for retry", () => {
  const plan = makePlan([makeTask({ id: "a", status: "needs_revision" })]);
  assert.equal(nextRunnableTask(plan)?.id, "a");
});

test("isPlanComplete is true only when every task is done", () => {
  assert.equal(isPlanComplete(makePlan([makeTask({ status: "done" })])), true);
  assert.equal(isPlanComplete(makePlan([makeTask({ status: "pending" })])), false);
  assert.equal(isPlanComplete(makePlan([])), true);
});

test("hasFailedTask detects any failed task", () => {
  assert.equal(hasFailedTask(makePlan([makeTask({ status: "failed" })])), true);
  assert.equal(hasFailedTask(makePlan([makeTask({ status: "done" })])), false);
});
