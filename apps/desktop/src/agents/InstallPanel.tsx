// "Install" for an agent that is not on this computer: shows the exact command for this platform, a Copy button, and
// an Install button that runs it (output on failure). The install itself lives in `installs.ts`, so it keeps running and
// keeps showing "Installing…" when Settings closes or another agent is selected; the page rescans when it ends.
import { Button, Icons, t } from "@tessera/ui";
import { useState } from "react";
import { clearInstallFailure, startInstall, useInstall } from "./installs";
import type { AgentInfo } from "./types";

export function InstallPanel({ agent }: { agent: AgentInfo }) {
  const install = useInstall(agent.id);
  const running = install?.status === "running";
  const failure = install?.status === "failed" && install.action === "install" ? install.output : null;
  const [copied, setCopied] = useState(false);
  const command = agent.install_command;

  const run = () => {
    if (running) return;
    clearInstallFailure(agent.id);
    void startInstall({ id: agent.id, name: agent.name });
  };

  const copy = () => {
    if (!command) return;
    void navigator.clipboard
      .writeText(command)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  };

  return (
    <div data-install-panel className="flex flex-col gap-2 rounded-lg bg-surface-2 p-3 text-sm">
      <p>{t(command ? "agents.installIntro" : "agents.installHint", { name: agent.name })}</p>
      {command && (
        <div className="flex items-center gap-2">
          <code
            data-install-command
            className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md bg-surface px-2 py-1.5 font-mono text-xs"
          >
            {command}
          </code>
          <Button size="sm" variant="ghost" icon={copied ? Icons.Check : Icons.Copy} onClick={copy} data-copy-install>
            {t(copied ? "agents.copied" : "agents.copy")}
          </Button>
          <Button size="sm" icon={Icons.Download} loading={running} onClick={run} data-run-install>
            {t(running ? "agents.installing" : "agents.install")}
          </Button>
        </div>
      )}
      {failure && (
        <pre
          role="alert"
          data-install-failure
          className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-st-error-tint p-2 font-mono text-xs text-fg"
        >
          {failure}
        </pre>
      )}
    </div>
  );
}
