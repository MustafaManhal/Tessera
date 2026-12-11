// Disk use for a whole project (M14.17): each task worktree measured one at a time (closing stops it), each with
// its own Clean.
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, t } from "@tessera/ui";
import { useEffect, useMemo, useState } from "react";
import { useAppSelector } from "../store/hooks";
import type { TaskSummary } from "../projects/types";
import { CleanBuildDialog } from "./CleanBuildDialog";
import { type DiskUsage, formatBytes, readDiskUsage } from "./client";

type TaskDiskResult = { usage: DiskUsage } | { error: string };

export function ProjectDiskDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const project = useAppSelector((state) => state.projects.projects[projectId]);
  const allTasks = useAppSelector((state) => state.projects.tasks);
  const current = Object.values(allTasks).filter(
    (task): task is TaskSummary & { worktree_path: string } =>
      task.project_id === projectId && task.worktree_path !== null,
  );
  // Task summaries change often (agent state, ports); only a new or moved worktree restarts the measuring.
  const worktreesKey = current.map((task) => `${task.id}\u0000${task.worktree_path}`).join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the worktrees, not on every summary change.
  const tasks = useMemo(() => current, [worktreesKey]);
  const [results, setResults] = useState<Record<string, TaskDiskResult>>({});
  const [measuring, setMeasuring] = useState<string | null>(null);
  const [cleaningTask, setCleaningTask] = useState<TaskSummary | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      for (const task of tasks) {
        if (!active) return;
        const path = task.worktree_path;
        setMeasuring(task.id);
        try {
          const usage = await readDiskUsage(path, projectId);
          if (!active) return;
          setResults((current) => ({ ...current, [task.id]: { usage } }));
        } catch (cause) {
          if (!active) return;
          setResults((current) => ({
            ...current,
            [task.id]: { error: cause instanceof Error ? cause.message : String(cause) },
          }));
        }
      }
      if (active) setMeasuring(null);
    })();
    return () => {
      active = false;
    };
  }, [projectId, tasks]);

  if (!project) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[80vh] overflow-y-auto" data-project-disk>
        <DialogTitle>{t("disk.projectTitle", { name: project.name })}</DialogTitle>
        <DialogDescription>{t("disk.projectDescription")}</DialogDescription>
        <div className="flex flex-col gap-2">
          {tasks.length === 0 ? (
            <p className="m-0 text-sm text-muted">{t("disk.noWorktrees")}</p>
          ) : (
            tasks.map((task) => {
              const result = results[task.id];
              return (
                <section
                  key={task.id}
                  className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3"
                  data-project-disk-task={task.id}
                >
                  <div className="min-w-0 flex-1">
                    <p className="m-0 truncate text-sm font-medium">{task.name}</p>
                    <p className="m-0 truncate text-xs text-muted" title={task.worktree_path}>
                      {task.worktree_path}
                    </p>
                    {result && "usage" in result && (
                      <p className="m-0 mt-1 text-xs text-muted">
                        {t("disk.total", { size: formatBytes(result.usage.total) })} ·{" "}
                        {t("disk.ignored", { size: formatBytes(result.usage.ignored) })}
                      </p>
                    )}
                    {result && "error" in result && (
                      <p role="alert" className="m-0 mt-1 text-xs text-st-error">
                        {result.error}
                      </p>
                    )}
                    {measuring === task.id && <p className="m-0 mt-1 text-xs text-muted">{t("disk.measuring")}</p>}
                  </div>
                  {result && "usage" in result && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={result.usage.ignored === 0}
                      data-project-disk-clean={task.id}
                      onClick={() => setCleaningTask(task)}
                    >
                      {t("disk.clean")}
                    </Button>
                  )}
                </section>
              );
            })
          )}
        </div>
        <DialogFooter>
          <Button autoFocus onClick={onClose}>
            {measuring ? t("form.cancel") : t("form.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
      {cleaningTask?.worktree_path && (
        <CleanBuildDialog
          cwd={cleaningTask.worktree_path}
          projectId={projectId}
          onClose={() => setCleaningTask(null)}
          onCleaned={() => {
            const path = cleaningTask.worktree_path;
            if (!path) return;
            void readDiskUsage(path, projectId)
              .then((usage) => setResults((current) => ({ ...current, [cleaningTask.id]: { usage } })))
              .catch((cause: unknown) =>
                setResults((current) => ({
                  ...current,
                  [cleaningTask.id]: { error: cause instanceof Error ? cause.message : String(cause) },
                })),
              );
          }}
        />
      )}
    </Dialog>
  );
}
