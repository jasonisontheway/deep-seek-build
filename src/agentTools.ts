import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type OpenAI from "openai";
import { runValidation } from "./validate.js";
import type { Task } from "./types.js";

export interface ToolContext {
  task: Task;
  repoRoot: string;
  validateCommand?: string;
}

export interface ToolResult {
  content: string;
  finished?: { summary: string };
}

export const toolSpecs: OpenAI.Chat.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read the current contents of a file in the repository, given a path relative to the repo root.",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Create or overwrite a file with the given full contents. Only files in the task's allowed file list may be written.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_tests",
      description:
        "Run the project's configured validation command and return its output. Use this to check your work before finishing.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "finish",
      description: "Call this once the task is complete, with a short summary of what you did.",
      parameters: {
        type: "object",
        properties: { summary: { type: "string" } },
        required: ["summary"],
        additionalProperties: false,
      },
    },
  },
];

function resolveWithin(repoRoot: string, relPath: string): string {
  const root = path.resolve(repoRoot);
  const full = path.resolve(root, relPath);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error("path escapes the repository root");
  }
  return full;
}

export function createTools(ctx: ToolContext) {
  const touched = new Set<string>();

  async function execute(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    switch (name) {
      case "read_file": {
        const relPath = String(args.path ?? "");
        let full: string;
        try {
          full = resolveWithin(ctx.repoRoot, relPath);
        } catch {
          return { content: "Error: path escapes the repository root" };
        }
        try {
          return { content: await readFile(full, "utf8") };
        } catch {
          return { content: "(file does not exist)" };
        }
      }
      case "write_file": {
        const relPath = String(args.path ?? "");
        const content = String(args.content ?? "");
        if (!ctx.task.files.includes(relPath)) {
          return {
            content: `Error: ${relPath} is outside this task's allowed files: ${ctx.task.files.join(", ")}`,
          };
        }
        let full: string;
        try {
          full = resolveWithin(ctx.repoRoot, relPath);
        } catch {
          return { content: "Error: path escapes the repository root" };
        }
        await mkdir(path.dirname(full), { recursive: true });
        await writeFile(full, content, "utf8");
        touched.add(relPath);
        return { content: `Wrote ${relPath} (${content.length} bytes)` };
      }
      case "run_tests": {
        const result = await runValidation(ctx.validateCommand, ctx.repoRoot);
        return { content: `${result.passed ? "PASSED" : "FAILED"}\n${result.output.slice(0, 4000)}` };
      }
      case "finish": {
        return { content: "ok", finished: { summary: String(args.summary ?? "") } };
      }
      default:
        return { content: `Error: unknown tool ${name}` };
    }
  }

  return { execute, touched };
}
