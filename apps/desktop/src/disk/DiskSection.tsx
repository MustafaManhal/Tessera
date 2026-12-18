// Disk use of the focused checkout (M14.17), in the details sidebar: measured on request (a big dependency folder
// takes a moment to walk), then Clean build files removes what git ignores, after a confirmation that says how much
// and what stays (environment files and the project's copied files).
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, Icons, t } from "@tessera/ui";
import { useState } from "react";
import { notifications } from "../notify";
import { cleanBuildFiles, type DiskUsage, formatBytes, readDiskUsage } from "./client";

export function DiskSection({ cwd, projectId }: { cwd: string; projectId: string | null }) {
  const [usage, setUsage] = useState<DiskUsage | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const measure = async () => {
    setBusy(true);
    setFailed(null);
    try {
      setUsage(await readDiskUsage(cwd, projectId));
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const clean = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      const freed = await cleanBuildFiles(cwd, projectId);
      notifications().toastNow({ kind: "info", title: t("disk.cleaned", { size: formatBytes(freed) }) });
      setUsage(await readDiskUsage(cwd, projectId));
    } catch (cause) {
      notifications().toastNow({
        kind: "error",
        title: t("disk.cleanFailed"),
        description: cause instanceof Error ? cause.message : String(cause),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-2 border-t border-border px-4 py-4" data-details-disk>
      <h3 className="m-0 text-[11px] font-semibold tracking-wide text-muted uppercase">{t("disk.title")}</h3>
      {usage ? (
        <>
          <p className="m-0 flex items-center gap-2 text-xs text-muted" data-disk-total>
            <Icons.HardDrive size={13} aria-hidden className="shrink-0" />
            {t("disk.total", { size: formatBytes(usage.total) })}
          </p>
          <p className="m-0 flex items-center gap-2 text-xs text-muted" data-disk-ignored>
            <Icons.Package size={13} aria-hidden className="shrink-0" />
            {t("disk.ignored", { size: formatBytes(usage.ignored) })}
          </p>
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              icon={Icons.Eraser}
              disabled={busy || usage.ignored === 0}
              data-disk-clean
              onClick={() => setConfirming(true)}
            >
              {t("disk.clean")}
            </Button>
            <Button size="sm" variant="ghost" icon={Icons.RefreshCw} disabled={busy} onClick={() => void measure()}>
              {t("disk.measureAgain")}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button size="sm" icon={Icons.HardDrive} disabled={busy} data-disk-measure onClick={() => void measure()}>
            {busy ? t("disk.measuring") : t("disk.measure")}
          </Button>
        </div>
      )}
      {failed && <p className="m-0 text-xs text-st-error">{failed}</p>}
      {confirming && usage && (
        <Dialog open onOpenChange={(open) => !open && setConfirming(false)}>
          <DialogContent hideClose role="alertdialog" data-disk-confirm>
            <DialogTitle>{t("disk.confirmTitle", { size: formatBytes(usage.ignored) })}</DialogTitle>
            <DialogDescription>{t("disk.confirmBody", { folder: usage.root })}</DialogDescription>
            <DialogFooter>
              <Button autoFocus onClick={() => setConfirming(false)}>
                {t("form.cancel")}
              </Button>
              <Button variant="danger" data-disk-confirm-clean onClick={() => void clean()}>
                {t("disk.clean")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
