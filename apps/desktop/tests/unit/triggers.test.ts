import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  compileTrigger,
  loadTriggers,
  saveTriggers,
  shouldNotifyTrigger,
  type TriggerRule,
} from "../../src/terminal/triggers";

const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
});

describe("terminal triggers", () => {
  beforeEach(() => memory.clear());

  it("compiles ordinary patterns and rejects invalid or backtracking-prone expressions", () => {
    expect(compileTrigger("\\bERROR\\b").test("ERROR")).toBe(true);
    expect(() => compileTrigger("(")).toThrow();
    expect(() => compileTrigger("(a|aa)+$")).toThrow();
    expect(() => compileTrigger("(a+)+$")).toThrow();
  });

  it("refuses invalid rules when saving and ignores corrupt saved rules", () => {
    const rule: TriggerRule = { id: "one", pattern: "timeout", action: "highlight", enabled: true };
    saveTriggers([rule]);
    expect(loadTriggers()).toEqual([rule]);
    expect(() => saveTriggers([{ ...rule, pattern: "(" }])).toThrow();
    memory.set("tessera.triggers", '[{"id":"bad","pattern":"(","action":"highlight","enabled":true}]');
    expect(loadTriggers()).toEqual([]);
  });

  it("limits notification delivery to once per rule and pane every ten seconds", () => {
    const last = new Map<string, number>();
    expect(shouldNotifyTrigger(last, "pane:rule", 1000)).toBe(true);
    expect(shouldNotifyTrigger(last, "pane:rule", 10_999)).toBe(false);
    expect(shouldNotifyTrigger(last, "pane:rule", 11_000)).toBe(true);
    expect(shouldNotifyTrigger(last, "other:rule", 11_000)).toBe(true);
  });
});
