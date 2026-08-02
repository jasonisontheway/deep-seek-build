import { readFile } from "node:fs/promises";
import path from "node:path";
import OpenAI from "openai";
import type { CodeWriterResult, Task } from "./types.js";

const MODEL = process.env.OPENAI_CODE_MODEL ?? "gpt-5.1-codex";

function client(): OpenAI {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "OPENAI_API_KEY is not set. Export it (and make sure billing is enabled on the account) before dispatching tasks to the code writer."
    );
  }
  return new OpenAI({ apiKey });
}

async function readExistingFiles(repoRoot: string, files: string[]): Promise<Record<string, string>> {
  const contents: Record<string, string> = {};
  for (const file of files) {
    try {
      contents[file] = await readFile(path.join(repoRoot, file), "utf8");
    } catch {
      contents[file] = "";
    }
  }
  return contents;
}

const resultSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    files: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
      },
    },
  },
  required: ["summary", "files"],
};

export async function writeCode(task: Task, repoRoot: string): Promise<CodeWriterResult> {
  const existing = await readExistingFiles(repoRoot, task.files);
  const existingBlock = Object.entries(existing)
    .map(([file, content]) => `--- ${file} ---\n${content || "(does not exist yet)"}`)
    .join("\n\n");

  const feedbackBlock = task.feedback.length
    ? `\nPrevious attempt feedback (address all of this):\n${task.feedback.join("\n")}\n`
    : "";

  const prompt = `You are a code-writing worker inside an automated orchestrator. Implement the following task.

Task: ${task.description}

Acceptance criteria:
${task.acceptanceCriteria.map((c) => `- ${c}`).join("\n")}

You may only create or modify these files: ${task.files.join(", ")}
${feedbackBlock}
Current contents of those files:
${existingBlock}

Return the COMPLETE new contents of every file you create or modify (not a diff). Do not touch any file outside the allowed list.`;

  const openai = client();
  const response = await openai.chat.completions.create({
    model: MODEL,
    messages: [{ role: "user", content: prompt }],
    response_format: {
      type: "json_schema",
      json_schema: { name: "code_writer_result", schema: resultSchema, strict: true },
    },
  });

  const raw = response.choices[0]?.message?.content;
  if (!raw) throw new Error("Code writer returned an empty response.");
  const result = JSON.parse(raw) as CodeWriterResult;

  const disallowed = result.files.filter((f) => !task.files.includes(f.path));
  if (disallowed.length > 0) {
    throw new Error(
      `Code writer touched files outside its allowed scope: ${disallowed.map((f) => f.path).join(", ")}`
    );
  }

  return result;
}
