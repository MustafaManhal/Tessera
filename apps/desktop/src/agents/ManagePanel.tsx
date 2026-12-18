// Repair and Uninstall for an agent on this computer, however it was installed (by Tessera or from a terminal). The
// backend works the commands out from where the binary lives (npm, Homebrew, uv, pipx, ...); the panel names the
// method, Repair runs the reinstall at once, and Uninstall first shows the exact command in a confirmation. Both run
// through `installs.ts`, so they keep going when Settings closes, and the page rescans when they end.
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, Icons, t } from "@tessera/ui";
import { useState } from "react";
import { clearInstallFailure, startInstall, useInstall } from "./installs";
import type { AgentInfo } from "./types";

function methodLabel(agent: AgentInfo): string {
  if (agent.install_method === "installer" || !agent.install_method) return t("agents.manage.viaInstaller");
  if (agent.install_method === "file") return t("agents.manage.viaFile");
  return t("agents.manage.via", { method: agent.install_method });
}

export function ManagePanel({ agent }: { agent: AgentInfo }) {
  const install = useInstall(agent.id);
  const running = install?.status === "running" ? install.action : null;
  const failure = install?.status === "failed" && install.action !== "install" ? install.output : null;
  const [confirming, setConfirming] = useState(false);

  const run = (action: "repair" | "uninstall") => {
    if (running) return;
    clearInstallFailure(agent.id);
    setConfirming(false);
    void startInstall({ id: agent.id, name: agent.name }, action);
  };

  return (
    <div data-manage-panel className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="me-auto text-muted" data-install-method={agent.install_method ?? ""}>
          {methodLabel(agent)}
        </span>
        <Button
          size="sm"
          icon={Icons.RotateCcw}
          loading={running === "repair"}
          disabled={!agent.repair_command || (running !== null && running !== "repair")}
          title={agent.repair_command ?? undefined}
          data-repair-agent
          onClick={() => run("repair")}
        >
          {t(running === "repair" ? "agents.repairing" : "agents.repair")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={Icons.Trash2}
          loading={running === "uninstall"}
          disabled={!agent.uninstall_command || (running !== null && running !== "uninstall")}
          data-uninstall-agent
          onClick={() => setConfirming(true)}
        >
          {t(running === "uninstall" ? "agents.uninstalling" : "agents.uninstall")}
        </Button>
      </div>
      <p className="text-xs text-muted">{t("agents.repairHint", { name: agent.name })}</p>
      {!agent.uninstall_command && (
        <p className="text-xs text-muted" data-uninstall-unknown>
          {t("agents.uninstallUnknown", { name: agent.name })}
        </p>
      )}
      {failure && (
        <pre
          role="alert"
          data-manage-failure
          className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-st-error-tint p-2 font-mono text-xs text-fg"
        >
          {failure}
        </pre>
      )}
      {confirming && agent.uninstall_command && (
        <Dialog open onOpenChange={(next) => !next && setConfirming(false)}>
          <DialogContent data-uninstall-dialog>
            <DialogTitle>{t("agents.uninstallTitle", { name: agent.name })}</DialogTitle>
            <DialogDescription>{t("agents.uninstallBody", { name: agent.name })}</DialogDescription>
            <code
              data-uninstall-command
              className="block overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-surface-2 px-2 py-1.5 font-mono text-xs"
            >
              {agent.uninstall_command}
            </code>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                {t("agents.uninstallNo")}
              </Button>
              <Button variant="danger" icon={Icons.Trash2} onClick={() => run("uninstall")} data-uninstall-confirm>
                {t("agents.uninstallYes")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
