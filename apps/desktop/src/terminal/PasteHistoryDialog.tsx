import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Icons, t } from "@tessera/ui";
import { Command } from "cmdk";
import { useEffect, useMemo, useState } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import { setPasteHistoryOpen } from "../store/uiSlice";
import { clearPasteHistory, loadPasteHistory, removePaste } from "./pasteHistory";
import { focusedTerminal } from "./panes";

export function PasteHistoryDialog() {
  const open = useAppSelector((state) => state.ui.pasteHistoryOpen);
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<string[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setEntries(loadPasteHistory());
  }, [open]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (entries ?? []).filter((entry) => words.every((word) => entry.toLowerCase().includes(word)));
  }, [entries, query]);

  const paste = (text: string) => {
    dispatch(setPasteHistoryOpen(false));
    requestAnimationFrame(() => {
      const terminal = focusedTerminal(store.getState().layout);
      if (!terminal) return;
      terminal.paste(text);
      terminal.engine.focus();
    });
  };

  const removeSelected = () => {
    const selected = document.querySelector<HTMLElement>("[data-paste-history] [cmdk-item][data-selected=true]");
    const entry = shown[Number(selected?.dataset.index ?? -1)];
    if (!entry) return;
    removePaste(entry);
    setEntries(loadPasteHistory());
  };

  const clear = () => {
    clearPasteHistory();
    setEntries([]);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => dispatch(setPasteHistoryOpen(next))}>
      {open && (
        <DialogContent
          hideClose
          aria-describedby={undefined}
          data-paste-history
          className="max-w-180 gap-0 self-start overflow-hidden p-0 [margin-top:12vh]"
        >
          <DialogTitle className="sr-only">{t("pasteHistory.title")}</DialogTitle>
          <Command label={t("pasteHistory.title")} shouldFilter={false} loop className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-border px-4">
              <Icons.Clipboard size={16} aria-hidden className="shrink-0 text-muted" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder={t("pasteHistory.placeholder")}
                className="h-12 min-w-0 flex-1 bg-transparent text-lg text-fg outline-none placeholder:text-muted"
                onKeyDown={(event) => {
                  if (event.key === "Delete") {
                    event.preventDefault();
                    removeSelected();
                  }
                }}
              />
              <Button size="sm" onClick={clear} disabled={!entries?.length}>
                {t("pasteHistory.clear")}
              </Button>
            </div>
            <Command.List className="max-h-[min(60vh,28rem)] overflow-y-auto p-1">
              {entries === null ? (
                <Command.Loading>
                  <p className="m-0 px-3 py-8 text-center text-base text-muted">{t("panel.loading")}</p>
                </Command.Loading>
              ) : (
                <Command.Empty className="px-3 py-8 text-center text-base text-muted">
                  {t("pasteHistory.empty")}
                </Command.Empty>
              )}
              {shown.map((entry, index) => (
                <Command.Item
                  key={entry}
                  value={`${index}`}
                  data-index={index}
                  onSelect={() => paste(entry)}
                  className={cn(
                    "flex min-h-8 cursor-default items-center gap-3 rounded-md px-3 py-1 text-base select-none",
                    "data-[selected=true]:bg-surface-3",
                  )}
                >
                  <Icons.ChevronRight size={14} aria-hidden className="-ms-1 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate font-mono text-sm" title={entry}>
                    {entry.replace(/\s+/g, " ")}
                  </span>
                </Command.Item>
              ))}
            </Command.List>
            <div className="border-t border-border px-4 py-2 text-xs text-muted">
              <span className="flex items-center gap-1.5">
                <Icons.CornerDownLeft size={13} aria-hidden /> {t("pasteHistory.title")}
              </span>
            </div>
          </Command>
          <DialogDescription className="sr-only">{t("pasteHistory.placeholder")}</DialogDescription>
        </DialogContent>
      )}
    </Dialog>
  );
}
