// Search command history (M14.7): every command run in a Tessera pane and in the shell history files. Type to filter
// (every word must appear); Enter types the command into the focused terminal to edit, Mod+Enter runs it. The folder
// it last ran in and when show beside it.
import { cn, Dialog, DialogContent, DialogDescription, DialogTitle, getPlatform, Icons, Kbd, t } from "@tessera/ui";
import { Command } from "cmdk";
import { useEffect, useMemo, useState } from "react";
import { timeAgo } from "../history/HistoryView";
import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import { setCommandHistoryOpen } from "../store/uiSlice";
import { filterHistory, type HistoryCommand, loadHistory } from "./commandHistory";
import { focusedTerminal } from "./panes";

export function CommandHistoryDialog() {
  const open = useAppSelector((state) => state.ui.commandHistoryOpen);
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<HistoryCommand[] | null>(null);
  const platform = getPlatform();
  const run = platform === "mac" ? "Mod+Enter" : "Ctrl+Enter";

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setEntries(null);
    let alive = true;
    void loadHistory().then((loaded) => {
      if (alive) setEntries(loaded);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  const shown = useMemo(() => filterHistory(entries ?? [], query), [entries, query]);

  const choose = (entry: HistoryCommand, execute: boolean) => {
    dispatch(setCommandHistoryOpen(false));
    // After the dialog gives the focus back: type into the terminal the user was in.
    requestAnimationFrame(() => {
      const terminal = focusedTerminal(store.getState().layout);
      if (!terminal) return;
      terminal.insert(execute ? `${entry.command}\r` : entry.command);
      terminal.engine.focus();
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => dispatch(setCommandHistoryOpen(next))}>
      {open && (
        <DialogContent
          hideClose
          aria-describedby={undefined}
          data-command-history
          className="max-w-180 gap-0 self-start overflow-hidden p-0 [margin-top:12vh]"
        >
          <DialogTitle className="sr-only">{t("commandHistory.title")}</DialogTitle>
          <Command label={t("commandHistory.title")} shouldFilter={false} loop className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-border px-4">
              <Icons.History size={16} aria-hidden className="shrink-0 text-muted" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder={t("commandHistory.placeholder")}
                className="h-12 min-w-0 flex-1 bg-transparent text-lg text-fg outline-none placeholder:text-muted"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                    const selected = document.querySelector<HTMLElement>(
                      "[data-command-history] [cmdk-item][data-selected=true]",
                    );
                    const index = Number(selected?.dataset.index ?? -1);
                    const entry = shown[index];
                    if (entry) {
                      event.preventDefault();
                      choose(entry, true);
                    }
                  }
                }}
              />
            </div>
            <Command.List className="max-h-[min(60vh,28rem)] overflow-y-auto p-1">
              {entries === null ? (
                <Command.Loading>
                  <p className="m-0 px-3 py-8 text-center text-base text-muted">{t("panel.loading")}</p>
                </Command.Loading>
              ) : (
                <Command.Empty className="px-3 py-8 text-center text-base text-muted">
                  {t("commandHistory.empty")}
                </Command.Empty>
              )}
              {shown.map((entry, index) => (
                <Command.Item
                  key={entry.command}
                  value={`${index}`}
                  data-index={index}
                  data-history-command={entry.command}
                  onSelect={() => choose(entry, false)}
                  className={cn(
                    "flex min-h-8 cursor-default items-center gap-3 rounded-md px-3 py-1 text-base select-none",
                    "data-[selected=true]:bg-surface-3",
                  )}
                >
                  <Icons.ChevronRight size={14} aria-hidden className="-ms-1 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate font-mono text-sm" title={entry.command}>
                    {entry.command}
                  </span>
                  {entry.cwd && (
                    <span className="max-w-[30%] shrink truncate text-xs text-muted" title={entry.cwd}>
                      {entry.cwd.split(/[\\/]/).filter(Boolean).at(-1)}
                    </span>
                  )}
                  <span className="shrink-0 text-xs text-muted">
                    {entry.at ? timeAgo(entry.at / 1000) : entry.source}
                  </span>
                </Command.Item>
              ))}
            </Command.List>
            <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-muted">
              <span className="flex items-center gap-1.5">
                <Kbd shortcut="Enter" /> {t("commandHistory.insert")}
              </span>
              <span className="flex items-center gap-1.5">
                <Kbd shortcut={run} /> {t("commandHistory.run")}
              </span>
            </div>
          </Command>
          <DialogDescription className="sr-only">{t("commandHistory.placeholder")}</DialogDescription>
        </DialogContent>
      )}
    </Dialog>
  );
}
