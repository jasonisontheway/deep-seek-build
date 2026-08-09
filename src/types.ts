export type TaskStatus =
  | "pending"
  | "in_progress"
  | "needs_revision"
  | "done"
  | "failed";

export interface Task {
  id: string;
  description: string;
  /** Repo-relative files this task is allowed to create or modify. */
  files: string[];
  acceptanceCriteria: string[];
  /** Task ids that must be "done" before this one can run. */
  dependencies: string[];
  status: TaskStatus;
  attempts: number;
  maxAttempts: number;
  feedback: string[];
  lastSummary?: string;
}

export interface Plan {
  id: string;
  requirement: string;
  createdAt: string;
  updatedAt: string;
  tasks: Task[];
}

export interface WrittenFile {
  path: string;
  content: string;
}

export interface CodeWriterResult {
  summary: string;
  files: WrittenFile[];
}

export interface CodeWriterOptions {
  validateCommand?: string;
}
