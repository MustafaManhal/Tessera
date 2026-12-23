// Click to move the cursor (Ghostty 1.3 does the same through OSC 133 click events): a plain click on the command line
// being typed moves the shell's cursor there by sending arrow keys, the way a person would. Only on the input of the
// current prompt; never in a full-screen program or one that reads the mouse.
import type { BufferPoint } from "@tessera/term";

export interface PromptClick {
  /** Where the shell's cursor is. */
  cursor: BufferPoint;
  /** The clicked cell. */
  target: BufferPoint;
  /** Where the typed command starts (after the prompt). */
  input: BufferPoint;
  cols: number;
  /** A buffer line: its text without trailing blanks, and whether it continues the line before (a soft wrap). */
  line(index: number): { text: string; wrapped: boolean } | null;
}

/**
 * How many cells to move: negative is left, positive right, 0 for no move. The target is clamped to the typed text
 * (from the input start to the end of its last character); a click outside the input lines does nothing.
 */
export function promptMove({ cursor, target, input, cols, line }: PromptClick): number {
  if (cols <= 0) return 0;
  const offset = (point: BufferPoint) => (point.line - input.line) * cols + (point.x - input.x);
  // The typed text runs from the input start to the last non-blank cell; a long command wraps onto more lines.
  let lastLine = Math.max(cursor.line, input.line);
  while (line(lastLine + 1)?.wrapped) lastLine += 1;
  if (target.line < input.line || target.line > lastLine) return 0;
  const endText = line(lastLine)?.text ?? "";
  const end = Math.max(offset({ line: lastLine, x: endText.length }), offset(cursor));
  const wanted = Math.min(Math.max(offset(target), 0), end);
  return wanted - offset(cursor);
}

/** The keys that move the cursor `cells` to the left (negative) or right. */
export function arrowKeys(cells: number): string {
  if (cells === 0) return "";
  return (cells < 0 ? "\x1b[D" : "\x1b[C").repeat(Math.min(Math.abs(cells), 4000));
}
