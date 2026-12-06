// The details sidebar (modern layout), docked on the right of the panes: what the focused pane is working on. For a
// task: its name, project, branch, pull request, agent status and prompt; otherwise the folder. Then the editor button
// and the files changed in that folder, with Review for a task.
import { getPlatform, Icons, IconButton, type LucideIcon, t } from "@tessera/ui";
import type { ReactNode } from "react";
import { primaryShortcut } from "../actions/registry";
import { currentTaskId } from "../sidebar/taskTabs";
import { TaskAgentStatus } from "../sidebar/TaskAgentStatus";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { selectFocusedCwd } from "../store/selectors";
import { setDetailsOpen } from "../store/uiSlice";
import { openExternal } from "../terminal/open";
import { IdeButton } from "./IdeButton";
import { ChangesList } from "./SidePanel";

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
  const project = useAppSelector((state) => (task ? state.projects.projects[task.project_id] : undefined));
  const folder = cwd?.split(/[\\/]/).filter(Boolean).at(-1);
  // The sidebar already lists the changed files: not twice.
  const sidebarHasChanges = useAppSelector(
    (state) => state.ui.shell.sidebarView === "changes" && !state.layout.sidebar.hidden,
  );

  return (
    <aside
      aria-label={t("details.title")}
      data-details-panel
      className="flex w-72 max-w-[40%] shrink-0 flex-col border-s border-border bg-sidebar"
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
      {!sidebarHasChanges && (
        <>
          <div className="flex shrink-0 items-center px-4 pt-3 pb-1">
            <SectionTitle>{t("panel.changes")}</SectionTitle>
          </div>
          {cwd ? (
            <ChangesList key={cwd} cwd={cwd} />
          ) : (
            <p className="m-0 px-4 py-2 text-xs text-muted">{t("panel.noFolder")}</p>
          )}
        </>
      )}
    </aside>
  );
}
