import { beforeEach, describe, expect, it, vi } from "vitest";
import { filterHistory, mergeHistory, recordCommand } from "../../src/terminal/commandHistory";

// The unit tests run in Node: a small in-memory localStorage.
const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
  clear: () => memory.clear(),
});

describe("command history", () => {
  beforeEach(() => memory.clear());

  it("records commands newest first, one entry per text, skipping blanks", () => {
    recordCommand("ls", "/a", 1);
    recordCommand("  ", "/a", 2);
    recordCommand("git status", "/b", 3);
    recordCommand("ls", "/c", 4);
    const saved = JSON.parse(localStorage.getItem("tessera.commandHistory") ?? "[]");
    expect(saved.map((entry: { command: string }) => entry.command)).toEqual(["ls", "git status"]);
    expect(saved[0].cwd).toBe("/c");
  });

  it("merges own and shell history by time, undated shell entries last, without repeats", () => {
    const merged = mergeHistory(
      [{ command: "pnpm dev", at: 50, cwd: "/w", source: "tessera" }],
      [
        { command: "make", at: 100, cwd: null, source: "zsh" },
        { command: "pnpm dev", at: 10, cwd: null, source: "zsh" },
        { command: "echo old", at: null, cwd: null, source: "bash" },
      ],
    );
    expect(merged.map((entry) => entry.command)).toEqual(["make", "pnpm dev", "echo old"]);
    expect(merged[1]?.cwd).toBe("/w");
  });

  it("filters by every word in any order", () => {
    const entries = ["git commit -m fix", "git push", "cargo test"].map((command) => ({
      command,
      at: null,
      cwd: null,
      source: "zsh",
    }));
    expect(filterHistory(entries, "commit git").map((e) => e.command)).toEqual(["git commit -m fix"]);
    expect(filterHistory(entries, "")).toHaveLength(3);
  });
});
