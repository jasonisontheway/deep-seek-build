import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WrittenFile } from "./types.js";

export async function applyFiles(repoRoot: string, files: WrittenFile[]): Promise<void> {
  for (const file of files) {
    const fullPath = path.join(repoRoot, file.path);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, file.content, "utf8");
  }
}
