import { spawn } from "node:child_process";

export interface ValidationResult {
  passed: boolean;
  output: string;
}

/** Runs a shell command in repoRoot and captures combined output. No command = auto-pass. */
export function runValidation(command: string | undefined, repoRoot: string): Promise<ValidationResult> {
  if (!command) return Promise.resolve({ passed: true, output: "(no validation command configured)" });

  return new Promise((resolve) => {
    const child = spawn(command, { cwd: repoRoot, shell: true });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ passed: code === 0, output }));
  });
}
