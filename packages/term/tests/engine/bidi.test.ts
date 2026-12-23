import { describe, expect, it } from "vitest";
import { cellCount, rtlParagraph, rtlRuns } from "../../src/engine";

describe("rtlRuns", () => {
  it("finds nothing in left-to-right text", () => {
    expect(rtlRuns("")).toEqual([]);
    expect(rtlRuns("hello world 123")).toEqual([]);
  });

  it("joins an Arabic word", () => {
    expect(rtlRuns("هلو")).toEqual([[0, 3]]);
    expect(rtlRuns("> هلو")).toEqual([[2, 5]]);
  });

  it("keeps a sentence as one run across single spaces, digits and punctuation", () => {
    const text = "say مرحبا بالعالم 2، كيف حالك؟ ok";
    const start = text.indexOf("م");
    const end = text.indexOf("؟") + 1;
    expect(rtlRuns(text)).toEqual([[start, end]]);
  });

  it("keeps closing punctuation and emoji in a right-to-left sentence, not trailing spaces", () => {
    expect(rtlRuns("هلو . ")).toEqual([[0, 3]]);
    expect(rtlRuns("هلو.  ")).toEqual([[0, 4]]);
    const text = "● هلا 🌹 زين حلو.";
    expect(rtlRuns(text)).toEqual([[2, text.length]]);
    // In a left-to-right row an emoji still splits.
    expect(rtlRuns("x هلا 🌹 زين")).toEqual([
      [2, 5],
      [9, 12],
    ]);
  });

  it("splits at two spaces, so columns stay where they are", () => {
    expect(rtlRuns("اسم  عمر")).toEqual([
      [0, 3],
      [5, 8],
    ]);
  });

  it("splits at box drawing and Latin letters", () => {
    expect(rtlRuns("│هلو│شكرا│")).toEqual([
      [1, 4],
      [5, 9],
    ]);
    // A left-to-right row: Latin words split the runs.
    expect(rtlRuns("x هلو a هلو")).toEqual([
      [2, 5],
      [8, 11],
    ]);
  });

  it("joins Latin words into the run of a right-to-left row, but not across a table bar", () => {
    const text = "● إذا شفت مشكلة داخل Claude Code أو التيرمنل.";
    expect(rtlRuns(text)).toEqual([[2, text.length]]);
    expect(rtlRuns("هلو | Name | شكرا")).toEqual([
      [0, 3],
      [13, 17],
    ]);
  });

  it("keeps marks (harakat) inside the run and joins Hebrew too", () => {
    expect(rtlRuns("مَرْحَبًا")).toEqual([[0, 9]]);
    expect(rtlRuns("שלום")).toEqual([[0, 4]]);
  });

  it("leaves a lone letter alone", () => {
    expect(rtlRuns("a ه b")).toEqual([]);
  });
});

describe("rtlParagraph and cellCount", () => {
  it("takes the direction from the first letter", () => {
    expect(rtlParagraph("● هلو Claude")).toBe(true);
    expect(rtlParagraph("Claude هلو")).toBe(false);
    expect(rtlParagraph("123 ...")).toBe(false);
  });

  it("counts a cell per character and none for a vowel mark", () => {
    expect(cellCount("مَرْحَبًا")).toBe(5);
    expect(cellCount("هلو Code")).toBe(8);
    expect(cellCount("هلا 🌹 زين")).toBe(10);
  });
});
