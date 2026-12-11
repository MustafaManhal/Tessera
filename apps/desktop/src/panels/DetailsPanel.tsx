// The details sidebar (modern layout), docked on the right of the panes: the things to see first about what the focused
// pane is working on. For a task: its name, project, branch, pull request, agent status and prompt; otherwise the
// folder. Then git at a glance (branch, push and pull counts, how many files changed, the last commit, the repository's
// web page) with one-click doors to the full views: Review changes, the Changes and History views on the left, the
// editor. Lists live in the left sidebar's views; this panel only summarizes them, so nothing shows twice.
import { Button, getPlatform, Icons, IconButton, StatusPill, type LucideIcon, t } from "@tessera/ui";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { readHistory, readRepo, type HistoryCommit, type RepoSummary } from "../history/client";
import { timeAgo } from "../history/HistoryView";
import { reviewVisibility, toggleReview } from "../review/model";
import { showSidebarView } from "../shell/sidebarViews";
import { primaryShortcut } from "../actions/registry";
import { currentTaskId } from "../sidebar/taskTabs";
import { TaskAgentStatus } from "../sidebar/TaskAgentStatus";
import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import { selectFocusedCwd } from "../store/selectors";
import { setDetailsOpen } from "../store/uiSlice";
import { openExternal } from "../terminal/open";
import { IdeButton } from "./IdeButton";
import { PortsSection } from "../ports/PortsSection";
import { DiskSection } from "../disk/DiskSection";
import { projectForFolder } from "../disk/client";
import { claudeTeamMembers, type ClaudeTeamMember } from "../agents/claudeTeams";

function Fact({ icon: Icon, children, title }: { icon: LucideIcon; children: ReactNode; title?: string }) {
  return (
    <p className="m-0 flex min-w-0 items-center gap-2 text-xs text-muted" title={title}>
      <Icon size={13} aria-hidden className="shrink-0" />
      <span className="min-w-0 truncate">{children}</span>
    </p>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="m-0 text-[11px] font-semibold tracking-wide text-muted uppercase">{children}</h3>;
}

export function DetailsPanel() {
  const dispatch = useAppDispatch();
  const platform = getPlatform();
  const cwd = useAppSelector(selectFocusedCwd);
  const task = useAppSelector((state) => {
    const id = currentTaskId(state);
    return id ? state.projects.tasks[id] : undefined;
  });
  const claudeSession = useAppSelector((state) =>
    task
      ? Object.values(state.agentSessions.sessions).find(
          (session) =>
            session.task_id === task.id && session.agent_id === "claude" && Boolean(session.external_session_id),
        )
      : undefined,
  );
  const project = useAppSelector((state) => (task ? state.projects.projects[task.project_id] : undefined));
  const projects = useAppSelector((state) => state.projects.projects);
  const diskProject = task
    ? project
    : cwd
      ? projectForFolder(cwd, Object.values(projects), platform === "windows")
      : undefined;
  const folder = cwd?.split(/[\\/]/).filter(Boolean).at(-1);

  return (
    <aside
      aria-label={t("details.title")}
      data-details-panel
      className="flex w-72 max-w-[40%] shrink-0 flex-col overflow-y-auto border-s border-border bg-sidebar"
    >
      <div className="flex h-10 shrink-0 items-center gap-2 ps-4 pe-2">
        <h2 className="m-0 min-w-0 flex-1 truncate text-xs font-semibold tracking-wide text-muted uppercase">
          {t("details.title")}
        </h2>
        <IconButton
          size="sm"
          icon={Icons.X}
          label={t("details.close")}
          shortcut={primaryShortcut("view.details", platform)}
          onClick={() => dispatch(setDetailsOpen(false))}
        />
      </div>
      <section className="flex shrink-0 flex-col gap-2 border-b border-border px-4 pb-4" data-details-subject>
        {task ? (
          <>
            <SectionTitle>{t("details.task")}</SectionTitle>
            <p className="m-0 text-sm font-semibold break-words" data-details-task>
              {task.name}
            </p>
            {project && <Fact icon={Icons.Layers}>{project.name}</Fact>}
            <Fact icon={Icons.GitBranch} title={`${task.branch} ← ${task.base_branch}`}>
              {task.branch}
              {task.base_branch !== task.branch && <span className="text-muted/70"> ← {task.base_branch}</span>}
            </Fact>
            {task.pr_url && (
              <button
                type="button"
                data-details-pr
                className="flex cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-start text-xs text-accent-ink hover:underline"
                onClick={() => void openExternal(task.pr_url as string)}
              >
                <Icons.GitPullRequest size={13} aria-hidden className="shrink-0" />
                {t("details.pr", { number: task.pr_number ?? "" })}
              </button>
            )}
            <TaskAgentStatus taskId={task.id} />
            {claudeSession?.external_session_id && (
              <ClaudeTeamRoster key={claudeSession.external_session_id} sessionId={claudeSession.external_session_id} />
            )}
            {task.prompt && (
              <p className="m-0 line-clamp-4 text-xs text-muted" title={task.prompt}>
                {task.prompt}
              </p>
            )}
          </>
        ) : (
          <>
            <SectionTitle>{t("details.folder")}</SectionTitle>
            {cwd ? (
              <>
                <p className="m-0 truncate text-sm font-semibold">{folder}</p>
                <Fact icon={Icons.Folder} title={cwd}>
                  {cwd}
                </Fact>
              </>
            ) : (
              <p className="m-0 text-xs text-muted">{t("panel.noFolder")}</p>
            )}
          </>
        )}
        {cwd && (
          <div className="pt-1">
            <IdeButton />
          </div>
        )}
      </section>
      {cwd && <GitGlance key={`git:${cwd}`} cwd={cwd} hasTask={Boolean(task)} />}
      <PortsSection taskPorts={task?.ports ?? []} />
      {cwd && <DiskSection key={`disk:${cwd}`} cwd={cwd} projectId={diskProject?.id ?? null} />}
    </aside>
  );
}

function ClaudeTeamRoster({ sessionId }: { sessionId: string }) {
  const [members, setMembers] = useState<ClaudeTeamMember[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const roster = await claudeTeamMembers(sessionId);
        if (alive) {
          setMembers(roster);
          setFailure(null);
        }
      } catch (cause) {
        if (alive) setFailure(cause instanceof Error ? cause.message : String(cause));
      }
    };
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [sessionId]);
  if (!members && !failure) return null;
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-3" data-claude-team>
      <SectionTitle>{t("details.claudeTeam")}</SectionTitle>
      {failure ? (
        <p role="alert" className="m-0 text-xs text-st-error">
          {t("details.claudeTeamReadError", { error: failure })}
        </p>
      ) : members?.length ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {members.map((member) => (
            <li
              key={member.agentId}
              className="flex min-w-0 items-center gap-2 text-xs"
              data-claude-team-member={member.name}
            >
              <span className="min-w-0 flex-1 truncate">{member.name}</span>
              <StatusPill status="off" label={t("details.claudeTeamPresent")} />
              <span className="shrink-0 text-muted">
                {member.agentType === "team-lead" ? t("details.claudeTeamLead") : t("details.claudeTeammate")}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-xs text-muted">{t("details.claudeTeamEmpty")}</p>
      )}
    </section>
  );
}

