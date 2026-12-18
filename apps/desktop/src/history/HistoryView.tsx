// The History view (modern sidebar): the commits of the focused pane's checkout, newest first, on a timeline. At the
// top the branch, how far it is ahead of or behind its upstream, and links to the repository's web page (GitHub,
// GitLab, Bitbucket). A commit opens in place: its whole message, the files it changed (a click opens one in the
// editor), its id to copy, and its page on the remote. More commits load at the foot of the list.
import { Button, cn, EmptyState, IconButton, Icons, t } from "@tessera/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAppSelector } from "../store/hooks";
import { selectFocusedCwd } from "../store/selectors";
import { notifications } from "../notify";
import { openExternal } from "../terminal/open";
import { CommitDiffDialog } from "./CommitDiffDialog";
import {
  commitWeb,
  type HistoryCommit,
  type HistoryDetail,
  readCommit,
  readHistory,
  readRepo,
  type RepoSummary,
} from "./client";

const PAGE = 50;
/** How often the open view looks for new commits (a commit by the agent, a pull). */
const POLL_MS = 5000;

function errorCode(cause: unknown): string {
  return typeof cause === "object" && cause && "code" in cause ? String(cause.code) : "";
}

export function timeAgo(seconds: number, now = Date.now() / 1000): string {
  const age = Math.max(0, now - seconds);
  if (age < 60) return t("inbox.timeAgo.now");
  if (age < 3600) return t("inbox.timeAgo.minutes", { count: Math.floor(age / 60) });
  if (age < 86400) return t("inbox.timeAgo.hours", { count: Math.floor(age / 3600) });
  if (age < 86400 * 30) return t("inbox.timeAgo.days", { count: Math.floor(age / 86400) });
  return new Date(seconds * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** A ref chip: the checked-out branch, a remote branch or a tag. */
function RefChip({ name }: { name: string }) {
  const head = name.startsWith("HEAD -> ");
  const tag = name.startsWith("tag: ");
  const label = head ? name.slice(8) : tag ? name.slice(5) : name;
  const Icon = tag ? Icons.Tag : Icons.GitBranch;
  return (
    <span
      className={cn(
        "inline-flex max-w-32 items-center gap-1 rounded-sm border px-1 text-[10px] leading-4",
        head ? "border-accent-ink/50 text-accent-ink" : "border-border text-muted",
      )}
      title={name}
      data-history-ref={label}
    >
      <Icon size={10} aria-hidden className="shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

function RepoCard({ repo }: { repo: RepoSummary }) {
  const synced = repo.upstream !== null && repo.ahead === 0 && repo.behind === 0;
  return (
    <section className="flex shrink-0 flex-col gap-2 border-b border-border px-4 pb-3" data-history-repo>
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <Icons.GitBranch size={14} aria-hidden className="shrink-0 text-muted" />
        <span className="min-w-0 truncate font-mono font-semibold" data-history-branch>
          {repo.branch ?? t("worktrees.existing.detached")}
        </span>
        <span className="ms-auto flex shrink-0 items-center gap-1.5 text-xs text-muted tabular-nums">
          {repo.upstream === null ? (
            <span title={t("history.notPublishedHint")}>{t("history.notPublished")}</span>
          ) : synced ? (
            <span className="flex items-center gap-1" title={repo.upstream}>
              <Icons.Check size={12} aria-hidden className="text-st-done" />
              {t("history.upToDate")}
            </span>
          ) : (
            <>
              {repo.ahead > 0 && (
                <span className="flex items-center" title={t("history.aheadHint", { count: repo.ahead })}>
                  <Icons.ArrowUp size={12} aria-hidden />
                  {repo.ahead}
                </span>
              )}
              {repo.behind > 0 && (
                <span className="flex items-center" title={t("history.behindHint", { count: repo.behind })}>
                  <Icons.ArrowDown size={12} aria-hidden />
                  {repo.behind}
                </span>
              )}
            </>
          )}
        </span>
      </div>
      {repo.web && (
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="sm"
            variant="secondary"
            icon={Icons.ExternalLink}
            title={repo.web}
            data-history-web
            onClick={() => void openExternal(repo.web as string)}
          >
            <span className="max-w-40 truncate">{repo.slug}</span>
          </Button>
          {repo.host === "GitHub" && (
            <>
              <IconButton
                size="sm"
                icon={Icons.GitPullRequest}
                label={t("history.pulls", { host: repo.host })}
                onClick={() => void openExternal(`${repo.web}/pulls`)}
              />
              <IconButton
                size="sm"
                icon={Icons.CircleDot}
                label={t("history.issues", { host: repo.host })}
                onClick={() => void openExternal(`${repo.web}/issues`)}
              />
              <IconButton
                size="sm"
                icon={Icons.Play}
                label={t("history.actions", { host: repo.host })}
                onClick={() => void openExternal(`${repo.web}/actions`)}
              />
            </>
          )}
        </div>
      )}
    </section>
  );
}

function CommitDetail({ cwd, commit, web }: { cwd: string; commit: HistoryCommit; web: string | null }) {
  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [diffIndex, setDiffIndex] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    readCommit(cwd, commit.hash)
      .then((value) => {
        if (alive) setDetail(value);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [cwd, commit.hash]);
  const body = detail?.message.split("\n").slice(1).join("\n").trim() ?? "";
  const root = cwd.replace(/[\\/]+$/, "");
  return (
    <div className="flex flex-col gap-2 pb-3 ps-7 pe-3 text-xs" data-history-detail={commit.short}>
      {body && <p className="m-0 max-h-40 overflow-auto whitespace-pre-wrap text-muted">{body}</p>}
      <p className="m-0 text-muted">
        {commit.author} · {new Date(commit.time * 1000).toLocaleString()}
        {detail?.committer && ` · ${t("history.committedBy", { name: detail.committer })}`}
      </p>
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          variant="ghost"
          icon={Icons.Copy}
          onClick={() =>
            void navigator.clipboard
              .writeText(commit.hash)
              .then(() => notifications().toastNow({ kind: "info", title: t("history.copied") }))
              .catch(() => {})
          }
        >
          {commit.short}
        </Button>
        {web && (
          <Button
            size="sm"
            variant="ghost"
            icon={Icons.ExternalLink}
            onClick={() => void openExternal(commitWeb(web, commit.hash))}
          >
            {t("history.openCommit")}
          </Button>
        )}
      </div>
      {failed ? (
        <p className="m-0 text-st-error">{t("history.detailFailed")}</p>
      ) : !detail ? (
        <p className="m-0 text-muted">{t("panel.loading")}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0" aria-label={t("history.files")}>
          {detail.files.map((file, index) => (
            <li key={`${file.old_path ?? ""}>${file.path}`}>
              <button
                type="button"
                title={file.old_path ? `${file.old_path} → ${file.path}` : file.path}
                data-history-file={file.path}
                onClick={() => setDiffIndex(index)}
                className="flex w-full cursor-pointer items-center gap-2 rounded-sm border-0 bg-transparent px-1 py-0.5 text-start text-xs text-fg hover:bg-surface-2"
              >
                <span
                  aria-hidden
                  className={cn(
                    "w-3 shrink-0 text-center font-mono",
                    file.status === "A" ? "text-st-done" : file.status === "D" ? "text-st-error" : "text-st-needs",
                  )}
                >
                  {file.status}
                </span>
                <span className="min-w-0 flex-1 truncate">{file.path.split("/").at(-1)}</span>
                <span className="max-w-[40%] shrink truncate text-[10px] text-muted">
                  {file.path.split("/").slice(0, -1).join("/")}
                </span>
                {file.added !== null && (
                  <span className="shrink-0 text-[10px] tabular-nums">
                    <span className="text-st-done">+{file.added}</span>{" "}
                    <span className="text-st-error">−{file.deleted ?? 0}</span>
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {detail && diffIndex !== null && (
        <CommitDiffDialog
          target={{
            cwd: root,
            hash: commit.hash,
            short: commit.short,
            subject: commit.subject,
            files: detail.files,
            index: diffIndex,
            parents: commit.parents,
          }}
          onIndex={setDiffIndex}
          onClose={() => setDiffIndex(null)}
        />
      )}
    </div>
  );
}

function CommitRow({
  cwd,
  commit,
  open,
  last,
  web,
  onToggle,
}: {
  cwd: string;
  commit: HistoryCommit;
  open: boolean;
  last: boolean;
  web: string | null;
  onToggle: () => void;
}) {
  const merge = commit.parents.length > 1;
  return (
    <li className="relative" data-history-commit={commit.short}>
      {/* The timeline: a line through every commit's dot. */}
      <span
        aria-hidden
        className={cn("absolute start-[calc(0.75rem+4.5px)] top-0 w-px bg-border", last ? "h-3" : "bottom-0")}
      />
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          "relative flex w-full cursor-pointer items-start gap-2 border-0 bg-transparent py-1.5 ps-3 pe-3 text-start text-fg hover:bg-surface-2",
          open && "bg-surface-2",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "mt-1 size-2.5 shrink-0 rounded-full border-2",
            commit.unpushed ? "border-accent-ink bg-sidebar" : "border-muted bg-muted",
            merge && "bg-sidebar",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-xs font-medium" title={commit.subject}>
            {commit.subject}
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted">
            <span className="truncate">{commit.author}</span>
            <span aria-hidden>·</span>
            <span className="shrink-0">{timeAgo(commit.time)}</span>
            {commit.unpushed && (
              <span className="flex shrink-0 items-center text-accent-ink" title={t("history.unpushed")}>
                <Icons.CloudUpload size={11} aria-label={t("history.unpushed")} />
              </span>
            )}
            {commit.refs.map((name) => (
              <RefChip key={name} name={name} />
            ))}
          </span>
        </span>
      </button>
      {open && <CommitDetail cwd={cwd} commit={commit} web={web} />}
    </li>
  );
}

/** The history of `cwd`'s checkout. */
export function HistoryList({ cwd }: { cwd: string }) {
  const [commits, setCommits] = useState<HistoryCommit[] | null>(null);
  const [more, setMore] = useState(false);
  const [repo, setRepo] = useState<RepoSummary | null>(null);
  const [state, setState] = useState<"ok" | "notRepo" | "failed">("ok");
  const [loadingMore, setLoadingMore] = useState(false);
  const [openHash, setOpenHash] = useState<string | null>(null);
  const top = useRef<string>("");

  const refresh = useCallback(async () => {
    try {
      const [page, summary] = await Promise.all([readHistory(cwd, 0, PAGE), readRepo(cwd).catch(() => null)]);
      setRepo(summary);
      setState("ok");
      // Only a new head (a commit, a pull, a switch) or a push replaces the list, so a long scroll stays put.
      const key = `${page.commits[0]?.hash ?? ""}:${page.commits.filter((c) => c.unpushed).length}`;
      if (key !== top.current) {
        top.current = key;
        setCommits(page.commits);
        setMore(page.more);
      }
    } catch (cause) {
      setState(errorCode(cause) === "git.not_a_repo" ? "notRepo" : "failed");
    }
  }, [cwd]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const loadMore = async () => {
    if (!commits) return;
    setLoadingMore(true);
    try {
      const page = await readHistory(cwd, commits.length, PAGE);
      setCommits([...commits, ...page.commits]);
      setMore(page.more);
    } catch {
      setState("failed");
    } finally {
      setLoadingMore(false);
    }
  };

  if (state === "notRepo") {
    return <EmptyState className="flex-1" icon={Icons.GitBranch} message={t("history.notARepo")} />;
  }
  if (state === "failed" && !commits) {
    return <EmptyState className="flex-1" icon={Icons.TriangleAlert} message={t("history.failed")} />;
  }
  if (!commits) return <p className="m-0 px-4 py-2 text-sm text-muted">{t("panel.loading")}</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {repo && <RepoCard repo={repo} />}
      {commits.length === 0 ? (
        <EmptyState className="flex-1" icon={Icons.GitCommitVertical} message={t("history.empty")} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto py-1">
          <ul className="m-0 list-none p-0" aria-label={t("history.title")} data-history-list>
            {commits.map((commit, index) => (
              <CommitRow
                key={commit.hash}
                cwd={cwd}
                commit={commit}
                web={repo?.web ?? null}
                last={index === commits.length - 1 && !more}
                open={openHash === commit.hash}
                onToggle={() => setOpenHash((current) => (current === commit.hash ? null : commit.hash))}
              />
            ))}
          </ul>
          {more && (
            <div className="px-3 py-2">
              <Button
                size="sm"
                variant="ghost"
                className="w-full"
                disabled={loadingMore}
                data-history-more
                onClick={() => void loadMore()}
              >
                {loadingMore ? t("panel.loading") : t("history.more")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The sidebar view: a header with the folder's name and refresh, then the history. */
export function HistoryView() {
  const cwd = useAppSelector(selectFocusedCwd);
  const folder = cwd?.split(/[\\/]/).filter(Boolean).at(-1);
  const [generation, setGeneration] = useState(0);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-side-panel="history">
      <div className="flex h-10 shrink-0 items-center gap-2 ps-4 pe-2">
        <h2 className="m-0 min-w-0 flex-1 truncate text-xs font-semibold tracking-wide text-muted uppercase">
          {t("history.title")}
        </h2>
        {folder && (
          <span className="max-w-[50%] truncate text-xs text-muted" title={cwd ?? undefined}>
            {folder}
          </span>
        )}
        <IconButton
          size="sm"
          icon={Icons.RefreshCw}
          label={t("history.refresh")}
          disabled={!cwd}
          onClick={() => setGeneration((n) => n + 1)}
        />
      </div>
      {cwd ? (
        <HistoryList key={`${cwd}:${generation}`} cwd={cwd} />
      ) : (
        <EmptyState className="flex-1" icon={Icons.Folder} message={t("panel.noFolder")} />
      )}
    </div>
  );
}
