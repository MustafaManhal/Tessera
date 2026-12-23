import { describe, expect, it } from "vitest";
import { formatBytes, projectForFolder, requireDiskBytes } from "../../src/disk/client";

describe("formatBytes", () => {
  it("writes sizes for people", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(900)).toBe("900 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(812 * 1024 * 1024)).toBe("812 MB");
    expect(formatBytes(1.4 * 1024 ** 3)).toBe("1.4 GB");
  });

  describe("projectForFolder", () => {
    const projects = [
      { id: "parent", path: "/Users/you/code" },
      { id: "nested", path: "/Users/you/code/app" },
      { id: "sibling", path: "/Users/you/code/application" },
    ];

    it("uses component boundaries and chooses the deepest project root", () => {
      expect(projectForFolder("/Users/you/code/app/src", projects)?.id).toBe("nested");
      expect(projectForFolder("/Users/you/code/application", projects)?.id).toBe("sibling");
    });

    describe("requireDiskBytes", () => {
      it("rejects missing or invalid native byte counts instead of displaying a false zero", () => {
        expect(requireDiskBytes(0)).toBe(0);
        expect(() => requireDiskBytes(null)).toThrow();
        expect(() => requireDiskBytes(Number.NaN)).toThrow();
      });
    });

    it("matches Windows folders without case sensitivity", () => {
      expect(projectForFolder("C:\\Work\\App\\src", [{ id: "app", path: "c:\\work\\app" }], true)?.id).toBe("app");
    });
  });
});
