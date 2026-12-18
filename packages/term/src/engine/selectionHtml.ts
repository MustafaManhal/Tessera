// Copy with colours: the selected cells as HTML (foreground, background, bold, italic, underline), so a paste into a
// rich editor (Notes, Slack, a document) keeps the terminal's look. Plain text goes on the clipboard beside it.
import type { EngineTheme } from "./types";

/** The part of a buffer cell this needs (xterm's IBufferCell has all of it). */
export interface HtmlCell {
  getChars(): string;
  getWidth(): number;
  isFgRGB(): boolean;
  isFgPalette(): boolean;
  isBgRGB(): boolean;
  isBgPalette(): boolean;
  getFgColor(): number;
  getBgColor(): number;
  isBold(): number;
  isItalic(): number;
  isUnderline(): number;
  isInverse(): number;
  isDim(): number;
}

export interface HtmlLine {
  /** The line's cell at `x` (0-based), or undefined past its end. */
  cell(x: number): HtmlCell | undefined;
  /** The line continues the one before it (a soft wrap, no newline). */
  isWrapped: boolean;
}

/** A selection in 0-based buffer rows; `endX` is exclusive. */
export interface HtmlRange {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

const ANSI: (keyof EngineTheme)[] = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
];

const hex = (n: number) => n.toString(16).padStart(2, "0");

/** Colour `index` of the 256-colour palette: the theme's 16, the 6×6×6 cube, then the grey ramp. */
export function paletteColor(index: number, theme: EngineTheme): string {
  if (index < 16) return theme[ANSI[index] as keyof EngineTheme];
  if (index < 232) {
    const n = index - 16;
    const level = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return `#${hex(level(Math.floor(n / 36)))}${hex(level(Math.floor(n / 6) % 6))}${hex(level(n % 6))}`;
  }
  const grey = 8 + (index - 232) * 10;
  return `#${hex(grey)}${hex(grey)}${hex(grey)}`;
}

function rgb(value: number): string {
  return `#${hex((value >> 16) & 0xff)}${hex((value >> 8) & 0xff)}${hex(value & 0xff)}`;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function styleOf(cell: HtmlCell, theme: EngineTheme): string {
  let fg = cell.isFgRGB()
    ? rgb(cell.getFgColor())
    : cell.isFgPalette()
      ? paletteColor(cell.getFgColor(), theme)
      : theme.foreground;
  let bg = cell.isBgRGB() ? rgb(cell.getBgColor()) : cell.isBgPalette() ? paletteColor(cell.getBgColor(), theme) : null;
  if (cell.isInverse()) {
    const swap = fg;
    fg = bg ?? theme.background;
    bg = swap;
  }
  const parts = fg === theme.foreground && !bg ? [] : [`color:${fg}`];
  if (bg) parts.push(`background:${bg}`);
  if (cell.isBold()) parts.push("font-weight:bold");
  if (cell.isItalic()) parts.push("font-style:italic");
  if (cell.isUnderline()) parts.push("text-decoration:underline");
  if (cell.isDim()) parts.push("opacity:0.7");
  return parts.join(";");
}

/** The range as HTML: one `<pre>` in the theme's colours and font, spans per run of the same style. */
export function selectionHtml(
  line: (y: number) => HtmlLine | undefined,
  range: HtmlRange,
  theme: EngineTheme,
  fontFamily: string,
): string {
  const rows: string[] = [];
  for (let y = range.startY; y <= range.endY; y++) {
    const current = line(y);
    if (!current) continue;
    const from = y === range.startY ? range.startX : 0;
    const to = y === range.endY ? range.endX : Number.POSITIVE_INFINITY;
    let html = "";
    let style = "";
    let run = "";
    const flush = () => {
      if (run) html += style ? `<span style="${style}">${escapeHtml(run)}</span>` : escapeHtml(run);
      run = "";
    };
    let trailing = "";
    for (let x = from; x < to; x++) {
      const cell = current.cell(x);
      if (!cell) break;
      if (cell.getWidth() === 0) continue; // the second half of a wide character
      const chars = cell.getChars() || " ";
      const next = styleOf(cell, theme);
      // Trailing blanks in the default style are not kept (the terminal pads every line to its width).
      if (chars === " " && next === "") {
        trailing += " ";
        continue;
      }
      if (trailing) {
        // Blanks between text keep their place, in the default colours.
        if (style !== "") {
          flush();
          style = "";
        }
        run += trailing;
        trailing = "";
      }
      if (next !== style) {
        flush();
        style = next;
      }
      run += chars;
    }
    flush();
    // A soft-wrapped next line joins this one, like the plain text copy.
    const joins = y < range.endY && line(y + 1)?.isWrapped === true;
    rows.push(joins ? html : `${html}\n`);
  }
  const body = rows.join("").replace(/\n$/, "");
  const font = escapeHtml(fontFamily);
  return `<pre style="background:${theme.background};color:${theme.foreground};font-family:${font},monospace;white-space:pre-wrap;padding:8px;border-radius:6px">${body}</pre>`;
}
