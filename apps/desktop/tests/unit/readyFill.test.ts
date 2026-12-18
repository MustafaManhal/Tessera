import { describe, expect, it, vi } from "vitest";
import { createReadyFillQueue } from "../../src/projects/readyFill";

describe("ready worktree fill queue", () => {
  it("serializes fills, coalesces pending duplicates, and continues after errors", async () => {
    let releaseFirst: (() => void) | undefined;
    let running = 0;
    let peak = 0;
    const fills: string[] = [];
    const errors: string[] = [];
    const queue = createReadyFillQueue(
      async ({ projectId }) => {
        running += 1;
        peak = Math.max(peak, running);
        fills.push(projectId);
        if (projectId === "first") {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        running -= 1;
        if (projectId === "second") throw new Error("fill failed");
      },
      (cause, job) => errors.push(`${job.projectId}:${String(cause)}`),
    );

    queue.enqueue({ projectId: "first", baseBranch: "main" });
    queue.enqueue({ projectId: "second", baseBranch: "main" });
    queue.enqueue({ projectId: "second", baseBranch: "main" });
    await vi.waitFor(() => expect(fills).toEqual(["first"]));
    releaseFirst?.();
    await queue.idle();

    expect(fills).toEqual(["first", "second"]);
    expect(peak).toBe(1);
    expect(errors).toEqual(["second:Error: fill failed"]);
  });
});
