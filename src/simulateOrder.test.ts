import { test } from "node:test";
import assert from "node:assert/strict";
import { simulateOrder } from "./orchestrator.js";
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

test("simulateOrder orders independent tasks and leaves nothing unreachable", () => {
  const plan = makePlan([makeTask({ id: "a" }), makeTask({ id: "b" })]);
  const { order, unreachable } = simulateOrder(plan);
  assert.deepEqual(new Set(order), new Set(["a", "b"]));
  assert.deepEqual(unreachable, []);
});

test("simulateOrder respects dependency ordering", () => {
  const plan = makePlan([
    makeTask({ id: "b", dependencies: ["a"] }),
    makeTask({ id: "a" }),
  ]);
  const { order, unreachable } = simulateOrder(plan);
  assert.deepEqual(order, ["a", "b"]);
  assert.deepEqual(unreachable, []);
});

test("simulateOrder reports tasks with an unknown dependency id as unreachable", () => {
  const plan = makePlan([makeTask({ id: "a", dependencies: ["does-not-exist"] })]);
  const { order, unreachable } = simulateOrder(plan);
  assert.deepEqual(order, []);
  assert.deepEqual(unreachable, ["a"]);
});

test("simulateOrder reports a dependency cycle as unreachable", () => {
  const plan = makePlan([
    makeTask({ id: "a", dependencies: ["b"] }),
    makeTask({ id: "b", dependencies: ["a"] }),
  ]);
  const { order, unreachable } = simulateOrder(plan);
  assert.deepEqual(order, []);
  assert.deepEqual(new Set(unreachable), new Set(["a", "b"]));
});

test("simulateOrder does not mutate the input plan", () => {
  const plan = makePlan([makeTask({ id: "a" })]);
  simulateOrder(plan);
  assert.equal(plan.tasks[0].status, "pending");
});
