const KEY = "tessera.pasteHistory";
const MAX = 50;

function readSaved(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

export function loadPasteHistory(): string[] {
  return readSaved().slice(0, MAX);
}

export function recordPaste(text: string): void {
  if (!text) return;
  const saved = readSaved().filter((entry) => entry !== text);
  saved.unshift(text);
  try {
    localStorage.setItem(KEY, JSON.stringify(saved.slice(0, MAX)));
  } catch {
    // Blocked storage: this paste is not kept.
  }
}

export function removePaste(text: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(readSaved().filter((entry) => entry !== text)));
  } catch {
    // Blocked storage: this paste is not kept.
  }
}

export function clearPasteHistory(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Blocked storage: this paste is not kept.
  }
}
