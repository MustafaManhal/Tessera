// The window's layout choice, kept in this computer's storage: "modern" (an activity bar of big icons on the left, the
// sidebar showing one view at a time, a details sidebar on the right, quieter title and status bars) or "classic" (the
// layout before it). Also which view the modern sidebar shows and whether the details sidebar is open.
export type ShellLayout = "modern" | "classic";
export type SidebarView = "projects" | "changes" | "files" | "inbox";

export interface ShellPrefs {
  layout: ShellLayout;
  sidebarView: SidebarView;
  /** Open or closed by the user; null (never chosen) opens it only in a wide window. */
  detailsOpen: boolean | null;
}

/** Window width from which the details sidebar opens on its own (until the user opens or closes it). */
export const DETAILS_AUTO_WIDTH = 1360;
/** Below this width the details sidebar is not drawn even when opened: the panes need the room. */
export const DETAILS_MIN_WIDTH = 760;

/** Whether the details sidebar shows in a window this wide. */
export function detailsShown(open: boolean | null, width: number): boolean {
  if (width < DETAILS_MIN_WIDTH) return false;
  return open ?? width >= DETAILS_AUTO_WIDTH;
}

const KEY = "tessera.shell";
const VIEWS: readonly SidebarView[] = ["projects", "changes", "files", "inbox"];

/** The saved choices; anything missing or unreadable is the default. `?classic` (demo and tests) starts classic. */
export function loadShellPrefs(): ShellPrefs {
  let saved: Partial<ShellPrefs> = {};
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    if (raw) saved = JSON.parse(raw) as Partial<ShellPrefs>;
  } catch {
    // Blocked or damaged storage: the defaults.
  }
  const search = typeof window === "undefined" ? "" : window.location.search;
  const forced = new URLSearchParams(search).has("classic") ? "classic" : null;
  return {
    layout: forced ?? (saved.layout === "classic" ? "classic" : "modern"),
    sidebarView: VIEWS.includes(saved.sidebarView as SidebarView) ? (saved.sidebarView as SidebarView) : "projects",
    detailsOpen: typeof saved.detailsOpen === "boolean" ? saved.detailsOpen : null,
  };
}

export function saveShellPrefs(prefs: ShellPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Blocked storage: the choice lasts for this session.
  }
}
