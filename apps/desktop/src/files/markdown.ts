// A small Markdown reader for the preview (M14.15): the common blocks (headings, paragraphs, lists with task boxes,
// quotes, fenced code, tables, rules) and inline marks (code, bold, italic, strike, links, images as links). It builds
// a tree the view renders with React elements, never HTML, so a file cannot inject markup or scripts.

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "image"; href: string; alt: string }
  | { kind: "strong" | "em" | "del"; children: Inline[] }
  | { kind: "link"; href: string; children: Inline[] };

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { kind: "paragraph"; children: Inline[] }
  | { kind: "code"; lang: string; text: string }
  | { kind: "quote"; children: Block[] }
  | {
      kind: "list";
      ordered: boolean;
      start: number;
      items: { checked: boolean | null; children: Inline[]; nested: Block[] }[];
    }
  | { kind: "table"; header: Inline[][]; rows: Inline[][][] }
  | { kind: "rule" };

const INLINE_RULES: { pattern: RegExp; make: (match: RegExpExecArray) => Inline }[] = [
  { pattern: /`([^`]+)`/, make: (m) => ({ kind: "code", text: m[1] ?? "" }) },
  {
    pattern: /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/,
    make: (m) => ({ kind: "image", href: m[2] ?? "", alt: m[1] ?? "" }),
  },
  {
    pattern: /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/,
    make: (m) => ({ kind: "link", href: m[2] ?? "", children: parseInline(m[1] ?? "") }),
  },
  {
    pattern: /<(https?:\/\/[^>\s]+)>/,
    make: (m) => ({ kind: "link", href: m[1] ?? "", children: [{ kind: "text", text: m[1] ?? "" }] }),
  },
  {
    pattern: /\*\*([^*]+)\*\*|__([^_]+)__/,
    make: (m) => ({ kind: "strong", children: parseInline(m[1] ?? m[2] ?? "") }),
  },
  { pattern: /~~([^~]+)~~/, make: (m) => ({ kind: "del", children: parseInline(m[1] ?? "") }) },
  {
    pattern: /\*([^*\s][^*]*)\*|(?<![\w])_([^_\s][^_]*)_(?![\w])/,
    make: (m) => ({ kind: "em", children: parseInline(m[1] ?? m[2] ?? "") }),
  },
];

/** The inline marks of one block's text. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    let best: { index: number; length: number; node: Inline } | null = null;
    for (const rule of INLINE_RULES) {
      const match = rule.pattern.exec(rest);
      if (match && (!best || match.index < best.index)) {
        best = { index: match.index, length: match[0].length, node: rule.make(match) };
      }
    }
    if (!best) {
      out.push({ kind: "text", text: rest });
      break;
    }
    if (best.index > 0) out.push({ kind: "text", text: rest.slice(0, best.index) });
    out.push(best.node);
    rest = rest.slice(best.index + best.length);
  }
  return out;
}

/** Remote, absolute and scheme-based image sources are never loaded by the preview. */
export function isRelativeImageHref(href: string): boolean {
  return href.length > 0 && !/^(?:[a-z][a-z\d+.-]*:|\/\/|[\\/])/i.test(href);
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => parseInline(cell.trim()));

const LIST_ITEM = /^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/;
const FENCE = /^\s*(```|~~~)\s*([\w+-]*)/;

/** The blocks of a Markdown document. */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const isBreak = (line: string) =>
    /^\s*$/.test(line) ||
    /^\s{0,3}#{1,6}\s/.test(line) ||
    FENCE.test(line) ||
    /^\s{0,3}>/.test(line) ||
    LIST_ITEM.test(line) ||
    /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line);
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1] ?? "```";
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith(marker)) body.push(lines[i++] ?? "");
      i++;
      blocks.push({ kind: "code", lang: fence[2] ?? "", text: body.join("\n") });
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = (heading[1]?.length ?? 1) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ kind: "heading", level, children: parseInline(heading[2] ?? "") });
      i++;
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i] ?? ""))
        body.push((lines[i++] ?? "").replace(/^\s{0,3}>\s?/, ""));
      blocks.push({ kind: "quote", children: parseMarkdown(body.join("\n")) });
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      const readList = (indent: number): Block => {
        const first = LIST_ITEM.exec(lines[i] ?? "");
        const ordered = /\d/.test(first?.[1] ?? "");
        const start = ordered ? Number.parseInt(first?.[1] ?? "1", 10) : 1;
        const items: { checked: boolean | null; children: Inline[]; nested: Block[] }[] = [];
        while (i < lines.length) {
          const currentLine = lines[i] ?? "";
          const currentIndent = currentLine.match(/^\s*/)?.[0].length ?? 0;
          const current = LIST_ITEM.exec(currentLine);
          if (current && currentIndent === indent && /\d/.test(current[1] ?? "") === ordered) {
            const box = /^\[([ xX])\]\s+(.*)$/.exec(current[2] ?? "");
            items.push({
              checked: box ? box[1] !== " " : null,
              children: parseInline(box ? (box[2] ?? "") : (current[2] ?? "")),
              nested: [],
            });
            i++;
          } else if (current && currentIndent > indent && items.length > 0) {
            items.at(-1)?.nested.push(readList(currentIndent));
          } else if (/^\s{2,}\S/.test(currentLine) && currentIndent > indent && items.length > 0) {
            items.at(-1)?.children.push({ kind: "text", text: " " }, ...parseInline(currentLine.trim()));
            i++;
          } else {
            break;
          }
        }
        return { kind: "list", ordered, start, items };
      };
      const indent = line.match(/^\s*/)?.[0].length ?? 0;
      blocks.push(readList(indent));
      continue;
    }
    const next = lines[i + 1] ?? "";
    if (line.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(next)) {
      const header = cells(line);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? "").includes("|") && !/^\s*$/.test(lines[i] ?? ""))
        rows.push(cells(lines[i++] ?? ""));
      blocks.push({ kind: "table", header, rows });
      continue;
    }
    const body: string[] = [line.trim()];
    i++;
    while (i < lines.length && !isBreak(lines[i] ?? "")) body.push((lines[i++] ?? "").trim());
    blocks.push({ kind: "paragraph", children: parseInline(body.join(" ")) });
  }
  return blocks;
}
