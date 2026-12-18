// Clean build files of one checkout (M14.17), after a confirmation that shows what it frees. The task.cleanBuild
// action and the project Disk use dialog open it.
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, Icons, t } from "@tessera/ui";
import { useEffect, useState } from "react";
import { notifications } from "../notify";
import { cleanBuildFiles, type DiskUsage, formatBytes, readDiskUsage } from "./client";

export function CleanBuildDialog({
  cwd,
  projectId,
  onClose,
  onCleaned,
}: {
  cwd: string;
  projectId: string | null;
  onClose: () => void;
  onCleaned?: () => void;
}) {
  const [usage, setUsage] = useState<DiskUsage | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void readDiskUsage(cwd, projectId)
      .then((result) => {
        if (active) setUsage(result);
      })
      .catch((cause: unknown) => {
        if (active) setFailed(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [cwd, projectId]);

  const clean = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const freed = await cleanBuildFiles(cwd, projectId);
      notifications().toastNow({ kind: "info", title: t("disk.cleaned", { size: formatBytes(freed) }) });
      onCleaned?.();
      onClose();
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent role="alertdialog" data-disk-confirm>
        <DialogTitle>
          {usage ? t("disk.confirmTitle", { size: formatBytes(usage.ignored) }) : t("disk.clean")}
        </DialogTitle>
        <DialogDescription>
          {busy && !usage ? t("disk.measuring") : usage ? t("disk.confirmBody", { folder: usage.root }) : failed}
        </DialogDescription>
        {failed && (
          <p role="alert" className="m-0 text-xs text-st-error">
            {failed}
          </p>
        )}
        {usage && <p className="m-0 text-xs text-muted">{t("disk.ignored", { size: formatBytes(usage.ignored) })}</p>}
        <DialogFooter>
          <Button autoFocus disabled={busy} onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button
            variant="danger"
            icon={Icons.Eraser}
            data-disk-confirm-clean
            disabled={busy || !usage || usage.ignored === 0}
            onClick={() => void clean()}
          >
            {t("disk.clean")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
