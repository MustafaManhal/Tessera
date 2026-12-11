// A commit's changes in the diff viewer (M14.10): a file the History view lists opens here, compared with the commit's
// first parent, side by side or unified. Alt+Up and Alt+Down (or the arrows in the header) step through the commit's
// files; the editor button opens the file as it is now.
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Icons,
  Select,
  t,
} from "@tessera/ui";
import { lazy, Suspense, useEffect, useState } from "react";
import { openInEditor } from "../terminal/open";
import { type CommitFileDiff, type HistoryFile, readCommitFileDiff } from "./client";

const DiffView = lazy(() => import("../review/DiffView").then((module) => ({ default: module.DiffView })));

export interface CommitDiffTarget {
  cwd: string;
  hash: string;
  short: string;
  subject: string;
  files: HistoryFile[];
  index: number;
  parents: string[];
}

export function CommitDiffDialog({
  target,
  onIndex,
  onClose,
}: {
  target: CommitDiffTarget;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const file = target.files[target.index];
  const [diff, setDiff] = useState<CommitFileDiff | null>(null);
  const [failed, setFailed] = useState(false);
  const [unified, setUnified] = useState(false);
  const [parentChoice, setParentChoice] = useState<{ hash: string; index: number }>({ hash: target.hash, index: 1 });
  const parentIndex = parentChoice.hash === target.hash ? parentChoice.index : 1;

  useEffect(() => {
    if (!file) return;
    setDiff(null);
    setFailed(false);
    let alive = true;
    readCommitFileDiff(target.cwd, target.hash, file, parentIndex)
      .then((value) => alive && setDiff(value))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [target.cwd, target.hash, file, parentIndex]);

  if (!file) return null;
  const count = target.files.length;
  const step = (by: number) => onIndex((target.index + by + count) % count);
  const root = target.cwd.replace(/[\\/]+$/, "");

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        data-commit-diff={file.path}
        data-commit-parent={parentIndex}
        className="h-[85vh] max-w-[min(90vw,72rem)] gap-0 overflow-hidden p-0"
        // The dialog itself takes the focus, not its first button, whose tooltip would then catch the first Escape.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        onKeyDown={(event) => {
          if (!event.altKey || count < 2) return;
          if (event.key === "ArrowDown") step(1);
          else if (event.key === "ArrowUp") step(-1);
          else return;
          event.preventDefault();
        }}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border py-2 ps-4 pe-12">
          <span
            aria-hidden
            className={cn(
              "w-3 shrink-0 text-center font-mono text-xs",
              file.status === "A" ? "text-st-done" : file.status === "D" ? "text-st-error" : "text-st-needs",
            )}
          >
            {file.status}
          </span>
          <DialogTitle className="m-0 min-w-0 flex-1 truncate text-sm font-semibold" title={file.path}>
            {file.old_path ? `${file.old_path} → ${file.path}` : file.path}
          </DialogTitle>
          <span className="max-w-[30%] shrink truncate text-xs text-muted" title={target.subject}>
            {target.short} · {target.subject}
          </span>
          {target.parents.length > 1 && (
            <Select
              aria-label={t("history.compareWith")}
              data-compare-with
              value={String(parentIndex)}
              onValueChange={(value) => setParentChoice({ hash: target.hash, index: Number(value) })}
              options={[
                { value: "1", label: t("history.parentOne") },
                { value: "2", label: t("history.parentTwo") },
              ]}
              className="w-32"
            />
          )}
          {count > 1 && (
            <>
              <IconButton size="sm" icon={Icons.ChevronUp} label={t("history.previousFile")} onClick={() => step(-1)} />
              <span className="text-xs text-muted tabular-nums" data-commit-diff-position>
                {target.index + 1}/{count}
              </span>
              <IconButton size="sm" icon={Icons.ChevronDown} label={t("history.nextFile")} onClick={() => step(1)} />
            </>
          )}
          <IconButton
            size="sm"
            icon={unified ? Icons.Rows2 : Icons.Columns2}
            label={unified ? t("review.unified") : t("review.split")}
            aria-pressed={unified}
            onClick={() => setUnified((value) => !value)}
          />
          <Button
            size="sm"
            variant="ghost"
            icon={Icons.SquarePen}
            disabled={file.status === "D"}
            onClick={() => openInEditor(`${root}/${file.path}`, 1)}
          >
            {t("review.editor")}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden" data-commit-diff-body>
          {failed ? (
            <p className="m-0 p-4 text-sm text-st-error">{t("history.detailFailed")}</p>
          ) : !diff ? (
            <p className="m-0 p-4 text-sm text-muted">{t("panel.loading")}</p>
          ) : diff.binary ? (
            <p className="m-0 p-4 text-sm text-muted">{t("review.binary")}</p>
          ) : diff.too_large ? (
            <p className="m-0 p-4 text-sm text-muted">{t("review.large")}</p>
          ) : (
            <Suspense fallback={<p className="m-0 p-4 text-sm text-muted">{t("panel.loading")}</p>}>
              <DiffView
                path={file.path}
                base={diff.base_text ?? ""}
                head={diff.head_text ?? ""}
                unified={unified}
                ignoreWhitespace={false}
              />
            </Suspense>
          )}
        </div>
        <DialogDescription className="sr-only">{target.subject}</DialogDescription>
      </DialogContent>
    </Dialog>
  );
}
