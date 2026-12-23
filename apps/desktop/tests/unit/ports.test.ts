import { describe, expect, it } from "vitest";
import { splitPorts } from "../../src/ports/client";

describe("splitPorts", () => {
  const listeners = [3000, 4000, 5173].map((port) => ({ port, pid: port, command: "node", local_only: false }));

  it("puts the task's ports first in the task's order and keeps the rest", () => {
    const { mine, other } = splitPorts(listeners, [5173, 3000]);
    expect(mine.map((l) => l.port)).toEqual([5173, 3000]);
    expect(other.map((l) => l.port)).toEqual([4000]);
  });

  it("lists every port as other when the focused pane has no task", () => {
    expect(splitPorts(listeners, []).other).toHaveLength(3);
  });
});
