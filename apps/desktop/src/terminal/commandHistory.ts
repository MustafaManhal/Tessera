// Command history for the history search (iTerm2's autocomplete, Warp, fzf's Ctrl+R): every command run in a Tessera
// pane (from the blocks, with its folder and time), kept on this computer, plus the user's shell history files read
// once per search. Newest first, one row per command.
import { commands, unwrap } from "@tessera/ipc";
import { isNativeRuntime } from "../native/runtime";

export interface HistoryCommand {
  command: string;
  /** Milliseconds since the epoch, when known. */
  at: number | null;
  /** The folder it ran in (Tessera panes only). */
  cwd: string | null;
  /** Where it came from: "tessera" or a shell's history file ("zsh", "bash", "fish", "pwsh"). */
  source: string;
}

const KEY = "tessera.commandHistory";
const MAX = 2000;

function readSaved(): HistoryCommand[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry): entry is HistoryCommand =>
            typeof entry === "object" && entry !== null && typeof (entry as HistoryCommand).command === "string",
        )
      : [];
  } catch {
    return [];
  }
}

/** Notes a command a pane ran (newest kept first, one entry per command text). */
export function recordCommand(command: string, cwd: string | null, now = Date.now()): void {
  const text = command.trim();
  if (!text || text.length > 4000) return;
  const saved = readSaved().filter((entry) => entry.command !== text);
  saved.unshift({ command: text, at: now, cwd, source: "tessera" });
  try {
    localStorage.setItem(KEY, JSON.stringify(saved.slice(0, MAX)));
  } catch {
    // Blocked storage: this command is not kept.
  }
}

/** Sample shell history for the browser (tests, the gallery). */
const SAMPLE: HistoryCommand[] = [
  { command: "pnpm test", at: null, cwd: null, source: "zsh" },
  { command: "git log --oneline -10", at: null, cwd: null, source: "zsh" },
  { command: "cargo build --release", at: null, cwd: null, source: "zsh" },
];

/** Commands from the Tessera panes and the shell history files, newest first, one per text. */
export async function loadHistory(): Promise<HistoryCommand[]> {
  const own = readSaved();
  let shell: HistoryCommand[] = SAMPLE;
  if (isNativeRuntime()) {
    try {
      const entries = await unwrap(commands.shellHistory(5000));
      shell = entries
        .map((entry) => ({
          command: entry.command,
          at: entry.at === null ? null : entry.at * 1000,
          cwd: null,
          source: entry.shell,
        }))
        .reverse();
    } catch {
      shell = [];
    }
  }
  return mergeHistory(own, shell);
}

/** Tessera's own entries first (they carry a folder), then the shell's newest-first, without repeats. */
export function mergeHistory(own: HistoryCommand[], shell: HistoryCommand[]): HistoryCommand[] {
  const seen = new Set<string>();
  const out: HistoryCommand[] = [];
  const merged = [...own, ...shell].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  // Entries without a time (most bash and PowerShell history) keep the file's order after the dated ones.
  const ordered = [...merged.filter((entry) => entry.at !== null), ...shell.filter((entry) => entry.at === null)];
  for (const entry of ordered) {
    if (seen.has(entry.command)) continue;
    seen.add(entry.command);
    out.push(entry);
  }
  return out;
}

/** Entries whose text holds every word of the query (any order, case-insensitive). */
export function filterHistory(entries: readonly HistoryCommand[], query: string, limit = 200): HistoryCommand[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: HistoryCommand[] = [];
  for (const entry of entries) {
    const text = entry.command.toLowerCase();
    if (words.every((word) => text.includes(word))) out.push(entry);
    if (out.length >= limit) break;
  }
  return out;
}
