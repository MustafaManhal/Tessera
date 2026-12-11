// The main window (S-01): title bar with the tab strip, sidebar, pane area, status bar (in the modern layout also the
// activity bar on the left and the details sidebar on the right), plus the palette, the
// shortcut sheet, the close confirmation and the live region. `paneContent` is what each pane shows: the placeholder
// until the terminal lands (M1.2).
import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { NARROW_WIDTH } from "../actions/registry";
import { keymap } from "../actions/keymap";
import { useGlobalShortcuts } from "../actions/shortcuts";
import { ProjectsHost } from "../projects/ProjectsHost";
import { RestoreHost } from "../restore/RestoreHost";
import { ThemeHost } from "../themes/ThemeHost";
import { SettingsHost } from "../settings/SettingsHost";
import { NotificationHost } from "../notify/NotificationHost";
import { SecureKeyboardEntryHost } from "../native/SecureKeyboardEntryHost";
import { NativeMenuHost } from "../native/NativeMenuHost";
import { Announcer } from "./Announcer";
import { ConfirmClose } from "./ConfirmClose";
import { useWindowWidth } from "./dom";
import { SidePanel } from "../panels/SidePanel";
import { ReviewPanel } from "../review/ReviewPanel";
import { DetailsPanel } from "../panels/DetailsPanel";
import { ActivityBar } from "./ActivityBar";
import { detailsShown } from "./shellPrefs";
import { PaneArea } from "./PaneArea";
import type { PaneContentComponent } from "./pane/PaneContent";
import { PanePlaceholder } from "./pane/PanePlaceholder";
import { Sidebar } from "./Sidebar";
import { AutomationsHost } from "../automations/AutomationsHost";
import { UpdatesHost } from "../updates/UpdatesHost";
import { PromptBar } from "../prompts/PromptBar";
import { OnboardingHost } from "../onboarding/OnboardingHost";
import { GitSetupHost } from "../gitsetup/GitSetupHost";
import { StatusBar } from "./StatusBar";
import { TitleBar } from "./TitleBar";
import { WindowPickerHost } from "./WindowMenu";
import { BroadcastHost } from "../terminal/BroadcastHost";
import { AgentsHost } from "../agents/AgentsHost";
import { SshPicker } from "../ssh/SshPicker";
import { useAppDispatch } from "../store/hooks";
import { requestPaneFocus } from "../store/uiSlice";
import { lazyOnOpen } from "./lazyOnOpen";
import { useAppSelector } from "../store/hooks";

// Screens that are used now and then load when first opened, not at start.
const AboutDialog = lazyOnOpen(
  () => import("../about/About").then((m) => ({ default: m.AboutDialog })),
  () => useAppSelector((s) => s.ui.aboutOpen),
);
const CommandPalette = lazyOnOpen(
  () => import("../palette/CommandPalette").then((m) => ({ default: m.CommandPalette })),
  () => useAppSelector((s) => s.ui.paletteOpen),
);
const ShortcutSheet = lazyOnOpen(
  () => import("../palette/ShortcutSheet").then((m) => ({ default: m.ShortcutSheet })),
  () => useAppSelector((s) => s.ui.sheetOpen),
);
const WhatsNewDialog = lazyOnOpen(
  () => import("../updates/WhatsNewDialog").then((m) => ({ default: m.WhatsNewDialog })),
  () => useAppSelector((s) => s.ui.whatsNewOpen),
);
const FeedbackDialog = lazyOnOpen(
  () => import("../feedback/FeedbackDialog").then((m) => ({ default: m.FeedbackDialog })),
  () => useAppSelector((s) => s.ui.feedbackOpen),
);
const BoardView = lazyOnOpen(
  () => import("../board/BoardView").then((m) => ({ default: m.BoardView })),
  () => useAppSelector((s) => s.ui.boardOpen),
);
const CommandHistoryDialog = lazyOnOpen(
  () => import("../terminal/CommandHistoryDialog").then((m) => ({ default: m.CommandHistoryDialog })),
  () => useAppSelector((s) => s.ui.commandHistoryOpen),
);
const PasteHistoryDialog = lazyOnOpen(
  () => import("../terminal/PasteHistoryDialog").then((m) => ({ default: m.PasteHistoryDialog })),
  () => useAppSelector((s) => s.ui.pasteHistoryOpen),
);
const QuickOpenDialog = lazyOnOpen(
  () => import("../search/QuickOpenDialog").then((m) => ({ default: m.QuickOpenDialog })),
  () => useAppSelector((s) => s.ui.quickOpen),
);
const MarkdownPreviewHost = lazyOnOpen(
  () => import("../files/MarkdownPreview").then((m) => ({ default: m.MarkdownPreviewHost })),
  () => useAppSelector((s) => s.ui.markdownPreview !== null),
);
const PromptLibraryDialog = lazyOnOpen(
  () => import("../prompts/PromptLibraryDialog").then((m) => ({ default: m.PromptLibraryDialog })),
  () => useAppSelector((s) => s.ui.promptLibraryOpen),
);

// The compare view pulls in the diff engine; load it when it is first opened.
const CompareView = lazy(() => import("../compare/CompareView").then((module) => ({ default: module.CompareView })));

export function Shell({ paneContent = PanePlaceholder }: { paneContent?: PaneContentComponent }) {
  useGlobalShortcuts();
  // Tooltips, menus and the sheet read shortcuts while rendering: a keymap change re-renders the whole window.
  useSyncExternalStore(keymap.subscribe, keymap.version);
  const width = useWindowWidth();
  const narrow = width < NARROW_WIDTH;
  const modern = useAppSelector((state) => state.ui.shell.layout === "modern");
  const detailsOpen = useAppSelector((state) => state.ui.shell.detailsOpen);
  const boardOpen = useAppSelector((state) => state.ui.boardOpen && state.ui.shell.features.board);
  const dispatch = useAppDispatch();

  // Typing goes to the first pane right away.
  useEffect(() => {
    dispatch(requestPaneFocus());
  }, [dispatch]);

  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      <TitleBar narrow={narrow} />
      <div className="relative flex min-h-0 flex-1">
        {modern && <ActivityBar narrow={narrow} />}
        <Sidebar narrow={narrow} />
        <PaneArea content={paneContent} />
        {/* Modern: the changes and files are sidebar views; the details sidebar stays out of a small window. */}
        {modern ? detailsShown(detailsOpen, width) && <DetailsPanel /> : <SidePanel />}
        <ReviewPanel />
        {boardOpen && (
          // The board fills the space beside the activity bar (modern) or under the title bar (classic).
          <div className={modern ? "absolute inset-y-0 end-0 start-12 z-30" : "absolute inset-0 z-30"}>
            <BoardView />
          </div>
        )}
      </div>
      <OnboardingHost />
      <GitSetupHost />
      <PromptBar />
      <Suspense fallback={null}>
        <CompareView />
      </Suspense>
      <AutomationsHost />
      <UpdatesHost />
      <WhatsNewDialog />
      <FeedbackDialog />
      <StatusBar />
      <ConfirmClose />
      <CommandPalette />
      <ShortcutSheet />
      <AboutDialog />
      <NotificationHost />
      <PromptLibraryDialog />
      <CommandHistoryDialog />
      <PasteHistoryDialog />
      <QuickOpenDialog />
      <MarkdownPreviewHost />
      <SecureKeyboardEntryHost />
      <NativeMenuHost />
      <SettingsHost />
      <ProjectsHost />
      <ThemeHost />
      <RestoreHost />
      <WindowPickerHost />
      <BroadcastHost />
      <AgentsHost />
      <SshPicker />
      <Announcer />
    </div>
  );
}
