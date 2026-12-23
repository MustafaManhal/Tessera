// The command palette (S-10, FR-64): Mod+K or Mod+Shift+P. A Radix dialog (focus trapped, Esc closes) around cmdk's
// keyboard-driven list. We filter and rank ourselves (`shouldFilter={false}`) to highlight the matched letters and to
// put recent actions first when the query is empty. Unavailable actions stay listed, dimmed, with the reason.
// It also jumps to tasks, projects and the focused folder's files (M14.8): a few of each under the actions, or only one
// kind after a prefix: ">" actions, "#" tasks, "@" projects, "/" files.
import { actionIcon } from "../actions/icons";
import type { ActionGroup } from "../actions/registry";
import { cn, Dialog, DialogContent, DialogDescription, DialogTitle, getPlatform, Icons, Kbd, t } from "@tessera/ui";
import { Command } from "cmdk";
import { shallowEqual } from "react-redux";
import { useEffect, useMemo, useRef, useState } from "react";
import { actionLabel, actions, availability, primaryShortcut, reasonText, runAction } from "../actions/registry";
import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import { noteRecent, setPaletteOpen } from "../store/uiSlice";
import { selectFocusedCwd } from "../store/selectors";
import { layout } from "../store/layoutSlice";
import { openTaskTab } from "../sidebar/taskTabs";
import { openInEditor } from "../terminal/open";
import { joinPath, listProjectFiles } from "../search/client";
import type { AppDispatch, RootState } from "../store";
import { type Entry, highlightRuns, type Place, paletteSections, placeSections } from "./sections";

const PLACE_ICONS = { task: Icons.GitBranch, project: Icons.Folder, file: Icons.FileText } as const;

/** The open tasks (most recently used first) and the projects, as palette places. */
function taskAndProjectPlaces(state: RootState): Place[] {
  const { projects, tasks, taskUsed } = state.projects;
  const open = Object.values(tasks)
    .filter((task) => task.archived_at === null && projects[task.project_id])
    .sort((a, b) => (taskUsed[b.id] ?? 0) - (taskUsed[a.id] ?? 0));
  return [
    ...open.map((task) => ({
      kind: "task" as const,
      id: task.id,
      label: task.name,
      detail: `${projects[task.project_id]?.name ?? ""} · ${task.branch}`,
    })),
    ...Object.values(projects).map((project) => ({
      kind: "project" as const,
      id: project.id,
      label: project.name,
      detail: project.path,
    })),
  ];
}

/** Goes to a place: a task's tab, a tab in the project's folder (the open one, or a new one), a file in the editor. */
function goTo(place: Place, state: RootState, dispatch: AppDispatch, cwd: string | null): void {
  if (place.kind === "task") {
    dispatch(openTaskTab(place.id));
  } else if (place.kind === "project") {
    const project = state.projects.projects[place.id];
    if (!project) return;
    const tab = state.layout.tabs.find((candidate) => {
      const pane = state.layout.panes[candidate.focusedPane];
      return !pane?.taskId && pane?.cwd === project.path;
    });
    if (tab) dispatch(layout({ type: "tab/select", tabId: tab.id }, "pane"));
    else dispatch(layout({ type: "tab/new", cwd: project.path, title: project.name }));
  } else if (cwd) {
    openInEditor(joinPath(cwd, place.id), 1);
  }
}

function Highlighted({ text, indices }: { text: string; indices: readonly number[] }) {
  if (indices.length === 0) return <>{text}</>;
  return (
    <>
      {highlightRuns(text, indices).map((run) =>
        run.hit ? (
          <mark
            key={run.start}
            className="bg-transparent font-semibold text-fg underline decoration-accent-ink underline-offset-2"
          >
            {run.text}
          </mark>
        ) : (
          <span key={run.start}>{run.text}</span>
        ),
      )}
    </>
  );
}

function PaletteIcon({ id, group }: { id: string; group: ActionGroup }) {
  const Icon = actionIcon(id, group);
  return <Icon size={14} aria-hidden className="-ms-1 shrink-0 text-muted" />;
}

