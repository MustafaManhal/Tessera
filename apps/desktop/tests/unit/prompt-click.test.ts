import { describe, expect, it } from "vitest";
import { arrowKeys, promptMove } from "../../src/terminal/blocks/promptClick";

const lines: Record<number, { text: string; wrapped: boolean }> = {
  10: { text: "you $ git commit -m hello", wrapped: false },
  11: { text: "older output", wrapped: false },
};
const base = { input: { x: 6, line: 10 }, cols: 80, line: (index: number) => lines[index] ?? null };

describe("promptMove", () => {
  it("moves left and right within the typed command", () => {
    expect(promptMove({ ...base, cursor: { x: 25, line: 10 }, target: { x: 10, line: 10 } })).toBe(-15);
    expect(promptMove({ ...base, cursor: { x: 6, line: 10 }, target: { x: 13, line: 10 } })).toBe(7);
  });

  it("clamps to the prompt's start and the end of the text", () => {
    expect(promptMove({ ...base, cursor: { x: 25, line: 10 }, target: { x: 2, line: 10 } })).toBe(-19);
    expect(promptMove({ ...base, cursor: { x: 10, line: 10 }, target: { x: 70, line: 10 } })).toBe(15);
  });

  it("ignores clicks on other lines", () => {
    expect(promptMove({ ...base, cursor: { x: 25, line: 10 }, target: { x: 3, line: 11 } })).toBe(0);
    expect(promptMove({ ...base, cursor: { x: 25, line: 10 }, target: { x: 3, line: 9 } })).toBe(0);
  });

  it("follows a command that wraps onto the next line", () => {
    const wrapped = {
      ...base,
      cols: 20,
      line: (index: number) =>
        ({ 10: { text: "you $ abcdefghijklmn", wrapped: false }, 11: { text: "opqr", wrapped: true } })[index] ?? null,
    };
    expect(promptMove({ ...wrapped, cursor: { x: 4, line: 11 }, target: { x: 8, line: 10 } })).toBe(-16);
    expect(promptMove({ ...wrapped, cursor: { x: 8, line: 10 }, target: { x: 2, line: 11 } })).toBe(14);
  });

  it("writes arrow keys", () => {
    expect(arrowKeys(-2)).toBe("\x1b[D\x1b[D");
    expect(arrowKeys(1)).toBe("\x1b[C");
    expect(arrowKeys(0)).toBe("");
  });
});
