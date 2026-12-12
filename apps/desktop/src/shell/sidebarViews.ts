// Switching the modern layout's activity views: one sidebar view or the board at a time.
import { NARROW_WIDTH } from "../actions/registry";
import type { AppDispatch, RootState } from "../store";
import { layout } from "../store/layoutSlice";
import { setBoardOpen, setSidebarView } from "../store/uiSlice";
import type { SidebarView } from "./shellPrefs";

/**
 * Shows `view` in the sidebar and closes the board if it was open; when that view is already showing (and the board is
 * closed), hides the sidebar instead.
 */
export function showSidebarView(view: SidebarView, state: RootState, dispatch: AppDispatch): void {
  const narrow = window.innerWidth < NARROW_WIDTH;
  const open = narrow ? state.layout.sidebar.overlayOpen : !state.layout.sidebar.hidden;
  if (state.ui.boardOpen) dispatch(setBoardOpen(false));
  else if (open && state.ui.shell.sidebarView === view) {
    dispatch(layout({ type: "sidebar/toggle", narrow }));
    return;
  }
  dispatch(setSidebarView(view));
  if (!open) dispatch(layout({ type: "sidebar/show", narrow }));
}