/** How often the summary looks again while it shows (an agent keeps changing files and committing). */
const GLANCE_MS = 4000;

/** Git at a glance for `cwd`: branch and sync, changed files, the last commit, and doors to the full views. */
function GitGlance({ cwd, hasTask }: { cwd: string; hasTask: boolean }) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const [repo, setRepo] = useState<RepoSummary | null>(null);
  const [last, setLast] = useState<HistoryCommit | null>(null);
  const [notRepo, setNotRepo] = useState(false);
  const reviewOpen = useSyncExternalStore(reviewVisibility.subscribe, reviewVisibility.get);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [summary, page] = await Promise.all([readRepo(cwd), readHistory(cwd, 0, 1)]);
        if (!alive) return;
        setRepo(summary);
        setLast(page.commits[0] ?? null);
        setNotRepo(false);
      } catch {
        if (alive) setNotRepo(true);
      }
    };
    void load();
    const timer = setInterval(() => void load(), GLANCE_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [cwd]);
  if (notRepo) return null;
  if (!repo) return <p className="m-0 px-4 py-3 text-xs text-muted">{t("panel.loading")}</p>;
  const show = (view: "changes" | "history") => showSidebarView(view, store.getState(), dispatch);
  return (
    <section className="flex flex-col gap-2 px-4 py-4" data-details-git>
      <SectionTitle>{t("details.git")}</SectionTitle>
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <Icons.GitBranch size={13} aria-hidden className="shrink-0 text-muted" />
        <span className="min-w-0 truncate font-mono">{repo.branch ?? t("worktrees.existing.detached")}</span>
        <span className="ms-auto flex shrink-0 items-center gap-1.5 text-muted tabular-nums">
          {repo.upstream === null ? (
            t("history.notPublished")
          ) : repo.ahead === 0 && repo.behind === 0 ? (
            <Icons.Check size={12} aria-label={t("history.upToDate")} className="text-st-done" />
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
      <button
        type="button"
        data-details-changes
        onClick={() => show("changes")}
        className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-start text-xs text-fg hover:border-border-strong"
      >
        <Icons.GitCompare size={14} aria-hidden className={repo.changed > 0 ? "text-st-needs" : "text-muted"} />
        <span className="min-w-0 flex-1 truncate">
          {repo.changed > 0 ? t("details.changed", { count: repo.changed }) : t("details.clean")}
        </span>
        <Icons.ChevronRight size={12} aria-hidden className="shrink-0 text-muted" />
      </button>
      {last && (
        <button
          type="button"
          data-details-last-commit
          title={t("details.allCommits")}
          onClick={() => show("history")}
          className="flex cursor-pointer flex-col gap-0.5 rounded-md border border-border bg-surface px-3 py-2 text-start text-xs text-fg hover:border-border-strong"
        >
          <span className="flex items-center gap-1.5 text-[11px] text-muted">
            <Icons.GitCommitVertical size={12} aria-hidden />
            {t("details.lastCommit")} · {timeAgo(last.time)}
            {last.unpushed && (
              <Icons.CloudUpload size={11} aria-label={t("history.unpushed")} className="text-accent-ink" />
            )}
          </span>
          <span className="line-clamp-2 break-words">{last.subject}</span>
        </button>
      )}
      <div className="flex flex-wrap gap-1 pt-1">
        {hasTask && (
          <Button
            size="sm"
            variant={reviewOpen ? "secondary" : "primary"}
            icon={Icons.FileDiff}
            aria-pressed={reviewOpen}
            data-details-review
            onClick={toggleReview}
          >
            {t("details.review")}
          </Button>
        )}
        {repo.web && (
          <Button
            size="sm"
            variant="ghost"
            icon={Icons.ExternalLink}
            title={repo.web}
            onClick={() => void openExternal(repo.web as string)}
          >
            {repo.host}
          </Button>
        )}
      </div>
    </section>
  );
}
