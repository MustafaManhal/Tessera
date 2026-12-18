// Drag panes to rearrange the splits (Ghostty, emdash): a grip at the top of each pane, shown on hover when the tab has
// more than one pane. Dragging it over another pane shows where it will go (the half nearest the pointer: left,
// right, top or bottom); letting go moves the pane there. Esc or dropping outside a pane cancels.
import { Icons, t } from "@tessera/ui";
import { type PointerEvent, useSyncExternalStore } from "react";
import type { PaneId, TabId } from "../layout";
import { useAppDispatch } from "../store/hooks";
import { layout } from "../store/layoutSlice";

export type DropSide = "left" | "right" | "top" | "bottom";

interface DragState {
  tabId: TabId;
  paneId: PaneId;
  pointerId: number;
  target: { paneId: PaneId; side: DropSide } | null;
}

let current: DragState | null = null;
const listeners = new Set<() => void>();
const set = (next: DragState | null) => {
  current = next;
  for (const listener of listeners) listener();
};
const store = {
  get: () => current,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** The side of a box nearest a point, by distance to each edge relative to the box size. */
export function nearestSide(rect: { left: number; top: number; width: number; height: number }, x: number, y: number) {
  const fx = (x - rect.left) / Math.max(rect.width, 1);
  const fy = (y - rect.top) / Math.max(rect.height, 1);
  const distances: [DropSide, number][] = [
    ["left", fx],
    ["right", 1 - fx],
    ["top", fy],
    ["bottom", 1 - fy],
  ];
  return distances.reduce((best, entry) => (entry[1] < best[1] ? entry : best))[0];
}

function targetAt(paneId: PaneId, x: number, y: number): DragState["target"] {
  // Only the selected tab's panes are on screen (the others are hidden), so the pane under the pointer is in this tab.
  for (const element of document.elementsFromPoint(x, y)) {
    const section = element.closest<HTMLElement>("section[data-pane-id]");
    const id = section?.dataset.paneId;
    if (section && id && id !== paneId) return { paneId: id, side: nearestSide(section.getBoundingClientRect(), x, y) };
  }
  return null;
}

/** The grip a pane is dragged by. */
export function PaneGrip({ tabId, paneId }: { tabId: TabId; paneId: PaneId }) {
  const dispatch = useAppDispatch();
  const drag = useSyncExternalStore(store.subscribe, store.get);
  const dragging = drag?.paneId === paneId;
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    set({ tabId, paneId, pointerId: event.pointerId, target: null });
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!current || current.pointerId !== event.pointerId) return;
    const target = targetAt(paneId, event.clientX, event.clientY);
    if (target?.paneId !== current.target?.paneId || target?.side !== current.target?.side) set({ ...current, target });
  };
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    if (!current || current.pointerId !== event.pointerId) return;
    const { target } = current;
    set(null);
    if (target) dispatch(layout({ type: "pane/move", paneId, targetId: target.paneId, side: target.side }));
  };
  return (
    <button
      type="button"
      aria-label={t("pane.drag")}
      title={t("pane.drag")}
      data-pane-grip={paneId}
      className={
        "absolute start-1/2 top-1 z-30 flex h-4 w-10 -translate-x-1/2 cursor-grab touch-none items-center justify-center " +
        "rounded-full border border-border bg-surface text-muted opacity-0 shadow-card transition-opacity " +
        "group-hover/pane:opacity-100 hover:text-fg focus-visible:opacity-100 active:cursor-grabbing " +
        (dragging ? "opacity-100" : "")
      }
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => set(null)}
      onKeyDown={(event) => {
        if (event.key === "Escape") set(null);
      }}
    >
      <Icons.GripHorizontal size={12} aria-hidden />
    </button>
  );
}

const ZONE: Record<DropSide, string> = {
  left: "inset-y-0 start-0 w-1/2",
  right: "inset-y-0 end-0 w-1/2",
  top: "inset-x-0 top-0 h-1/2",
  bottom: "inset-x-0 bottom-0 h-1/2",
};

/** Where a dragged pane would land on this pane, while one is dragged over it. */
export function PaneDropZone({ paneId }: { paneId: PaneId }) {
  const drag = useSyncExternalStore(store.subscribe, store.get);
  if (!drag) return null;
  if (drag.paneId === paneId)
    return <div aria-hidden className="pointer-events-none absolute inset-0 z-20 bg-surface/40" />;
  if (drag.target?.paneId !== paneId) return null;
  return (
    <div
      aria-hidden
      data-pane-drop={drag.target.side}
      className={`pointer-events-none absolute z-20 rounded-sm border-2 border-accent-ink bg-accent-ink/15 ${ZONE[drag.target.side]}`}
    />
  );
}
