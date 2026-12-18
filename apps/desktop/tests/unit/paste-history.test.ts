import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearPasteHistory, loadPasteHistory, recordPaste, removePaste } from "../../src/terminal/pasteHistory";

const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
  removeItem: (key: string) => memory.delete(key),
});

describe("paste history", () => {
  beforeEach(() => memory.clear());

  it("keeps unique pastes newest-first and caps the list at 50", () => {
    recordPaste("first");
    recordPaste("");
    recordPaste("second");
    recordPaste("first");
    for (let index = 0; index < 55; index += 1) recordPaste(`paste ${index}`);
    expect(loadPasteHistory()).toHaveLength(50);
    expect(loadPasteHistory().slice(0, 2)).toEqual(["paste 54", "paste 53"]);
    expect(loadPasteHistory()).not.toContain("first");
  });

  it("removes one entry and clears the saved history", () => {
    recordPaste("first");
    recordPaste("second");
    removePaste("first");
    expect(loadPasteHistory()).toEqual(["second"]);
    clearPasteHistory();
    expect(loadPasteHistory()).toEqual([]);
  });
});
