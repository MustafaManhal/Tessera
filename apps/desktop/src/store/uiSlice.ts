// UI state that is not part of the layout JSON: open dialogs, recent palette actions, the tab being renamed, a
// pending close confirmation, the live-region message, and requests to move keyboard focus into the focused pane.
// (The sidebar's width and visibility and the closed-tab stack live in the layout slice: they belong to the layout
// model and the sidebar is part of the §5.3 layout JSON.)
import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { StringKey } from "@tessera/ui";
import type { PaneId, TabId } from "../layout";
import { type Feature, loadShellPrefs, type ShellPrefs, type SidebarView } from "../shell/shellPrefs";

export const RECENT_MAX = 5;

/** A close that stops a running process waits for the user (F-03 step 7). Plain data, so it stays serializable. */
export type PendingClose =
  | { kind: "tab"; tabId: TabId }
  | { kind: "pane"; paneId: PaneId }
  | { kind: "others"; tabId: TabId }
  | { kind: "right"; tabId: TabId };

export interface ConfirmState {
  close: PendingClose;
  title: StringKey;
  processes: string[];
}

export interface BroadcastState {
  tabId: string;
  paneIds: PaneId[];
}

/** The one project or task dialog that is open (add project, new task, project settings, deletes). */
export type ProjectDialog =
  | { kind: "addProject" }
  | { kind: "newTask"; projectId: string | null; prompt?: string }
  | { kind: "newTaskGroup"; projectId: string | null }
  | { kind: "projectSettings"; projectId: string }
  | { kind: "diskUse"; projectId: string }
  | { kind: "cleanTaskBuild"; cwd: string; projectId: string }
  | { kind: "worktrees"; projectId: string }
  | { kind: "branches"; projectId: string }
  | { kind: "deleteTask"; taskId: string }
  | { kind: "removeProject"; projectId: string }
  | { kind: "archiveGroupOthers"; groupId: string };

export interface UiState {
  projectDialog: ProjectDialog | null;
  paletteOpen: boolean;
  sheetOpen: boolean;
  aboutOpen: boolean;
  /** The S-06 board view. */
  boardOpen: boolean;
  /** The What's new dialog. */
  whatsNewOpen: boolean;
  /** The feedback form. */
  feedbackOpen: boolean;
  settingsOpen: boolean;
  /** The S-16 "Needs you" inbox popover. */
  inboxOpen: boolean;
  /** Bumped whenever an inbox row is recorded, so open popovers refetch. */
  inboxVersion: number;
  /** The prompt bar (FR-40): open flag plus an optional preset (text/targets) from "Send to agent". */
  promptBar: { open: boolean; text: string; agentSessionIds: string[]; voiceRequest: number } | null;
  /** The S-23 prompt library dialog. */
  promptLibraryOpen: boolean;
  /** The command history search (M14.7). */
  commandHistoryOpen: boolean;
  /** The clipboard paste history (M14.19). */
  pasteHistoryOpen: boolean;
  /** Go to file (M14.9). */
  quickOpen: boolean;
  /** The Markdown preview's current file, or null when it is closed. */
  markdownPreview: string | null;
  /** The S-08 compare view: the best-of-N group id it shows, or null. */
  compareGroup: string | null;
  /** The Settings section a command asked for (e.g. `agents.open`); the dialog opens on it. */
  settingsPage: string | null;
  /** The panel docked on the right of the panes: changed files, the file browser, or none. */
  sidePanel: "changes" | "files" | null;
  /** The window's layout, the modern sidebar's view and the details sidebar (saved by a store listener). */
  shell: ShellPrefs;
  themePickerOpen: boolean;
  windowPickerOpen: boolean;
  broadcast: BroadcastState | null;
  /** Action ids, most recent first. */
  recentActions: string[];
  renamingTab: TabId | null;
  confirm: ConfirmState | null;
  /** Text for the polite live region; `id` changes so the same text is announced again. */
  announcement: { text: string; id: number } | null;
  /** Bumped when keyboard focus should move into the focused pane. */
  paneFocusRequest: number;
  /** The app window has the OS focus (notifications and long-command alerts only fire without it, or elsewhere). */
  windowFocused: boolean;
  /** The "Allow notifications?" explanation is showing. */
  notificationPrompt: boolean;
}

