import { describe, expect, it } from "vitest";
import { isLocalUrl, normalizeUrl, step, visit } from "../../src/browser/url";

describe("browser pane addresses", () => {
  it("reads a port, a host and port, and full URLs", () => {
    expect(normalizeUrl("3000")).toBe("http://localhost:3000/");
    expect(normalizeUrl(":5173")).toBe("http://localhost:5173/");
    expect(normalizeUrl("localhost:4000/app")).toBe("http://localhost:4000/app");
    expect(normalizeUrl("https://example.com")).toBe("https://example.com/");
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeUrl("  ")).toBeNull();
  });

  it("only local addresses show in the pane", () => {
    expect(isLocalUrl("http://localhost:3000/")).toBe(true);
    expect(isLocalUrl("http://127.0.0.1:8080/")).toBe(true);
    expect(isLocalUrl("http://app.localhost:3000/")).toBe(true);
    expect(isLocalUrl("https://example.com/")).toBe(false);
  });

  it("keeps a back and forward history", () => {
    let history = visit({ entries: [], index: -1 }, "a");
    history = visit(history, "b");
    history = step(history, -1);
    expect(history.entries[history.index]).toBe("a");
    history = visit(history, "c");
    expect(history.entries).toEqual(["a", "c"]);
    expect(step(history, 1)).toBe(history);
  });
});
