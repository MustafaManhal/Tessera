import { describe, expect, it } from "vitest";
import { rtlRuns } from "../../src/engine";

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

  it("does not end a run on trailing spaces or punctuation", () => {
    expect(rtlRuns("هلو . ")).toEqual([[0, 3]]);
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
    expect(rtlRuns("هلو a هلو")).toEqual([
      [0, 3],
      [6, 9],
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
