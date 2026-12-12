// Find in files (M14.9): the modern sidebar's search view. Searches the focused pane's folder with git grep (tracked
// files and untracked ones git does not ignore) as the user types; the matching lines show grouped by file, and a
// click opens the file at that line in the editor. Match case, whole word and regular expression toggle beside the box.
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  EmptyState,
  IconButton,
  Icons,
  Input,
  type LucideIcon,
  type StringKey,
  t,
} from "@tessera/ui";
import { useEffect, useMemo, useState } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { selectFocusedCwd } from "../store/selectors";
import { setMarkdownPreview } from "../store/uiSlice";
import { openInEditor } from "../terminal/open";
import { isMarkdownPath } from "../files/MarkdownPreview";
import {
  groupHits,
  joinPath,
  matcher,
  type SearchOptions,
  type SearchResult,
  replaceProject,
  searchProject,
} from "./client";

const DEBOUNCE_MS = 250;

const TOGGLES: { key: keyof SearchOptions; icon: LucideIcon; label: StringKey }[] = [
  { key: "caseSensitive", icon: Icons.CaseSensitive, label: "search.caseSensitive" },
  { key: "word", icon: Icons.WholeWord, label: "search.wholeWord" },
  { key: "regex", icon: Icons.Regex, label: "search.regex" },
];

