// Instant task start (M14.13): one background fill of a project's ready worktree at a time, each project and base
// branch queued at most once.
import { commands, unwrap } from "@tessera/ipc";
import { isNativeRuntime } from "../native/runtime";

export interface ReadyFillJob {
  projectId: string;
  baseBranch: string;
}

export function createReadyFillQueue(
  fill: (job: ReadyFillJob) => Promise<unknown>,
  onError: (cause: unknown, job: ReadyFillJob) => void,
) {
  let pending = Promise.resolve();
  const scheduled = new Set<string>();

  return {
    enqueue(job: ReadyFillJob): void {
      const key = `${job.projectId}\0${job.baseBranch}`;
      if (scheduled.has(key)) return;
      scheduled.add(key);
      pending = pending.then(async () => {
        try {
          await fill(job);
        } catch (cause) {
          onError(cause, job);
        } finally {
          scheduled.delete(key);
        }
      });
    },
    idle(): Promise<void> {
      return pending;
    },
  };
}

// A failed fill only costs the next task its instant start, which then makes its worktree the normal way. It runs
// in the background for every project at app start, so it never interrupts the user with a toast.
const readyFills = createReadyFillQueue(
  ({ projectId, baseBranch }) => unwrap(commands.taskReadyFill(projectId, baseBranch)),
  (cause, job) => console.warn("ready worktree fill failed", job.projectId, cause),
);

export function requestReadyFill(projectId: string, baseBranch: string): void {
  if (!isNativeRuntime() || !projectId || !baseBranch) return;
  readyFills.enqueue({ projectId, baseBranch });
}
