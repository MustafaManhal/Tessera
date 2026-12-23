// Go to file (M14.9): a fuzzy search through the focused folder's files (tracked, and untracked ones git does not
// ignore), the file name counting above its folders. Enter opens the chosen file in the editor.
import { cn, Dialog, DialogContent, DialogDescription, DialogTitle, Icons, Kbd, t } from "@tessera/ui";
import { Command } from "cmdk";
import { useEffect, useMemo, useState } from "react";
import { fuzzyMatch } from "../palette/fuzzy";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { selectFocusedCwd } from "../store/selectors";
import { setMarkdownPreview, setQuickOpen } from "../store/uiSlice";
import { openInEditor } from "../terminal/open";
import { isMarkdownPath } from "../files/MarkdownPreview";
import { joinPath, listProjectFiles } from "./client";

const SHOWN = 100;

/** The files that match `query`, best first: the name scores above the folders, so `main` finds `src/main.ts`. */
export function rankFiles(
  files: readonly string[],
  query: string,
  limit = SHOWN,
): { path: string; indices: number[] }[] {
  if (!query.trim()) return files.slice(0, limit).map((path) => ({ path, indices: [] }));
  const ranked: { path: string; indices: number[]; score: number }[] = [];
  for (const path of files) {
    const match = fuzzyMatch(query, path);
    if (!match) continue;
    const nameStart = path.lastIndexOf("/") + 1;
    const inName = match.indices.filter((index) => index >= nameStart).length;
    ranked.push({ path, indices: match.indices, score: match.score + inName * 2 - path.length * 0.01 });
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, limit).map(({ path, indices }) => ({ path, indices }));
}

export function QuickOpenDialog() {
  const open = useAppSelector((state) => state.ui.quickOpen);
  const cwd = useAppSelector(selectFocusedCwd);
  const dispatch = useAppDispatch();
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<string[] | null>(null);

  useEffect(() => {
    if (!open || !cwd) return;
    setQuery("");
    setFiles(null);
    let alive = true;
    listProjectFiles(cwd)
      .then((list) => alive && setFiles(list.files))
      .catch(() => alive && setFiles([]));
    return () => {
      alive = false;
    };
  }, [open, cwd]);

  const shown = useMemo(() => rankFiles(files ?? [], query), [files, query]);

  const choose = (path: string) => {
    dispatch(setQuickOpen(false));
    if (cwd) openInEditor(joinPath(cwd, path), 1);
  };
  const preview = (path: string) => {
    dispatch(setQuickOpen(false));
    if (cwd) dispatch(setMarkdownPreview(joinPath(cwd, path)));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => dispatch(setQuickOpen(next))}>
      {open && (
        <DialogContent
          hideClose
          aria-describedby={undefined}
          data-quick-open
          className="max-w-160 gap-0 self-start overflow-hidden p-0 [margin-top:12vh]"
        >
          <DialogTitle className="sr-only">{t("quickOpen.title")}</DialogTitle>
          <Command label={t("quickOpen.title")} shouldFilter={false} loop className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-border px-4">
              <Icons.FileSearch size={16} aria-hidden className="shrink-0 text-muted" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder={t("quickOpen.placeholder")}
                onKeyDownCapture={(event) => {
                  if (event.altKey && event.key === "Enter") {
                    const selected = event.currentTarget
                      .closest("[data-quick-open]")
                      ?.querySelector<HTMLElement>("[data-quick-open-file][aria-selected='true']")
                      ?.dataset.quickOpenFile;
                    if (selected && isMarkdownPath(selected)) {
                      event.preventDefault();
                      event.stopPropagation();
                      preview(selected);
                    }
                  }
                }}
                className="h-12 min-w-0 flex-1 bg-transparent text-lg text-fg outline-none placeholder:text-muted"
              />
            </div>
            <Command.List className="max-h-[min(60vh,28rem)] overflow-y-auto p-1">
              {!cwd ? (
                <p className="m-0 px-3 py-8 text-center text-base text-muted">{t("panel.noFolder")}</p>
              ) : files === null ? (
                <Command.Loading>
                  <p className="m-0 px-3 py-8 text-center text-base text-muted">{t("panel.loading")}</p>
                </Command.Loading>
              ) : (
                <Command.Empty className="px-3 py-8 text-center text-base text-muted">
                  {t("quickOpen.empty")}
                </Command.Empty>
              )}
              {shown.map((file) => {
                const nameStart = file.path.lastIndexOf("/") + 1;
                const name = file.path.slice(nameStart);
                const folder = file.path.slice(0, Math.max(0, nameStart - 1));
                const marked = new Set(file.indices);
                return (
                  <Command.Item
                    key={file.path}
                    value={file.path}
                    data-quick-open-file={file.path}
                    onSelect={() => choose(file.path)}
                    className={cn(
                      "flex min-h-8 cursor-default items-center gap-2 rounded-md px-3 py-1 text-base select-none",
                      "data-[selected=true]:bg-surface-3",
                    )}
                  >
                    <Icons.FileText size={14} aria-hidden className="shrink-0 text-muted" />
                    <span className="shrink-0 truncate">
                      {[...name].map((char, index) => {
                        const at = nameStart + index;
                        return marked.has(at) ? (
                          <b key={at} className="font-semibold text-accent">
                            {char}
                          </b>
                        ) : (
                          char
                        );
                      })}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-muted">{folder}</span>
                  </Command.Item>
                );
              })}
            </Command.List>
            <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-muted">
              <span className="flex items-center gap-1.5">
                <Kbd shortcut="Enter" /> {t("quickOpen.open")}
              </span>
              <span className="flex items-center gap-1.5">
                <Kbd shortcut="Alt+Enter" /> {t("quickOpen.preview")}
              </span>
            </div>
          </Command>
          <DialogDescription className="sr-only">{t("quickOpen.placeholder")}</DialogDescription>
        </DialogContent>
      )}
    </Dialog>
  );
}
