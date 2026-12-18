// Right-to-left text (Arabic, Hebrew, Persian, Urdu, ...) in the terminal.
// xterm.js draws every cell on its own: Arabic letters come out in their isolated forms and a word reads left to
// right, so "هلو" shows as "و ل ه". The fix is at draw time only: each run of right-to-left text on a row is handed
// to xterm as one joined range (the same hook the ligatures addon uses), so the renderer draws the run as one string
// and the browser's text engine shapes the letters and orders them right to left. The buffer keeps the logical
// order, so the cursor, selection, copy, search and the program's own cursor movement are unchanged.

/** A letter of a right-to-left script: Hebrew, Arabic, Syriac, Thaana, N'Ko, Samaritan, Mandaic and their
 * presentation forms. Arabic-Indic digits and Arabic punctuation are in the Arabic block too. */
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

/** What may sit between two right-to-left letters and still belong to the run: a space (never two in a row, which
 * in a terminal is layout, such as columns), digits and common punctuation. Box drawing and other symbols end it. */
const BRIDGE = /[ 0-9.,:;!?'"()\-_/%]/;

/** In a right-to-left row (its first letter is right-to-left), Latin words and most ASCII between right-to-left words
 * belong to the run too, so the whole span is drawn as one right-to-left paragraph: "داخل Claude Code أو" keeps its
 * order. A vertical bar still ends it (a table's columns stay where they are). */
const BRIDGE_RTL = /[ 0-9A-Za-z.,:;!?'"()\-_/%@#&*+=~`[\]{}<>$^]/;

const LETTER = /\p{L}/u;
/** Emoji (and what joins them) inside a right-to-left sentence: "هلا 🌹 زين" stays one sentence. */
const EMOJI = /\p{Extended_Pictographic}|\u200d|\ufe0f/u;
const TRAILING = /[.,:;!?)"']/;

/** Whether the text's first letter is right-to-left: it is then a right-to-left paragraph (Unicode's rule P2). */
export function rtlParagraph(text: string): boolean {
  for (const char of text) {
    if (isRtl(char)) return true;
    if (LETTER.test(char)) return false;
  }
  return false;
}

function isRtl(char: string): boolean {
  return RTL.test(char);
}

/**
 * The runs of right-to-left text in one row's text, as [start, end) string offsets for xterm's character joiner.
 * A run starts and ends on a right-to-left letter and may bridge spaces, digits and punctuation between words, so a
 * sentence keeps its word order; in a right-to-left row it bridges Latin words too (see `BRIDGE_RTL`). A run of one character is left alone (nothing to shape or reorder).
 */
export function rtlRuns(text: string): [number, number][] {
  const runs: [number, number][] = [];
  const paragraph = rtlParagraph(text);
  const bridges = (char: string) => (paragraph ? BRIDGE_RTL.test(char) || EMOJI.test(char) : BRIDGE.test(char));
  let i = 0;
  while (i < text.length) {
    if (!isRtl(text[i] as string)) {
      i++;
      continue;
    }
    const start = i;
    let end = i + 1;
    let j = end;
    while (j < text.length) {
      // Whole code points: an emoji is two UTF-16 units.
      const char = String.fromCodePoint(text.codePointAt(j) ?? 0);
      if (isRtl(char)) {
        j += char.length;
        end = j;
      } else if (bridges(char) && !(char === " " && text[j - 1] === " ")) {
        j += char.length;
      } else {
        break;
      }
    }
    // A right-to-left paragraph keeps its closing punctuation ("حلو." or "صح؟"), so the mark lands at its left end.
    if (paragraph) while (end < text.length && TRAILING.test(text[end] as string)) end++;
    if (end - start > 1) runs.push([start, end]);
    i = Math.max(end, start + 1);
  }
  return runs;
}

/** The font family for right-to-left letters: Kawkab Mono (SIL OFL 1.1, aiaf/kawkab-mono 0.501, cut to the Arabic
 * blocks: 23 KB a weight), a monospaced Arabic face made for code and terminals, then system fonts for the other
 * right-to-left scripts. `unicode-range` keeps it to those blocks, so it never draws a Latin letter (a missing terminal
 * font must not fall back to a proportional one). */
export const RTL_FONT_FAMILY = "Tessera RTL";

const RTL_RANGE = "U+0590-08FF, U+FB1D-FDFF, U+FE70-FEFF";
const RTL_SOURCES = [
  "SF Arabic",
  "SFArabic-Regular",
  "Geeza Pro",
  "Geeza Pro Regular",
  "GeezaPro",
  "Segoe UI",
  "SegoeUI",
  "Tahoma",
  "Arial",
];
const KAWKAB_REGULAR = new URL("./fonts/KawkabMono-Arabic-Regular.woff2", import.meta.url).href;
const KAWKAB_BOLD = new URL("./fonts/KawkabMono-Arabic-Bold.woff2", import.meta.url).href;

/** Adds the right-to-left font alias to the document once. Resolves when it can draw (the WebGL glyph atlas caches
 * what it drew first, so the caller clears it then). */
export function installRtlFont(doc: Document | undefined = typeof document !== "undefined" ? document : undefined) {
  if (!doc) return Promise.resolve();
  if (!doc.getElementById("tessera-rtl-font")) {
    const style = doc.createElement("style");
    style.id = "tessera-rtl-font";
    const local = RTL_SOURCES.map((name) => `local("${name}")`).join(", ");
    const face = (url: string, weight: string) =>
      `@font-face { font-family: "${RTL_FONT_FAMILY}"; src: url("${url}") format("woff2"), ${local}; ` +
      `unicode-range: ${RTL_RANGE}; font-weight: ${weight}; }`;
    style.textContent = `${face(KAWKAB_REGULAR, "100 599")}\n${face(KAWKAB_BOLD, "600 900")}`;
    doc.head.append(style);
  }
  installRtlFit();
  const fonts = doc.fonts;
  if (!fonts) return Promise.resolve();
  return Promise.all([
    fonts.load(`16px "${RTL_FONT_FAMILY}"`, "\u0627\u05d0"),
    fonts.load(`bold 16px "${RTL_FONT_FAMILY}"`, "\u0627"),
  ]).then(
    () => undefined,
    () => undefined,
  );
}

const MARK = /[\p{M}\u200d]/u;
const WIDE = /\p{Extended_Pictographic}/u;

/** How many terminal cells `text` covers: one per character, two for an emoji, none for a combining mark (Arabic
 * vowel signs) or a joiner. */
export function cellCount(text: string): number {
  let cells = 0;
  for (const char of text) if (!MARK.test(char)) cells += WIDE.test(char) ? 2 : 1;
  return cells;
}

let fitted = false;

/**
 * Draws right-to-left text in the terminal at exactly the width of its cells. The WebGL renderer draws a joined run
 * (see `rtlRuns`) as one string at its font's own width; Arabic letters are narrower or wider than terminal cells, so
 * the run ended short of its cells (a gap before the cursor and the next word) or ran into them. Canvas text in the
 * terminal's font (the family names "Tessera RTL") that holds a right-to-left letter is scaled across to fill its
 * cells. Nothing else changes: other canvases do not use that family.
 */
export function installRtlFit(): void {
  const proto = typeof CanvasRenderingContext2D !== "undefined" ? CanvasRenderingContext2D.prototype : undefined;
  if (!proto || fitted) return;
  fitted = true;
  const fill = proto.fillText;
  proto.fillText = function (this: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth?: number) {
    if (maxWidth !== undefined || typeof text !== "string" || !RTL.test(text) || !this.font.includes(RTL_FONT_FAMILY))
      return fill.call(this, text, x, y, maxWidth);
    // xterm's cell is the floor of the font's "W" in device pixels (its letter spacing is 0 here).
    const cell = Math.floor(this.measureText("W").width);
    const natural = this.measureText(text).width;
    const target = cellCount(text) * cell;
    if (!(cell > 0) || !(natural > 0)) return fill.call(this, text, x, y);
    this.save();
    // A run is a right-to-left paragraph: Latin words inside it come in right-to-left order. Drawn from the left edge.
    this.direction = "rtl";
    this.textAlign = "left";
    this.translate(x, y);
    this.scale(target / natural, 1);
    fill.call(this, text, 0, 0);
    this.restore();
  };
}
