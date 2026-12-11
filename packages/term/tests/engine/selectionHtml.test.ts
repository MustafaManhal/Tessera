import { describe, expect, it } from "vitest";
import { type HtmlCell, type HtmlLine, paletteColor, selectionHtml } from "../../src/engine/selectionHtml";
import type { EngineTheme } from "../../src/engine/types";

const theme = {
  background: "#000000",
  foreground: "#ffffff",
  black: "#000001",
  red: "#ff0000",
  green: "#00ff00",
  yellow: "#ffff00",
  blue: "#0000ff",
  magenta: "#ff00ff",
  cyan: "#00ffff",
  white: "#eeeeee",
  brightBlack: "#555555",
  brightRed: "#ff5555",
  brightGreen: "#55ff55",
  brightYellow: "#ffff55",
  brightBlue: "#5555ff",
  brightMagenta: "#ff55ff",
  brightCyan: "#55ffff",
  brightWhite: "#fffffe",
} as EngineTheme;

interface Spec {
  ch: string;
  fg?: number;
  rgb?: number;
  bold?: boolean;
  inverse?: boolean;
}

function cell(spec: Spec): HtmlCell {
  return {
    getChars: () => spec.ch,
    getWidth: () => 1,
    isFgRGB: () => spec.rgb !== undefined,
    isFgPalette: () => spec.fg !== undefined,
    isBgRGB: () => false,
    isBgPalette: () => false,
    getFgColor: () => spec.rgb ?? spec.fg ?? 0,
    getBgColor: () => 0,
    isBold: () => (spec.bold ? 1 : 0),
    isItalic: () => 0,
    isUnderline: () => 0,
    isInverse: () => (spec.inverse ? 1 : 0),
    isDim: () => 0,
  };
}

function line(text: string, styles: Record<number, Omit<Spec, "ch">> = {}, isWrapped = false): HtmlLine {
  const cells = [...text.padEnd(10, " ")].map((ch, i) => cell({ ch, ...styles[i] }));
  return { isWrapped, cell: (x) => cells[x] };
}

describe("selectionHtml", () => {
  it("keeps colours and bold in runs, escapes text and drops trailing padding", () => {
    const lines = [line("ok <b>", { 0: { fg: 2, bold: true }, 1: { fg: 2, bold: true } })];
    const html = selectionHtml((y) => lines[y], { startX: 0, startY: 0, endX: 10, endY: 0 }, theme, "JetBrains Mono");
    expect(html).toContain('<span style="color:#00ff00;font-weight:bold">ok</span>');
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toMatch(/&gt; +<\/span>/);
    expect(html.startsWith('<pre style="background:#000000')).toBe(true);
  });

  it("joins soft-wrapped lines and breaks hard ones; partial first and last rows", () => {
    const lines = [line("abcdef"), line("ghi", {}, true), line("jkl")];
    const html = selectionHtml((y) => lines[y], { startX: 2, startY: 0, endX: 2, endY: 2 }, theme, "x");
    expect(html).toContain("cdefghi\njk");
  });

  it("swaps colours for inverse and maps the 256-colour palette", () => {
    const lines = [line("x", { 0: { rgb: 0x123456, inverse: true } })];
    const html = selectionHtml((y) => lines[y], { startX: 0, startY: 0, endX: 1, endY: 0 }, theme, "x");
    expect(html).toContain("color:#000000;background:#123456");
    expect(paletteColor(1, theme)).toBe("#ff0000");
    expect(paletteColor(196, theme)).toBe("#ff0000");
    expect(paletteColor(232, theme)).toBe("#080808");
  });
});
