// The ports panel (M14.11), in the details sidebar: the ports the focused task's servers listen on first, then the
// other ports this user's programs listen on (folded). Each opens in the browser, copies its address, or stops its
// program (a second click confirms). Refreshed every few seconds while it shows.
import { Button, cn, IconButton, Icons, t } from "@tessera/ui";
import { useCallback, useEffect, useState } from "react";
import { notifications } from "../notify";
import { openExternal } from "../terminal/open";
import { openBrowserPane } from "../browser/open";
import { useAppDispatch } from "../store/hooks";
import { listPorts, type PortListener, portUrl, splitPorts, stopPort } from "./client";

const REFRESH_MS = 5000;

export function PortsSection({ taskPorts }: { taskPorts: readonly number[] }) {
  const [listeners, setListeners] = useState<PortListener[] | null>(null);
  const [showOther, setShowOther] = useState(false);
  const load = useCallback(async () => {
    try {
      setListeners(await listPorts());
    } catch {
      setListeners([]);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  if (!listeners) return null;
  const { mine, other } = splitPorts(listeners, taskPorts);

  return (
    <section className="flex flex-col gap-1.5 border-t border-border px-4 py-4" data-details-ports id="details-ports">
      <h3 className="m-0 text-[11px] font-semibold tracking-wide text-muted uppercase">{t("ports.title")}</h3>
      {mine.length === 0 && other.length === 0 && <p className="m-0 text-xs text-muted">{t("ports.none")}</p>}
      {mine.length === 0 && other.length > 0 && taskPorts.length === 0 && (
        <p className="m-0 text-xs text-muted">{t("ports.noneHere")}</p>
      )}
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        {mine.map((listener) => (
          <PortRow key={`${listener.port}:${listener.pid}`} listener={listener} onStopped={load} />
        ))}
      </ul>
      {other.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showOther}
            data-ports-other
            className="flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-start text-xs text-muted hover:text-fg"
            onClick={() => setShowOther((value) => !value)}
          >
            <Icons.ChevronRight
              size={12}
              aria-hidden
              className={cn("shrink-0 transition-transform", showOther && "rotate-90")}
            />
            {t("ports.other", { count: other.length })}
          </button>
          {showOther && (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {other.map((listener) => (
                <PortRow key={`${listener.port}:${listener.pid}`} listener={listener} onStopped={load} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function PortRow({ listener, onStopped }: { listener: PortListener; onStopped: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const dispatch = useAppDispatch();
  const url = portUrl(listener.port);
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(timer);
  }, [confirming]);
  const stop = async () => {
    try {
      await stopPort(listener.port, listener.pid);
      notifications().toastNow({ kind: "info", title: t("ports.stopped", { port: listener.port }) });
    } catch (cause) {
      notifications().toastNow({
        kind: "error",
        title: t("ports.stopFailed", { port: listener.port }),
        description: cause instanceof Error ? cause.message : String(cause),
      });
    }
    onStopped();
  };
  return (
    <li
      className="group flex min-h-7 items-center gap-2 rounded-md px-1 text-xs hover:bg-surface-2"
      data-port={listener.port}
    >
      <span className="w-12 shrink-0 font-mono text-fg">:{listener.port}</span>
      <span
        className="min-w-0 flex-1 truncate text-muted"
        title={`${listener.command || "?"} · PID ${listener.pid}${listener.local_only ? ` · ${t("ports.localOnly")}` : ""}`}
      >
        {listener.command || `PID ${listener.pid}`}
      </span>
      <IconButton
        size="sm"
        icon={Icons.PanelRight}
        label={t("ports.openHere", { url })}
        data-port-pane
        onClick={() => dispatch(openBrowserPane(`${url}/`))}
      />
      <IconButton
        size="sm"
        icon={Icons.ExternalLink}
        label={t("ports.open", { url })}
        data-port-open
        onClick={() => void openExternal(url)}
      />
      <IconButton
        size="sm"
        icon={Icons.Link}
        label={t("ports.copy")}
        data-port-copy
        onClick={() =>
          void navigator.clipboard
            .writeText(url)
            .then(() => notifications().toastNow({ kind: "info", title: t("ports.copied", { url }) }))
            .catch(() => {})
        }
      />
      {confirming ? (
        <Button size="sm" variant="danger" data-port-stop-confirm onClick={() => void stop()}>
          {t("ports.stopConfirm")}
        </Button>
      ) : (
        <IconButton
          size="sm"
          icon={Icons.Square}
          label={t("ports.stop", { name: listener.command || `PID ${listener.pid}` })}
          data-port-stop
          onClick={() => setConfirming(true)}
        />
      )}
    </li>
  );
}