const initialState: UiState = {
  projectDialog: null,
  paletteOpen: false,
  sheetOpen: false,
  aboutOpen: false,
  boardOpen: false,
  whatsNewOpen: false,
  feedbackOpen: false,
  settingsOpen: false,
  inboxOpen: false,
  inboxVersion: 0,
  promptBar: null,
  promptLibraryOpen: false,
  commandHistoryOpen: false,
  pasteHistoryOpen: false,
  quickOpen: false,
  markdownPreview: null,
  compareGroup: null,
  settingsPage: null,
  sidePanel: null,
  shell: loadShellPrefs(),
  themePickerOpen: false,
  windowPickerOpen: false,
  broadcast: null,
  recentActions: [],
  renamingTab: null,
  confirm: null,
  announcement: null,
  paneFocusRequest: 0,
  windowFocused: true,
  notificationPrompt: false,
};

export const uiSlice = createSlice({
  name: "ui",
  initialState,
  reducers: {
    /** Opening the palette closes the shortcut sheet and the other way round: one dialog at a time. */
    setPaletteOpen: (state, action: PayloadAction<boolean>) => {
      state.paletteOpen = action.payload;
      if (action.payload) state.sheetOpen = false;
    },
    setSheetOpen: (state, action: PayloadAction<boolean>) => {
      state.sheetOpen = action.payload;
      if (action.payload) state.paletteOpen = false;
    },
    setInboxOpen: (state, action: PayloadAction<boolean>) => {
      state.inboxOpen = action.payload;
    },
    bumpInbox: (state) => {
      state.inboxVersion += 1;
    },
    openPromptBar: (state, action: PayloadAction<{ text?: string; agentSessionIds?: string[] } | undefined>) => {
      state.promptBar = {
        open: true,
        text: action.payload?.text ?? "",
        agentSessionIds: action.payload?.agentSessionIds ?? [],
        voiceRequest: 0,
      };
    },
    requestPromptVoice: (state) => {
      if (state.promptBar) {
        state.promptBar.open = true;
        state.promptBar.voiceRequest += 1;
      } else {
        state.promptBar = { open: true, text: "", agentSessionIds: [], voiceRequest: 1 };
      }
    },
    closePromptBar: (state) => {
      if (state.promptBar) state.promptBar.open = false;
    },
    setCommandHistoryOpen: (state, action: PayloadAction<boolean>) => {
      state.commandHistoryOpen = action.payload;
    },
    setPasteHistoryOpen: (state, action: PayloadAction<boolean>) => {
      state.pasteHistoryOpen = action.payload;
    },
    setQuickOpen: (state, action: PayloadAction<boolean>) => {
      state.quickOpen = action.payload;
    },
    setMarkdownPreview: (state, action: PayloadAction<string | null>) => {
      state.markdownPreview = action.payload;
    },
    setPromptLibraryOpen: (state, action: PayloadAction<boolean>) => {
      state.promptLibraryOpen = action.payload;
    },
    setAboutOpen: (state, action: PayloadAction<boolean>) => {
      state.aboutOpen = action.payload;
      if (action.payload) {
        state.paletteOpen = false;
        state.sheetOpen = false;
      }
    },
    /** Opens a project or task dialog (closing the palette), or closes it with null. */
    setFeedbackOpen: (state, action: PayloadAction<boolean>) => {
      state.feedbackOpen = action.payload;
      if (action.payload) state.paletteOpen = false;
    },
    setWhatsNewOpen: (state, action: PayloadAction<boolean>) => {
      state.whatsNewOpen = action.payload;
      if (action.payload) state.paletteOpen = false;
    },
    setBoardOpen: (state, action: PayloadAction<boolean>) => {
      state.boardOpen = action.payload;
      if (action.payload) state.paletteOpen = false;
    },
    setCompareGroup: (state, action: PayloadAction<string | null>) => {
      state.compareGroup = action.payload;
    },
    setProjectDialog: (state, action: PayloadAction<ProjectDialog | null>) => {
      state.projectDialog = action.payload;
      if (action.payload) state.paletteOpen = false;
    },
    setThemePickerOpen: (state, action: PayloadAction<boolean>) => {
      state.themePickerOpen = action.payload;
      if (action.payload) {
        state.paletteOpen = false;
        state.sheetOpen = false;
      }
    },
    setWindowPickerOpen: (state, action: PayloadAction<boolean>) => {
      state.windowPickerOpen = action.payload;
      if (action.payload) {
        state.paletteOpen = false;
        state.sheetOpen = false;
      }
    },
    setBroadcast: (state, action: PayloadAction<BroadcastState | null>) => {
      state.broadcast = action.payload
        ? { tabId: action.payload.tabId, paneIds: [...new Set(action.payload.paneIds)] }
        : null;
    },
    setBroadcastPanes: (state, action: PayloadAction<PaneId[]>) => {
      if (state.broadcast) state.broadcast.paneIds = [...new Set(action.payload)];
    },
    setSettingsOpen: (state, action: PayloadAction<boolean>) => {
      state.settingsOpen = action.payload;
      if (action.payload) {
        state.paletteOpen = false;
        state.sheetOpen = false;
        state.aboutOpen = false;
      }
    },
    toggleSidePanel: (state, action: PayloadAction<"changes" | "files">) => {
      state.sidePanel = state.sidePanel === action.payload ? null : action.payload;
    },
    closeSidePanel: (state) => {
      state.sidePanel = null;
    },
    setShellLayout: (state, action: PayloadAction<ShellPrefs["layout"]>) => {
      state.shell.layout = action.payload;
    },
    setSidebarView: (state, action: PayloadAction<SidebarView>) => {
      state.shell.sidebarView = action.payload;
    },
    setFeature: (state, action: PayloadAction<{ feature: Feature; on: boolean }>) => {
      const { feature, on } = action.payload;
      state.shell.features[feature] = on;
      // Turning a feature off also closes it.
      if (!on && feature === "board") state.boardOpen = false;
      if (!on && feature === "prompts") state.promptLibraryOpen = false;
    },
    setDetailsOpen: (state, action: PayloadAction<boolean>) => {
      state.shell.detailsOpen = action.payload;
    },
    setSettingsPage: (state, action: PayloadAction<string | null>) => {
      state.settingsPage = action.payload;
    },
    noteRecent: (state, action: PayloadAction<string>) => {
      state.recentActions = [action.payload, ...state.recentActions.filter((id) => id !== action.payload)].slice(
        0,
        RECENT_MAX,
      );
    },
    setRenamingTab: (state, action: PayloadAction<TabId | null>) => {
      state.renamingTab = action.payload;
    },
    requestConfirm: (state, action: PayloadAction<ConfirmState | null>) => {
      state.confirm = action.payload;
    },
    announce: (state, action: PayloadAction<string>) => {
      state.announcement = { text: action.payload, id: (state.announcement?.id ?? 0) + 1 };
    },
    requestPaneFocus: (state) => {
      state.paneFocusRequest += 1;
    },
    setWindowFocused: (state, action: PayloadAction<boolean>) => {
      state.windowFocused = action.payload;
    },
    setNotificationPrompt: (state, action: PayloadAction<boolean>) => {
      state.notificationPrompt = action.payload;
    },
  },
});

export const {
  setInboxOpen,
  bumpInbox,
  openPromptBar,
  requestPromptVoice,
  closePromptBar,
  setPromptLibraryOpen,
  setCommandHistoryOpen,
  setPasteHistoryOpen,
  setQuickOpen,
  setMarkdownPreview,
  setAboutOpen,
  setSettingsOpen,
  toggleSidePanel,
  closeSidePanel,
  setShellLayout,
  setSidebarView,
  setFeature,
  setDetailsOpen,
  setSettingsPage,
  setThemePickerOpen,
  setWindowPickerOpen,
  setBroadcast,
  setBroadcastPanes,
  setBoardOpen,
  setWhatsNewOpen,
  setFeedbackOpen,
  setCompareGroup,
  setProjectDialog,
  setPaletteOpen,
  setSheetOpen,
  noteRecent,
  setRenamingTab,
  requestConfirm,
  announce,
  requestPaneFocus,
  setWindowFocused,
  setNotificationPrompt,
} = uiSlice.actions;
