// The activity bar (modern layout): a column of big icons on the window's left edge. The top ones pick what the
// sidebar shows (projects and tasks, the changed files, the folder's files); picking the view that is already showing
// hides the sidebar, like VS Code. Below them the board, the prompt library and the inbox; at the foot help (keyboard
// shortcuts, what's new, about), feedback and Settings.
import {
  getPlatform,
  Icons,
  type LucideIcon,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  t,
  type StringKey,
} from "@tessera/ui";
import { NARROW_WIDTH, primaryShortcut, runAction } from "../actions/registry";
import { InboxButton } from "../notify/InboxPanel";
import type { AppDispatch, RootState } from "../store";
import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import { layout } from "../store/layoutSlice";
import { selectSidebar } from "../store/selectors";
import { setSidebarView } from "../store/uiSlice";
import { ActivityButton } from "./ActivityButton";
import type { SidebarView } from "./shellPrefs";

const VIEWS: { view: SidebarView; icon: LucideIcon; label: StringKey }[] = [
  { view: "projects", icon: Icons.Layers, label: "sidebar.projects" },
  { view: "changes", icon: Icons.GitCompare, label: "panel.changes" },
  { view: "files", icon: Icons.FolderTree, label: "panel.files" },
];

/** Shows `view` in the sidebar, or hides the sidebar when that view is already showing. */
export function showSidebarView(view: SidebarView, getState: () => RootState, dispatch: AppDispatch): void {
  const state = getState();
  const narrow = window.innerWidth < NARROW_WIDTH;
  const open = narrow ? state.layout.sidebar.overlayOpen : !state.layout.sidebar.hidden;
  if (open && state.ui.shell.sidebarView === view) {
    dispatch(layout({ type: "sidebar/toggle", narrow }));
    return;
  }
  dispatch(setSidebarView(view));
  if (!open) dispatch(layout({ type: "sidebar/show", narrow }));
}

export function ActivityBar({ narrow }: { narrow: boolean }) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const platform = getPlatform();
  const sidebar = useAppSelector(selectSidebar);
  const view = useAppSelector((state) => state.ui.shell.sidebarView);
  const boardOpen = useAppSelector((state) => state.ui.boardOpen);
  const hasProjects = useAppSelector((state) => Object.keys(state.projects.projects).length > 0);
  const open = narrow ? sidebar.overlayOpen : !sidebar.hidden;

  return (
    <nav
      aria-label={t("activity.label")}
      data-activity-bar
      className="relative z-40 flex w-12 shrink-0 flex-col items-center gap-1 border-e border-border bg-titlebar py-2"
    >
      {VIEWS.map((entry) => (
        <ActivityButton
          key={entry.view}
          icon={entry.icon}
          label={t(entry.label)}
          shortcut={entry.view === "projects" ? primaryShortcut("view.sidebar", platform) : undefined}
          active={open && view === entry.view}
          aria-controls="sidebar"
          data-activity={entry.view}
          onClick={() => showSidebarView(entry.view, store.getState, dispatch)}
        />
      ))}
      <span aria-hidden className="my-1 h-px w-6 bg-border" />
      <ActivityButton
        icon={Icons.SquareKanban}
        label={t("action.view.board")}
        shortcut={primaryShortcut("view.board", platform)}
        active={boardOpen}
        disabled={!hasProjects}
        data-activity="board"
        onClick={() => runAction("view.board")}
      />
      <ActivityButton
        icon={Icons.BookText}
        label={t("action.prompt.library")}
        shortcut={primaryShortcut("prompt.library", platform)}
        data-activity="prompts"
        onClick={() => runAction("prompt.library")}
      />
      <InboxButton variant="activity" />
      <span className="flex-1" />
      <HelpMenu />
      <ActivityButton
        icon={Icons.MessageSquarePlus}
        label={t("action.feedback.open")}
        data-sidebar-footer="feedback.open"
        onClick={() => runAction("feedback.open")}
      />
      <ActivityButton
        icon={Icons.Settings}
        label={t("settings.title")}
        shortcut={primaryShortcut("app.settings", platform)}
        data-sidebar-footer="app.settings"
        onClick={() => runAction("app.settings")}
      />
    </nav>
  );
}

const HELP = [
  { action: "view.shortcuts", icon: Icons.Keyboard, label: "action.view.shortcuts" },
  { action: "app.whatsNew", icon: Icons.Sparkles, label: "action.app.whatsNew" },
  { action: "app.about", icon: Icons.Info, label: "action.app.about" },
] as const;

function HelpMenu() {
  const platform = getPlatform();
  return (
    <Menu>
      <MenuTrigger asChild>
        <ActivityButton icon={Icons.CircleHelp} label={t("activity.help")} data-activity="help" />
      </MenuTrigger>
      <MenuContent side="right" align="end" data-help-menu>
        {HELP.map((entry) => (
          <MenuItem
            key={entry.action}
            icon={entry.icon}
            shortcut={primaryShortcut(entry.action, platform)}
            data-sidebar-footer={entry.action}
            onSelect={() => runAction(entry.action)}
          >
            {t(entry.label)}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
