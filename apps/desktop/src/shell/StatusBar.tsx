// The status bar (03-UI-UX §3, 22 px): the focused pane's cwd now. Later items get their own segment here, each
// rendering nothing until its milestone: branch and ahead count (M5), agent (M6), ports (M5.4), notifications (M7).
import { getPlatform, IconButton, Icons, t } from "@tessera/ui";
import { primaryShortcut, runAction } from "../actions/registry";
import { InboxButton } from "../notify/InboxPanel";
import { UpdateChip } from "../updates/UpdateChip";
import { useAppSelector } from "../store/hooks";
import { selectFocusedCwd } from "../store/selectors";
import { currentTaskId } from "../sidebar/taskTabs";

export function StatusBar() {
  const cwd = useAppSelector(selectFocusedCwd);
  const secureKeyboardEntry = useAppSelector((state) => state.settings.terminal.secureKeyboardEntry);
  const platform = getPlatform();
  const hasTabs = useAppSelector((state) => state.layout.tabs.length > 0);
  const broadcasting = useAppSelector((state) => state.ui.broadcast !== null);
  // Modern: split buttons go (the pane menu and shortcuts have them), the inbox is in the activity bar, and broadcast
  // shows only while it is on.
  const modern = useAppSelector((state) => state.ui.shell.layout === "modern");
  const branch = useAppSelector((state) => {
    const id = currentTaskId(state);
    return id ? (state.projects.tasks[id]?.branch ?? null) : null;
  });
  return (
    <footer
      data-statusbar
      className="flex h-7 shrink-0 items-center gap-3 border-t border-border bg-statusbar ps-3 pe-2 text-xs text-statusbar-fg"
    >
      <span className="flex min-w-0 items-center gap-1" title={cwd ?? undefined}>
        <Icons.Folder size={12} aria-hidden className="shrink-0" />
        <span className="sr-only">{t("statusBar.cwd")}: </span>
        <span className="truncate" data-segment="cwd">
          {cwd || t("statusBar.noPane")}
        </span>
      </span>
      {modern && branch && (
        <span className="flex min-w-0 items-center gap-1" title={branch} data-segment="branch">
          <Icons.GitBranch size={12} aria-hidden className="shrink-0" />
          <span className="truncate">{branch}</span>
        </span>
      )}
      {platform === "mac" && secureKeyboardEntry && (
        <span
          role="img"
          className="flex items-center gap-1"
          aria-label={t("statusBar.secureKeyboardEntry")}
          title={t("statusBar.secureKeyboardEntry")}
          data-secure-keyboard-entry
        >
          <Icons.LockKeyhole size={12} aria-hidden />
        </span>
      )}
      <span className="flex-1" />
      <UpdateChip />
      {modern ? (
        broadcasting && (
          <IconButton
            icon={Icons.Radio}
            label={t("action.terminal.broadcastOff")}
            shortcut={primaryShortcut("terminal.broadcast", platform)}
            size="sm"
            className="-my-px text-accent-ink"
            aria-pressed
            onClick={() => runAction("terminal.broadcast")}
          />
        )
      ) : (
        <>
          <IconButton
            icon={Icons.Columns2}
            label={t("action.pane.splitRight")}
            shortcut={primaryShortcut("pane.splitRight", platform)}
            size="sm"
            className="-my-px"
            disabled={!hasTabs}
            onClick={() => runAction("pane.splitRight")}
          />
          <IconButton
            icon={Icons.Rows2}
            label={t("action.pane.splitDown")}
            shortcut={primaryShortcut("pane.splitDown", platform)}
            size="sm"
            className="-my-px"
            disabled={!hasTabs}
            onClick={() => runAction("pane.splitDown")}
          />
          <IconButton
            icon={Icons.Radio}
            label={t(broadcasting ? "action.terminal.broadcastOff" : "action.terminal.broadcastOn")}
            shortcut={primaryShortcut("terminal.broadcast", platform)}
            size="sm"
            className="-my-px"
            aria-pressed={broadcasting}
            onClick={() => runAction("terminal.broadcast")}
          />
          <InboxButton />
        </>
      )}
    </footer>
  );
}
