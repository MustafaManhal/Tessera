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

function isRtl(char: string): boolean {
  return RTL.test(char);
}

/**
 * The runs of right-to-left text in one row's text, as [start, end) string offsets for xterm's character joiner.
 * A run starts and ends on a right-to-left letter and may bridge spaces, digits and punctuation between words, so a
 * sentence keeps its word order. A run of one character is left alone (nothing to shape or reorder).
 */
export function rtlRuns(text: string): [number, number][] {
  const runs: [number, number][] = [];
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
      const char = text[j] as string;
      if (isRtl(char)) {
        j++;
        end = j;
      } else if (BRIDGE.test(char) && !(char === " " && text[j - 1] === " ")) {
        j++;
      } else {
        break;
      }
    }
    if (end - start > 1) runs.push([start, end]);
    i = Math.max(end, start + 1);
  }
  return runs;
}

/** The font family for right-to-left letters. It is an alias over system fonts limited by `unicode-range` to the
 * right-to-left blocks, so it never draws a Latin letter (those fonts have Latin glyphs, and a missing terminal font
 * must not fall back to a proportional one). Proportional Arabic fonts keep a shaped run close to the width of its
 * cells; a generic `monospace` would resolve to Courier New, whose Arabic is as wide as Latin and runs past them. */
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

/** Adds the right-to-left font alias to the document once. Resolves when it can draw (the WebGL glyph atlas caches
 * what it drew first, so the caller clears it then). */
export function installRtlFont(doc: Document | undefined = typeof document !== "undefined" ? document : undefined) {
  if (!doc) return Promise.resolve();
  if (!doc.getElementById("tessera-rtl-font")) {
    const style = doc.createElement("style");
    style.id = "tessera-rtl-font";
    const src = RTL_SOURCES.map((name) => `local("${name}")`).join(", ");
    style.textContent = `@font-face { font-family: "${RTL_FONT_FAMILY}"; src: ${src}; unicode-range: ${RTL_RANGE}; font-weight: 100 900; }`;
    doc.head.append(style);
  }
  return (
    doc.fonts?.load(`16px "${RTL_FONT_FAMILY}"`, "\u0627\u05d0").then(
      () => undefined,
      () => undefined,
    ) ?? Promise.resolve()
  );
}
