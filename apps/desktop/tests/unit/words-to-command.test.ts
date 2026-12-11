import { describe, expect, it } from "vitest";
import { commandRequest } from "../../src/prompts/wordsToCommand";

describe("commandRequest", () => {
  it("reads a description after a leading #", () => {
    expect(commandRequest("# list big files")).toBe("list big files");
    expect(commandRequest("#find logs")).toBe("find logs");
    expect(commandRequest("  #  two\nlines ")).toBe("two\nlines");
  });

  it("is not a request without # first or without words", () => {
    expect(commandRequest("fix #12")).toBeNull();
    expect(commandRequest("#")).toBeNull();
    expect(commandRequest("#   ")).toBeNull();
  });
});
