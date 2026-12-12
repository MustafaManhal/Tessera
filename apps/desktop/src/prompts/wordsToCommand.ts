// Words to command (M14.18): "#" and a description in the prompt bar asks an installed agent CLI for one shell
// command, which is typed into the focused terminal (never run) for the user to read and run. In a browser (tests,
// the gallery) a canned answer stands in.
import { commands, unwrap } from "@tessera/ipc";
import { isNativeRuntime } from "../native/runtime";

export const ASK_AGENT_IDS = ["claude", "gemini", "codex", "opencode"] as const;
const LAST_ASK_AGENT_KEY = "tessera.wordsToCommand.agent";

export interface Suggestion {
  command: string;
  agent: string;
}

export function lastAskAgent(): string | null {
  try {
    const saved = localStorage.getItem(LAST_ASK_AGENT_KEY);
    return saved && ASK_AGENT_IDS.some((id) => id === saved) ? saved : null;
  } catch {
    return null;
  }
}

export function rememberAskAgent(agentId: string): void {
  if (!ASK_AGENT_IDS.some((id) => id === agentId)) return;
  try {
    localStorage.setItem(LAST_ASK_AGENT_KEY, agentId);
  } catch {
    // The current selection still applies until the prompt bar closes.
  }
}

/** The description after a leading "#", or null when the text is not a words-to-command request. */
export function commandRequest(text: string): string | null {
  const match = /^#\s*(\S[\s\S]*)$/.exec(text.trim());
  return match ? (match[1]?.trim() ?? null) : null;
}

export async function suggestCommand(description: string, cwd: string, agentId: string): Promise<Suggestion> {
  if (!isNativeRuntime()) {
    return { command: `echo ${JSON.stringify(description)}`, agent: agentId || "claude" };
  }
  return unwrap(commands.suggestCommand(description, cwd, agentId));
}