export function CommandPalette() {
  const open = useAppSelector((state) => state.ui.paletteOpen);
  const recent = useAppSelector((state) => state.ui.recentActions);
  // The whole state: actions' availability can depend on any slice.
  const state = useAppSelector((root) => ({ ...root }), shallowEqual);
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const [query, setQuery] = useState("");
  const pending = useRef<(() => void) | null>(null);
  const previous = useRef<HTMLElement | null>(null);
  const platform = getPlatform();

  const entries = useMemo(() => {
    const ctx = { layout: state.layout, state, dispatch };
    return actions
      .filter((action) => action.id !== "view.palette")
      .map((action) => ({ action, label: actionLabel(action, ctx), available: availability(action, ctx) }))
      .filter((entry) => entry.available.ok || !entry.action.hideWhenUnavailable);
  }, [state, dispatch]);
  const sections = useMemo(() => paletteSections(query, entries, recent), [query, entries, recent]);
  const cwd = useAppSelector(selectFocusedCwd);
  const [files, setFiles] = useState<string[]>([]);
  useEffect(() => {
    if (!open || !cwd) {
      setFiles([]);
      return;
    }
    let alive = true;
    listProjectFiles(cwd)
      .then((list) => alive && setFiles(list.files))
      .catch(() => alive && setFiles([]));
    return () => {
      alive = false;
    };
  }, [open, cwd]);
  const places = useMemo(
    () => [
      ...taskAndProjectPlaces(state),
      ...files.map((path) => {
        const cut = path.lastIndexOf("/");
        return { kind: "file" as const, id: path, label: path.slice(cut + 1), detail: path.slice(0, Math.max(0, cut)) };
      }),
    ],
    [state, files],
  );
  const placeGroups = useMemo(() => placeSections(query, places), [query, places]);

  const choose = (entry: Entry) => {
    if (!entry.available.ok) return;
    const id = entry.action.id;
    pending.current = () => runAction(id);
    dispatch(noteRecent(id));
    dispatch(setPaletteOpen(false));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => dispatch(setPaletteOpen(next))}>
      {open && (
        <DialogContent
          hideClose
          aria-describedby={undefined}
          className="max-w-160 gap-0 self-start overflow-hidden p-0 [margin-top:12vh]"
          onOpenAutoFocus={() => {
            previous.current = document.activeElement as HTMLElement | null;
            pending.current = null;
            setQuery("");
          }}
          onCloseAutoFocus={(event) => {
            // Focus goes back where it was; then a chosen action runs (it may move focus on purpose, e.g. into a
            // new pane), now that the dialog no longer traps it.
            event.preventDefault();
            previous.current?.focus({ preventScroll: true });
            const run = pending.current;
            pending.current = null;
            run?.();
          }}
        >
          <DialogTitle className="sr-only">{t("palette.label")}</DialogTitle>
          <Command label={t("palette.label")} shouldFilter={false} loop className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-border px-4">
              <Icons.Search size={16} aria-hidden className="shrink-0 text-muted" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder={t("palette.placeholder")}
                className="h-12 min-w-0 flex-1 bg-transparent text-lg text-fg outline-none placeholder:text-muted"
              />
            </div>
            <Command.List className="max-h-[min(60vh,26rem)] overflow-y-auto p-1">
              <Command.Empty className="px-3 py-8 text-center text-base text-muted">{t("palette.empty")}</Command.Empty>
              {sections.map((section) => (
                <Command.Group
                  key={section.heading ?? "results"}
                  heading={section.heading ? t(section.heading) : undefined}
                  className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted"
                >
                  {section.items.map(({ entry, match }) => {
                    const reason = reasonText(entry.available);
                    const shortcut = primaryShortcut(entry.action.id, platform);
                    return (
                      <Command.Item
                        key={entry.action.id}
                        value={entry.action.id}
                        disabled={!entry.available.ok}
                        onSelect={() => choose(entry)}
                        className={cn(
                          "flex h-8 cursor-default items-center gap-3 rounded-md px-3 text-base select-none",
                          "data-[selected=true]:bg-surface-3",
                          entry.available.ok ? "text-fg" : "text-muted",
                        )}
                      >
                        <PaletteIcon id={entry.action.id} group={entry.action.group} />
                        <span className="min-w-0 flex-1 truncate">
                          <Highlighted text={entry.label} indices={match?.indices ?? []} />
                        </span>
                        {reason && <span className="truncate text-sm">{reason}</span>}
                        {shortcut && <Kbd shortcut={shortcut} />}
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              ))}
              {placeGroups.map((section) => (
                <Command.Group
                  key={section.heading}
                  heading={t(section.heading)}
                  className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted"
                >
                  {section.items.map(({ place, match }) => {
                    const Icon = PLACE_ICONS[place.kind];
                    return (
                      <Command.Item
                        key={`${place.kind}:${place.id}`}
                        value={`${place.kind}:${place.id}`}
                        data-palette-place={`${place.kind}:${place.id}`}
                        onSelect={() => {
                          pending.current = () => goTo(place, store.getState(), dispatch, cwd);
                          dispatch(setPaletteOpen(false));
                        }}
                        className={cn(
                          "flex h-8 cursor-default items-center gap-3 rounded-md px-3 text-base text-fg select-none",
                          "data-[selected=true]:bg-surface-3",
                        )}
                      >
                        <Icon size={14} aria-hidden className="-ms-1 shrink-0 text-muted" />
                        <span className="min-w-0 shrink-0 truncate">
                          <Highlighted text={place.label} indices={match?.indices ?? []} />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm text-muted">{place.detail}</span>
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              ))}
            </Command.List>
            <div
              className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-muted"
              data-palette-hints
            >
              {(
                [
                  [">", "palette.hintActions"],
                  ["#", "palette.hintTasks"],
                  ["@", "palette.hintProjects"],
                  ["/", "palette.hintFiles"],
                ] as const
              ).map(([prefix, label]) => (
                <span key={prefix} className="flex items-center gap-1.5">
                  <kbd className="rounded border border-border px-1 font-mono">{prefix}</kbd> {t(label)}
                </span>
              ))}
            </div>
          </Command>
          <DialogDescription className="sr-only">{t("palette.placeholder")}</DialogDescription>
        </DialogContent>
      )}
    </Dialog>
  );
}
