// What the command palette lists for a query: recent actions first and then the groups when the query is empty, or
// one list ranked by the fuzzy matcher. Pure, so it is unit-tested without a DOM.
import { type StringKey, t } from "@tessera/ui";
import { type ActionGroup, type AppAction, type Availability, GROUP_LABELS } from "../actions/registry";
import { type FuzzyMatch, rank } from "./fuzzy";

export interface Entry {
  action: AppAction;
  label: string;
  available: Availability;
}

export interface Section {
  heading: StringKey | null;
  items: { entry: Entry; match: FuzzyMatch | null }[];
}

/** What a query asks for: its first character ">" actions, "#" tasks, "@" projects, "/" files; otherwise all of them. */
export type PaletteMode = "all" | "actions" | "tasks" | "projects" | "files";

const PREFIXES: Record<string, PaletteMode> = { ">": "actions", "#": "tasks", "@": "projects", "/": "files" };

export function parseQuery(query: string): { mode: PaletteMode; text: string } {
  const mode = PREFIXES[query.charAt(0)];
  return mode ? { mode, text: query.slice(1).trim() } : { mode: "all", text: query.trim() };
}

const GROUP_ORDER: ActionGroup[] = ["tabs", "panes", "projects", "terminal", "view"];

/** A task, project or file the palette can jump to (M14.8). */
export interface Place {
  kind: "task" | "project" | "file";
  /** Task id, project id or file path relative to the focused folder. */
  id: string;
  label: string;
  /** Shown dimmed beside the label: the project and branch, the project folder, the file's folder. */
  detail: string;
}

export interface PlaceSection {
  heading: StringKey;
  items: { place: Place; match: FuzzyMatch | null }[];
}

const PLACE_HEADINGS: Record<Place["kind"], StringKey> = {
  task: "palette.tasks",
  project: "palette.projects",
  file: "palette.files",
};
const MODE_KIND: Partial<Record<PaletteMode, Place["kind"]>> = { tasks: "task", projects: "project", files: "file" };
/** How many of each kind show beside the actions when no prefix narrows the query. */
const MIXED_LIMIT: Record<Place["kind"], number> = { task: 5, project: 3, file: 5 };
const ALONE_LIMIT = 50;

/**
 * The tasks, projects and files for a query: only one kind after its prefix (all of them, up to 50, when nothing
 * follows it), or a few of each kind under the actions when the query has no prefix and is not empty.
 */
export function placeSections(query: string, places: readonly Place[]): PlaceSection[] {
  const { mode, text } = parseQuery(query);
  if (mode === "actions" || (mode === "all" && text === "")) return [];
  const only = MODE_KIND[mode];
  const sections: PlaceSection[] = [];
  for (const kind of ["task", "project", "file"] as const) {
    if (only && kind !== only) continue;
    const ofKind = places.filter((place) => place.kind === kind);
    const limit = only ? ALONE_LIMIT : MIXED_LIMIT[kind];
    const items =
      text === ""
        ? ofKind.slice(0, limit).map((place) => ({ place, match: null }))
        : rank(
            text,
            ofKind,
            (place) => place.label,
            (place) => [place.detail],
          )
            .slice(0, limit)
            .map(({ item, match }) => ({ place: item, match }));
    if (items.length > 0) sections.push({ heading: PLACE_HEADINGS[kind], items });
  }
  return sections;
}

/** The sections of actions the palette shows for a query (none after a task, project or file prefix). */
export function paletteSections(query: string, entries: readonly Entry[], recent: readonly string[]): Section[] {
  const parsed = parseQuery(query);
  if (parsed.mode !== "all" && parsed.mode !== "actions") return [];
  const q = parsed.text;
  if (q === "") {
    const recentEntries = recent.flatMap((id) => entries.filter((entry) => entry.action.id === id));
    const shown = new Set(recentEntries.map((entry) => entry.action.id));
    const sections: Section[] = [];
    if (recentEntries.length > 0) {
      sections.push({ heading: "group.recent", items: recentEntries.map((entry) => ({ entry, match: null })) });
    }
    for (const group of GROUP_ORDER) {
      const items = entries.filter((entry) => entry.action.group === group && !shown.has(entry.action.id));
      if (items.length > 0)
        sections.push({ heading: GROUP_LABELS[group], items: items.map((entry) => ({ entry, match: null })) });
    }
    return sections;
  }
  const ranked = rank(
    q,
    entries,
    (entry) => entry.label,
    (entry) => [...(entry.action.keywords ?? []), t(GROUP_LABELS[entry.action.group])],
  );
  return ranked.length > 0 ? [{ heading: null, items: ranked.map(({ item, match }) => ({ entry: item, match })) }] : [];
}

/** Splits a label into runs of matched and unmatched characters (keyed by where each run starts). */
export function highlightRuns(
  text: string,
  indices: readonly number[],
): { start: number; text: string; hit: boolean }[] {
  const hits = new Set(indices);
  const runs: { start: number; text: string; hit: boolean }[] = [];
  Array.from(text).forEach((char, index) => {
    const hit = hits.has(index);
    const last = runs.at(-1);
    if (last && last.hit === hit) last.text += char;
    else runs.push({ start: index, text: char, hit });
  });
  return runs;
}
