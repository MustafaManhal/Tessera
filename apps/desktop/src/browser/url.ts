// Addresses the browser pane (M14.12) shows: a local dev server only (the window's content security policy allows
// frames from localhost alone). Anything else opens in the system browser.

/** What the user typed as an address: "3000", ":3000", "localhost:3000/x" and full URLs; null when not one. */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  if (/^:?\d{1,5}$/.test(text)) return `http://localhost:${text.replace(":", "")}/`;
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** The address is on this computer, so it can show in a pane. */
export function isLocalUrl(href: string): boolean {
  try {
    const host = new URL(href).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

/** A list of visited addresses with a position, for back and forward. */
export interface History {
  entries: string[];
  index: number;
}

export function visit(history: History, url: string): History {
  if (history.entries[history.index] === url) return history;
  const entries = [...history.entries.slice(0, history.index + 1), url];
  return { entries, index: entries.length - 1 };
}

export function step(history: History, by: -1 | 1): History {
  const index = history.index + by;
  return index < 0 || index >= history.entries.length ? history : { ...history, index };
}
