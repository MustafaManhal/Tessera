// Opening the browser pane (M14.12): a split to the right of the focused pane showing `url`, or the focused task's
// first port, or an empty address bar.
import { activeTabOf } from "../layout";
import { currentTaskId } from "../sidebar/taskTabs";
import type { AppThunk } from "../store";
import { layout } from "../store/layoutSlice";
import { normalizeUrl } from "./url";

export const openBrowserPane =
  (url?: string): AppThunk =>
  (dispatch, getState) => {
    const state = getState();
    const taskId = currentTaskId(state);
    const port = taskId ? state.projects.tasks[taskId]?.ports[0] : undefined;
    const address = url ?? (port ? normalizeUrl(String(port)) : null);
    dispatch(layout({ type: "pane/split", direction: "right", kind: "browser" }, "pane"));
    const tab = activeTabOf(getState().layout);
    if (tab && address) dispatch(layout({ type: "pane/setUrl", paneId: tab.focusedPane, url: address }, "none"));
  };
