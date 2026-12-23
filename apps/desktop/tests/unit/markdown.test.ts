import { describe, expect, it } from "vitest";
import { isRelativeImageHref, parseInline, parseMarkdown } from "../../src/files/markdown";
import { resolveRelative } from "../../src/files/MarkdownPreview";

describe("markdown preview parser", () => {
  it("reads headings, paragraphs, lists with boxes, quotes, code, tables and rules", () => {
    const blocks = parseMarkdown(
      "# Title\n\nOne\ntwo\n\n- [x] done\n- open\n\n2. b\n3. c\n\n> quoted\n\n```ts\nlet a = 1;\n```\n\n| A | B |\n|---|:-:|\n| 1 | 2 |\n\n---\n",
    );
    expect(blocks.map((block) => block.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "quote",
      "code",
      "table",
      "rule",
    ]);
    expect(blocks[1]).toEqual({ kind: "paragraph", children: [{ kind: "text", text: "One two" }] });
    const list = blocks[2];
    expect(list?.kind === "list" && list.items.map((item) => item.checked)).toEqual([true, null]);
    const ordered = blocks[3];
    expect(ordered?.kind === "list" && [ordered.ordered, ordered.start]).toEqual([true, 2]);
    const code = blocks[5];
    expect(code).toEqual({ kind: "code", lang: "ts", text: "let a = 1;" });
    const table = blocks[6];
    expect(table?.kind === "table" && [table.header.length, table.rows.length]).toEqual([2, 1]);
  });

  it("reads inline marks in order, and keeps markup as text", () => {
    expect(parseInline("a `b` **c** [d](e.md) <img>")).toEqual([
      { kind: "text", text: "a " },
      { kind: "code", text: "b" },
      { kind: "text", text: " " },
      { kind: "strong", children: [{ kind: "text", text: "c" }] },
      { kind: "text", text: " " },
      { kind: "link", href: "e.md", children: [{ kind: "text", text: "d" }] },
      { kind: "text", text: " <img>" },
    ]);
  });

  it("parses local images separately and refuses remote image sources", () => {
    expect(parseInline("![diagram](images/diagram.png)")).toEqual([
      { kind: "image", href: "images/diagram.png", alt: "diagram" },
    ]);
    expect(isRelativeImageHref("../images/diagram.png")).toBe(true);
    expect(isRelativeImageHref("https://example.com/image.png")).toBe(false);
    expect(isRelativeImageHref("//example.com/image.png")).toBe(false);
    expect(isRelativeImageHref("/images/image.png")).toBe(false);
  });

  it("nests lists indented by two or more spaces", () => {
    const blocks = parseMarkdown("- parent\n  - child\n    - grandchild\n- sibling");
    const list = blocks[0];
    expect(list?.kind).toBe("list");
    if (list?.kind !== "list") return;
    expect(list.items.map((item) => item.children)).toEqual([
      [{ kind: "text", text: "parent" }],
      [{ kind: "text", text: "sibling" }],
    ]);
    const child = list.items[0]?.nested[0];
    expect(child?.kind).toBe("list");
    if (child?.kind !== "list") return;
    expect(child.items[0]?.children).toEqual([{ kind: "text", text: "child" }]);
    const grandchild = child.items[0]?.nested[0];
    expect(grandchild?.kind === "list" && grandchild.items[0]?.children).toEqual([
      { kind: "text", text: "grandchild" },
    ]);
  });

  it("resolves relative links against the file's folder", () => {
    expect(resolveRelative("/repo/docs/a.md", "../README.md")).toBe("/repo/README.md");
    expect(resolveRelative("/repo/a.md", "./docs/setup%20guide.md#top")).toBe("/repo/docs/setup guide.md");
    expect(resolveRelative("C:\\repo\\a.md", "b.md")).toBe("C:\\repo\\b.md");
  });
});
