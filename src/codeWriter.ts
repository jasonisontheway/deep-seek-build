import { readFile } from "node:fs/promises";
import path from "node:path";
import OpenAI from "openai";
import { createTools, toolSpecs } from "./agentTools.js";
import type { CodeWriterOptions, CodeWriterResult, Task } from "./types.js";

const MODEL = process.env.OPENAI_CODE_MODEL ?? "gpt-5.1-codex";
const MAX_ITERATIONS = 12;

export type ChatCreate = (
  params: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming
) => Promise<OpenAI.Chat.ChatCompletion>;

function defaultChatCreate(): ChatCreate {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "OPENAI_API_KEY is not set. Export it (and make sure billing is enabled on the account) before dispatching tasks to the code writer."
    );
  }
  const openai = new OpenAI({ apiKey });
  return (params) => openai.chat.completions.create(params);
}

const SYSTEM_PROMPT =
  "You are a code-writing agent inside an automated orchestrator. Use the read_file, " +
  "write_file, and run_tests tools to complete the task, then call finish with a short " +
  "summary. You may only write files in the task's allowed file list — write_file will " +
  "reject anything else. If a validation command is configured, call run_tests before " +
  "finishing to confirm your change works.";

/**
 * Runs an agentic tool-call loop (read_file / write_file / run_tests / finish) against
 * the OpenAI API until the model calls `finish` or MAX_ITERATIONS is exceeded. Files are
 * written to disk directly by the write_file tool as the loop runs; the returned `files`
 * reflect final on-disk contents for logging.
 */
export async function writeCode(
  task: Task,
  repoRoot: string,
  options: CodeWriterOptions & { chatCreate?: ChatCreate } = {}
): Promise<CodeWriterResult> {
  const chatCreate = options.chatCreate ?? defaultChatCreate();
  const tools = createTools({ task, repoRoot, validateCommand: options.validateCommand });

  const feedbackBlock = task.feedback.length
    ? `\nPrevious attempt feedback (address all of this):\n${task.feedback.join("\n")}\n`
    : "";

  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `Task: ${task.description}

Acceptance criteria:
${task.acceptanceCriteria.map((c) => `- ${c}`).join("\n")}

Allowed files (only these may be created or modified): ${task.files.join(", ")}
${feedbackBlock}`,
    },
  ];

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    const response = await chatCreate({
      model: MODEL,
      messages,
      tools: toolSpecs,
      tool_choice: "auto",
    });

    const message = response.choices[0]?.message;
    if (!message) throw new Error("Code writer returned no message.");
    messages.push(message);

    const toolCalls = message.tool_calls ?? [];
    if (toolCalls.length === 0) {
      throw new Error("Code writer stopped without calling a tool or finishing.");
    }

    let finishedSummary: string | undefined;
    for (const call of toolCalls) {
      const args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
      const result = await tools.execute(call.function.name, args);
      messages.push({ role: "tool", tool_call_id: call.id, content: result.content });
      if (result.finished) finishedSummary = result.finished.summary;
    }

    if (finishedSummary !== undefined) {
      const files = await Promise.all(
        Array.from(tools.touched).map(async (relPath) => ({
          path: relPath,
          content: await readFile(path.join(repoRoot, relPath), "utf8"),
        }))
      );
      return { summary: finishedSummary, files };
    }
  }

  throw new Error(`Code writer exceeded ${MAX_ITERATIONS} tool-call iterations without finishing.`);
}
