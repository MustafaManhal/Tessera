// Find in files and quick open (M14.9): the files of the focused folder's checkout and a text search through them
// with git grep. In a browser (tests, the gallery) they answer from a small fixed sample.
import { commands, unwrap } from "@tessera/ipc";
import { isNativeRuntime } from "../native/runtime";

export interface SearchOptions {
  caseSensitive: boolean;
  word: boolean;
  regex: boolean;
}

export interface SearchHit {
  /** Relative to the folder searched. */
  path: string;
  line: number;
  column: number;
  text: string;
}

export interface SearchResult {
  hits: SearchHit[];
  truncated: boolean;
}

const SAMPLE_FILES = [
  "README.md",
  "package.json",
  "src/main.ts",
  "src/server.ts",
  "src/routes/users.ts",
  "docs/setup.md",
];

const SAMPLE_TEXT: Record<string, string[]> = {
  "README.md": ["# Sample project", "", "Run `pnpm dev` to start the server."],
  "src/main.ts": ['import { start } from "./server";', "", "start(4000);"],
  "src/server.ts": ["export function start(port: number) {", "  console.log(`listening on ${port}`);", "}"],
  "src/routes/users.ts": ["export const users = [];", "// TODO: start paging users"],
};

export async function listProjectFiles(cwd: string): Promise<{ files: string[]; truncated: boolean }> {
  if (!isNativeRuntime()) return { files: SAMPLE_FILES, truncated: false };
  return unwrap(commands.projectFiles(cwd, 20000));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The query as a regular expression the way git grep reads it (plain text unless `regex`), or null when invalid. */
export function matcher(query: string, options: SearchOptions): RegExp | null {
  if (!query) return null;
  let source = options.regex ? query : escapeRegExp(query);
  if (options.word) source = `\\b(?:${source})\\b`;
  try {
    return new RegExp(source, options.caseSensitive ? "" : "i");
  } catch {
    return null;
  }
}

/** The sample search, run the way git grep would. */
function sampleSearch(query: string, options: SearchOptions, includeGlob: string, excludeGlob: string): SearchResult {
  const pattern = matcher(query, options);
  if (!pattern) return { hits: [], truncated: false };
  const hits: SearchHit[] = [];
  for (const [path, lines] of Object.entries(SAMPLE_TEXT).sort(([a], [b]) => a.localeCompare(b))) {
    if (!matchesGlobs(path, includeGlob, excludeGlob)) continue;
    lines.forEach((text, index) => {
      const match = pattern.exec(text);
      if (match) hits.push({ path, line: index + 1, column: match.index + 1, text });
    });
  }
  return { hits, truncated: false };
}

function globRegex(glob: string): RegExp {
  let source = "";
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index];
    if (char === undefined) continue;
    if (char === "*" && glob[index + 1] === "*") {
      if (glob[index + 2] === "/") {
        source += "(?:.*/)?";
        index += 2;
      } else {
        source += ".*";
        index += 1;
      }
    } else if (char === "*") {
      source += "[^/]*";
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += escapeRegExp(char);
    }
  }
  return new RegExp(`^${source}$`);
}

function matchesGlobs(path: string, includeGlob: string, excludeGlob: string): boolean {
  const matches = (glob: string) => {
    if (!glob.trim()) return false;
    const pattern = globRegex(glob.trim());
    return glob.includes("/") ? pattern.test(path) : path.split("/").some((part) => pattern.test(part));
  };
  return (!includeGlob.trim() || matches(includeGlob)) && (!excludeGlob.trim() || !matches(excludeGlob));
}

export async function searchProject(
  cwd: string,
  query: string,
  options: SearchOptions,
  includeGlob = "",
  excludeGlob = "",
): Promise<SearchResult> {
  if (!query) return { hits: [], truncated: false };
  if (!isNativeRuntime()) return sampleSearch(query, options, includeGlob, excludeGlob);
  return unwrap(
    commands.projectSearch(cwd, query, {
      caseSensitive: options.caseSensitive,
      word: options.word,
      regex: options.regex,
      includeGlob,
      excludeGlob,
      limit: 2000,
    }),
  );
}

export async function replaceProject(
  cwd: string,
  query: string,
  replacement: string,
  options: SearchOptions,
  includeGlob: string,
  excludeGlob: string,
  dryRun: boolean,
): Promise<number> {
  if (!isNativeRuntime()) {
    const pattern = matcher(query, options);
    if (!pattern || options.regex || query.includes("\n") || replacement.includes("\n")) return 0;
    const filePattern = new RegExp(pattern.source, `${pattern.flags}g`);
    let count = 0;
    for (const [path, lines] of Object.entries(SAMPLE_TEXT)) {
      if (!matchesGlobs(path, includeGlob, excludeGlob)) continue;
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        if (line === undefined) continue;
        const matches = [...line.matchAll(filePattern)];
        count += matches.length;
        if (!dryRun && matches.length > 0) lines[index] = line.replace(filePattern, replacement);
      }
    }
    return count;
  }
  return unwrap(
    commands.projectReplace(cwd, query, replacement, {
      caseSensitive: options.caseSensitive,
      word: options.word,
      includeGlob,
      excludeGlob,
      dryRun,
    }),
  );
}

/** `relative` inside `folder`, with the folder's own separator. */
export function joinPath(folder: string, relative: string): string {
  const separator = folder.includes("\\") && !folder.includes("/") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${separator}${relative.replace(/\//g, separator)}`;
}

/** Hits grouped by file, in the order they came. */
export function groupHits(hits: readonly SearchHit[]): { path: string; hits: SearchHit[] }[] {
  const groups = new Map<string, SearchHit[]>();
  for (const hit of hits) {
    const list = groups.get(hit.path);
    if (list) list.push(hit);
    else groups.set(hit.path, [hit]);
  }
  return [...groups].map(([path, list]) => ({ path, hits: list }));
}
