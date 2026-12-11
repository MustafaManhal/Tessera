// "New terminal tab here": a fresh shell in a new tab, in the same folder (and task) as a tab's focused pane, so the
// user can run commands beside an agent without splitting its tab.
import { activeTabOf, type TabId } from "../layout";
import type { AppThunk } from "../store";
import { INITIAL_CWD, layout } from "../store/layoutSlice";

/** Opens the tab; `tabId` null means the active tab. */
export const newTabHere =
  (tabId: TabId | null): AppThunk =>
  (dispatch, getState) => {
    const state = getState();
    const tab = tabId ? state.layout.tabs.find((candidate) => candidate.id === tabId) : activeTabOf(state.layout);
    if (!tab) return;
    const pane = state.layout.panes[tab.focusedPane];
    const taskId = pane?.taskId ?? null;
    const task = taskId ? state.projects.tasks[taskId] : undefined;
    dispatch(
      layout({
        type: "tab/new",
        cwd: pane?.cwd || INITIAL_CWD,
        ...(task ? { taskId: task.id, title: task.name } : {}),
      }),
    );
  };
