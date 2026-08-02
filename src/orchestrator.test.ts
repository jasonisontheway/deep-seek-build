import { test } from "node:test";
import assert from "node:assert/strict";
import { runPlan } from "./orchestrator.js";
import type { CodeWriterResult, Plan, Task } from "./types.js";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    description: "test task",
    files: ["out.txt"],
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

const noopPersist = async () => {};
const noopApply = async () => {};
const passingValidation = async () => ({ passed: true, output: "" });

test("runPlan marks a task done when write and validation succeed", async () => {
  const plan = makePlan([makeTask()]);
  const result: CodeWriterResult = { summary: "wrote it", files: [] };

  await runPlan(plan, {
    repoRoot: "/tmp/fake",
    writeCode: async () => result,
    applyFiles: noopApply,
    runValidation: passingValidation,
    persist: noopPersist,
  });

  assert.equal(plan.tasks[0].status, "done");
  assert.equal(plan.tasks[0].lastSummary, "wrote it");
  assert.equal(plan.tasks[0].attempts, 1);
});

test("runPlan retries on validation failure and succeeds within maxAttempts", async () => {
  const plan = makePlan([makeTask({ maxAttempts: 3 })]);
  let call = 0;

  await runPlan(plan, {
    repoRoot: "/tmp/fake",
    writeCode: async () => ({ summary: "attempt", files: [] }),
    applyFiles: noopApply,
    runValidation: async () => {
      call += 1;
      return { passed: call >= 2, output: call >= 2 ? "" : "lint error" };
    },
    persist: noopPersist,
  });

  assert.equal(plan.tasks[0].status, "done");
  assert.equal(plan.tasks[0].attempts, 2);
  assert.equal(plan.tasks[0].feedback.length, 1);
});

test("runPlan marks a task failed after exhausting maxAttempts", async () => {
  const plan = makePlan([makeTask({ maxAttempts: 2 })]);

  await runPlan(plan, {
    repoRoot: "/tmp/fake",
    writeCode: async () => ({ summary: "attempt", files: [] }),
    applyFiles: noopApply,
    runValidation: async () => ({ passed: false, output: "still broken" }),
    persist: noopPersist,
  });

  assert.equal(plan.tasks[0].status, "failed");
  assert.equal(plan.tasks[0].attempts, 2);
});

test("runPlan does not run a task whose dependency failed", async () => {
  const plan = makePlan([
    makeTask({ id: "a", maxAttempts: 1 }),
    makeTask({ id: "b", dependencies: ["a"] }),
  ]);

  await runPlan(plan, {
    repoRoot: "/tmp/fake",
    writeCode: async () => ({ summary: "attempt", files: [] }),
    applyFiles: noopApply,
    runValidation: async () => ({ passed: false, output: "broken" }),
    persist: noopPersist,
  });

  assert.equal(plan.tasks[0].status, "failed");
  assert.equal(plan.tasks[1].status, "pending");
});

test("runPlan stops immediately on a code-writer error without retrying config errors", async () => {
  const plan = makePlan([makeTask({ maxAttempts: 3 })]);
  let calls = 0;

  await runPlan(plan, {
    repoRoot: "/tmp/fake",
    writeCode: async () => {
      calls += 1;
      throw new Error("OPENAI_API_KEY is not set.");
    },
    applyFiles: noopApply,
    runValidation: passingValidation,
    persist: noopPersist,
  });

  assert.equal(plan.tasks[0].status, "failed");
  assert.equal(calls, 1);
});
