import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type OpenAI from "openai";
import { writeCode, type ChatCreate } from "./codeWriter.js";
import type { Task } from "./types.js";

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

type ToolCall = { name: string; args: Record<string, unknown> };

/** Builds a scripted ChatCreate: each entry is the tool call(s) the "model" makes on that turn. */
function scriptedChatCreate(turns: ToolCall[][]): ChatCreate {
  let turn = 0;
  return async () => {
    const calls = turns[turn] ?? [];
    turn += 1;
    const message: OpenAI.Chat.ChatCompletionMessage = {
      role: "assistant",
      content: null,
      refusal: null,
      tool_calls: calls.map((call, i) => ({
        id: `call_${turn}_${i}`,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      })),
    };
    return {
      id: `resp_${turn}`,
      created: Date.now(),
      model: "fake-model",
      object: "chat.completion",
      choices: [{ index: 0, message, finish_reason: calls.length ? "tool_calls" : "stop", logprobs: null }],
    } as unknown as OpenAI.Chat.ChatCompletion;
  };
}

async function withTempRepo<T>(fn: (repoRoot: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "code-writer-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("writeCode writes an allowed file then finishes", async () => {
  await withTempRepo(async (repoRoot) => {
    const chatCreate = scriptedChatCreate([
      [{ name: "write_file", args: { path: "out.txt", content: "hello" } }],
      [{ name: "finish", args: { summary: "wrote hello" } }],
    ]);

    const result = await writeCode(makeTask(), repoRoot, { chatCreate });

    assert.equal(result.summary, "wrote hello");
    assert.deepEqual(result.files, [{ path: "out.txt", content: "hello" }]);
    assert.equal(await readFile(path.join(repoRoot, "out.txt"), "utf8"), "hello");
  });
});

test("writeCode rejects a write outside the allowed files and lets the model recover", async () => {
  await withTempRepo(async (repoRoot) => {
    const chatCreate = scriptedChatCreate([
      [{ name: "write_file", args: { path: "secret.txt", content: "nope" } }],
      [{ name: "write_file", args: { path: "out.txt", content: "ok now" } }],
      [{ name: "finish", args: { summary: "done" } }],
    ]);

    const result = await writeCode(makeTask(), repoRoot, { chatCreate });

    assert.equal(result.files.length, 1);
    assert.equal(result.files[0].path, "out.txt");
    await assert.rejects(readFile(path.join(repoRoot, "secret.txt"), "utf8"));
  });
});

test("writeCode throws if the model stops without calling any tool", async () => {
  await withTempRepo(async (repoRoot) => {
    const chatCreate = scriptedChatCreate([[]]);
    await assert.rejects(
      writeCode(makeTask(), repoRoot, { chatCreate }),
      /stopped without calling a tool/
    );
  });
});

test("writeCode throws after exceeding the max tool-call iterations", async () => {
  await withTempRepo(async (repoRoot) => {
    const chatCreate: ChatCreate = async () => {
      const message: OpenAI.Chat.ChatCompletionMessage = {
        role: "assistant",
        content: null,
        refusal: null,
        tool_calls: [
          { id: "call", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "out.txt" }) } },
        ],
      };
      return {
        id: "resp",
        created: Date.now(),
        model: "fake-model",
        object: "chat.completion",
        choices: [{ index: 0, message, finish_reason: "tool_calls", logprobs: null }],
      } as unknown as OpenAI.Chat.ChatCompletion;
    };

    await assert.rejects(writeCode(makeTask(), repoRoot, { chatCreate }), /exceeded 12 tool-call iterations/);
  });
});

test("writeCode wires run_tests to the configured validate command", async () => {
  await withTempRepo(async (repoRoot) => {
    let sawToolResult = "";
    const baseCreate = scriptedChatCreate([
      [{ name: "run_tests", args: {} }],
      [{ name: "finish", args: { summary: "checked" } }],
    ]);
    const chatCreate: ChatCreate = async (params) => {
      const last = params.messages[params.messages.length - 1];
      if (last && "role" in last && last.role === "tool") sawToolResult = String(last.content);
      return baseCreate(params);
    };

    const result = await writeCode(makeTask({ files: [] }), repoRoot, {
      chatCreate,
      validateCommand: "node -e \"process.exit(0)\"",
    });

    assert.equal(result.summary, "checked");
    assert.match(sawToolResult, /^PASSED/);
  });
});