export function SearchView() {
  const cwd = useAppSelector(selectFocusedCwd);
  const dispatch = useAppDispatch();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<SearchOptions>({ caseSensitive: false, word: false, regex: false });
  const [result, setResult] = useState<SearchResult | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [includeGlob, setIncludeGlob] = useState("");
  const [excludeGlob, setExcludeGlob] = useState("");
  const [replacement, setReplacement] = useState("");
  const [replacePending, setReplacePending] = useState(false);
  const [replaceStatus, setReplaceStatus] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    cwd: string;
    query: string;
    replacement: string;
    options: SearchOptions;
    includeGlob: string;
    excludeGlob: string;
    count: number;
  } | null>(null);

  useEffect(() => {
    setFailed(null);
    setReplaceStatus(null);
    if (!cwd || !query) {
      setResult(null);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      searchProject(cwd, query, options, includeGlob, excludeGlob)
        .then((found) => {
          if (!alive) return;
          setResult(found);
          setCollapsed(new Set());
        })
        .catch((cause: unknown) => {
          if (!alive) return;
          setResult(null);
          setFailed(cause instanceof Error ? cause.message : String(cause));
        });
    }, DEBOUNCE_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [cwd, query, options, includeGlob, excludeGlob]);

  const groups = useMemo(() => groupHits(result?.hits ?? []), [result]);
  const pattern = useMemo(() => matcher(query, options), [query, options]);
  const toggle = (key: keyof SearchOptions) => setOptions((current) => ({ ...current, [key]: !current[key] }));

  const previewReplace = async () => {
    if (!cwd || !query || options.regex || replacePending) return;
    setFailed(null);
    setReplaceStatus(null);
    setReplacePending(true);
    try {
      const count = await replaceProject(cwd, query, replacement, options, includeGlob, excludeGlob, true);
      if (count === 0) {
        setReplaceStatus(t("findInFiles.replaceNone"));
        return;
      }
      setConfirmation({
        cwd,
        query,
        replacement,
        options: { ...options },
        includeGlob,
        excludeGlob,
        count,
      });
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setReplacePending(false);
    }
  };

  const confirmReplace = async () => {
    if (!confirmation || replacePending) return;
    setReplacePending(true);
    setFailed(null);
    try {
      const count = await replaceProject(
        confirmation.cwd,
        confirmation.query,
        confirmation.replacement,
        confirmation.options,
        confirmation.includeGlob,
        confirmation.excludeGlob,
        false,
      );
      setReplaceStatus(t("findInFiles.replaceDone", { count }));
      setConfirmation(null);
      const found = await searchProject(
        confirmation.cwd,
        confirmation.query,
        confirmation.options,
        confirmation.includeGlob,
        confirmation.excludeGlob,
      );
      setResult(found);
      setCollapsed(new Set());
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : String(cause));
      setConfirmation(null);
    } finally {
      setReplacePending(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-side-panel="search">
      <div className="flex h-10 shrink-0 items-center gap-2 px-4">
        <h2 className="m-0 min-w-0 flex-1 truncate text-xs font-semibold tracking-wide text-muted uppercase">
          {t("findInFiles.title")}
        </h2>
        {cwd && (
          <span className="max-w-[50%] truncate text-xs text-muted" title={cwd}>
            {cwd.split(/[\\/]/).filter(Boolean).at(-1)}
          </span>
        )}
      </div>
      <div className="px-3 pb-2">
        <div className="flex items-center gap-0.5 rounded-md border border-border bg-surface px-2 focus-within:border-accent">
          <input
            data-project-search-input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("findInFiles.placeholder")}
            aria-label={t("findInFiles.placeholder")}
            spellCheck={false}
            className="h-8 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-muted"
          />
          {TOGGLES.map((entry) => (
            <IconButton
              key={entry.key}
              size="sm"
              icon={entry.icon}
              label={t(entry.label)}
              aria-pressed={options[entry.key]}
              data-search-toggle={entry.key}
              className={cn(options[entry.key] && "bg-accent/15 text-accent")}
              onClick={() => toggle(entry.key)}
            />
          ))}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Input
            data-search-include
            value={includeGlob}
            onChange={(event) => setIncludeGlob(event.target.value)}
            placeholder={t("findInFiles.include")}
            aria-label={t("findInFiles.include")}
            spellCheck={false}
          />
          <Input
            data-search-exclude
            value={excludeGlob}
            onChange={(event) => setExcludeGlob(event.target.value)}
            placeholder={t("findInFiles.exclude")}
            aria-label={t("findInFiles.exclude")}
            spellCheck={false}
          />
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Input
            data-search-replacement
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
            placeholder={t("findInFiles.replace")}
            aria-label={t("findInFiles.replace")}
            spellCheck={false}
          />
          <Button
            size="sm"
            data-search-replace-all
            disabled={!query || options.regex || replacePending}
            onClick={() => void previewReplace()}
          >
            {replacePending ? t("findInFiles.replacing") : t("findInFiles.replaceAll")}
          </Button>
        </div>
        {options.regex && <p className="m-0 mt-1 text-xs text-muted">{t("findInFiles.regexReplaceHint")}</p>}
        {result && (
          <p className="m-0 mt-2 text-xs text-muted" data-search-summary aria-live="polite">
            {result.hits.length === 0
              ? t("search.none")
              : t(result.truncated ? "findInFiles.summaryMore" : "findInFiles.summary", {
                  hits: result.hits.length,
                  files: groups.length,
                })}
          </p>
        )}
        {replaceStatus && (
          <p className="m-0 mt-2 text-xs text-muted" role="status">
            {replaceStatus}
          </p>
        )}
        {failed && <p className="m-0 mt-2 text-xs text-st-error">{failed}</p>}
      </div>
      {!cwd ? (
        <EmptyState className="flex-1" icon={Icons.Folder} message={t("panel.noFolder")} />
      ) : (
        <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto overscroll-contain px-2 pb-2" data-search-results>
          {groups.map((group) => {
            const closed = collapsed.has(group.path);
            const name = group.path.split("/").at(-1) ?? group.path;
            const folder = group.path.slice(0, group.path.length - name.length).replace(/\/$/, "");
            return (
              <li key={group.path} data-search-file={group.path}>
                <button
                  type="button"
                  aria-expanded={!closed}
                  className="flex w-full cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1 py-1 text-start text-sm text-fg hover:bg-surface-2"
                  onClick={() =>
                    setCollapsed((current) => {
                      const next = new Set(current);
                      if (!next.delete(group.path)) next.add(group.path);
                      return next;
                    })
                  }
                >
                  <Icons.ChevronRight
                    size={14}
                    aria-hidden
                    className={cn("shrink-0 text-muted transition-transform", !closed && "rotate-90")}
                  />
                  <Icons.FileText size={14} aria-hidden className="shrink-0 text-muted" />
                  <span className="shrink-0 truncate">{name}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted">{folder}</span>
                  <span className="shrink-0 rounded-full bg-surface-3 px-1.5 text-xs text-muted">
                    {group.hits.length}
                  </span>
                </button>
                {!closed && (
                  <ul className="m-0 list-none p-0">
                    {group.hits.map((hit) => (
                      <li key={`${hit.line}:${hit.column}`} className="flex items-center gap-1">
                        <button
                          type="button"
                          data-search-hit={`${hit.path}:${hit.line}`}
                          title={`${hit.path}:${hit.line}`}
                          className="flex min-w-0 flex-1 cursor-pointer items-baseline gap-2 rounded-md border-0 bg-transparent py-0.5 ps-7 pe-1 text-start hover:bg-surface-2"
                          onClick={() => openInEditor(joinPath(cwd, hit.path), hit.line, hit.column)}
                        >
                          <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg">
                            <Highlighted text={hit.text.trimStart()} pattern={pattern} />
                          </span>
                          <span className="shrink-0 text-xs text-muted tabular-nums">{hit.line}</span>
                        </button>
                        {isMarkdownPath(hit.path) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            data-search-preview={hit.path}
                            onClick={() => dispatch(setMarkdownPreview(joinPath(cwd, hit.path)))}
                          >
                            {t("markdown.preview")}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Dialog open={confirmation !== null} onOpenChange={(open) => !open && setConfirmation(null)}>
        <DialogContent data-search-replace-confirm>
          <DialogTitle>{t("findInFiles.replaceConfirmTitle")}</DialogTitle>
          <DialogDescription>
            {t("findInFiles.replaceConfirmBody", { count: confirmation?.count ?? 0 })}
          </DialogDescription>
          <DialogFooter>
            <Button variant="secondary" disabled={replacePending} onClick={() => setConfirmation(null)}>
              {t("button.cancel")}
            </Button>
            <Button data-search-confirm-replace disabled={replacePending} onClick={() => void confirmReplace()}>
              {replacePending ? t("findInFiles.replacing") : t("findInFiles.replaceAll")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The line with its first match marked. */
function Highlighted({ text, pattern }: { text: string; pattern: RegExp | null }) {
  const match = pattern?.exec(text);
  if (!match || match[0].length === 0) return <>{text}</>;
  const start = match.index;
  const end = start + match[0].length;
  return (
    <>
      {text.slice(0, start)}
      <mark className="rounded-sm bg-accent/25 text-fg">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}
