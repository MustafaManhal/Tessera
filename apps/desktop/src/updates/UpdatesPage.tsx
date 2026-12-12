// Settings, Updates (S-22, FR-73): a card with this version, where updates stand and a prominent "Check for updates"
// button; the notes of an available version and "Install" (for when automatic updates are off or a download failed);
// then the channel and automatic updates. A downloaded update waits for a restart; the
// app never restarts by itself.
import { commands, unwrap } from "@tessera/ipc";
import { Button, Icons, Select, Switch, t } from "@tessera/ui";
import logoUrl from "../assets/icon/tessera.svg";
import { PageParts } from "../settings/PageParts";
import { useEffect, useId, useState } from "react";
import { useAppDispatch } from "../store/hooks";
import { setWhatsNewOpen } from "../store/uiSlice";
import { updatesClient } from "./service";
import { setUpdateView, useUpdateView } from "./state";
import type { Channel, UpdateSettings } from "./types";
import { parseUpdateNotes } from "./whatsnew";

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

function percent(downloaded: number, total: number | null): number | null {
  return total ? Math.min(100, Math.round((downloaded / total) * 100)) : null;
}

export function UpdatesPage() {
  const dispatch = useAppDispatch();
  const view = useUpdateView();
  const [settings, setSettings] = useState<UpdateSettings | null>(null);
  const [checking, setChecking] = useState(false);
  const [upToDate, setUpToDate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoId = useId();
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    void unwrap(commands.appInfo())
      .then((info) => setVersion(info.version))
      .catch(() => {});
    void updatesClient()
      .settings()
      .then(setSettings)
      .catch((cause) => setError(message(cause)));
  }, []);

  const save = async (channel: Channel, auto: boolean) => {
    try {
      setSettings(await updatesClient().setSettings(channel, auto));
      if (channel !== settings?.channel) setUpdateView({ pending: null });
      setUpToDate(false);
    } catch (cause) {
      setError(message(cause));
    }
  };
  const check = async () => {
    setChecking(true);
    setError(null);
    setUpToDate(false);
    try {
      const found = await Promise.race([
        updatesClient().check(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error(t("updates.timeout"))), 30_000)),
      ]);
      setUpdateView({ pending: found, installed: false });
      setUpToDate(found === null);
      setSettings(await updatesClient().settings());
    } catch (cause) {
      setError(message(cause));
    } finally {
      setChecking(false);
    }
  };
  const install = async () => {
    setError(null);
    setUpdateView({ installing: true, progress: null });
    try {
      await updatesClient().install();
      setUpdateView({ installing: false, progress: null });
    } catch (cause) {
      setUpdateView({ installing: false, progress: null });
      setError(message(cause));
    }
  };

  const pct = view.progress ? percent(view.progress.downloaded, view.progress.total) : null;
  const status = view.installed
    ? t("updates.installed")
    : view.pending
      ? t("updates.available", { version: view.pending.version })
      : upToDate
        ? t("updates.upToDate")
        : settings?.last_checked
          ? t("updates.lastChecked", { when: new Date(settings.last_checked * 1000).toLocaleString() })
          : t("updates.neverChecked");
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-6 pt-2" data-updates-page>
      <section
        className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface p-5 shadow-card"
        data-update-hero
      >
        <img src={logoUrl} alt="" width={48} height={48} className="size-12 shrink-0 rounded-xl" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="m-0 text-lg font-semibold">{version ? t("updates.appVersion", { version }) : "Tessera"}</h3>
          <p className="m-0 flex items-center gap-1.5 text-sm text-muted" role="status" data-update-status>
            {view.pending || view.installed ? (
              <Icons.CircleArrowUp size={14} aria-hidden className="shrink-0 text-accent-ink" />
            ) : upToDate ? (
              <Icons.CircleCheck size={14} aria-hidden className="shrink-0 text-success" />
            ) : (
              <Icons.Clock size={14} aria-hidden className="shrink-0" />
            )}
            <span>{status}</span>
          </p>
          {settings?.last_checked && (upToDate || view.pending) && (
            <p className="m-0 text-xs text-muted" data-update-last>
              {t("updates.lastChecked", { when: new Date(settings.last_checked * 1000).toLocaleString() })}
            </p>
          )}
          {!settings?.last_checked && (
            <span className="sr-only" data-update-last>
              {t("updates.neverChecked")}
            </span>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Button
            variant="primary"
            icon={Icons.RefreshCw}
            loading={checking}
            disabled={checking || view.installing || view.installed}
            onClick={() => void check()}
            data-update-check
          >
            {checking ? t("updates.checking") : t("updates.checkNow")}
          </Button>
          <Button size="sm" variant="ghost" icon={Icons.Sparkles} onClick={() => dispatch(setWhatsNewOpen(true))}>
            {t("updates.whatsNew")}
          </Button>
        </div>
      </section>
      {error && (
        <p
          role="alert"
          data-update-error
          className="m-0 rounded-lg border border-border bg-st-error-tint px-4 py-3 text-sm"
        >
          {error}
        </p>
      )}
      {upToDate && !view.pending && (
        <p className="sr-only" data-update-uptodate>
          {t("updates.upToDate")}
        </p>
      )}
      {view.installed && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent-ink/40 bg-surface p-4 shadow-card"
          data-update-installed
        >
          <p className="m-0 text-sm">{t("updates.installed")}</p>
          <Button variant="primary" icon={Icons.RotateCw} onClick={() => void updatesClient().relaunch()}>
            {t("updates.restart")}
          </Button>
        </div>
      )}
      {view.pending && !view.installed && (
        <div
          className="flex flex-col gap-3 rounded-xl border border-accent-ink/40 bg-surface p-4 shadow-card"
          data-update-available
        >
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-base font-semibold">
                {t("updates.available", { version: view.pending.version })}
              </span>
              <span className="text-xs text-muted">
                {t("updates.current", { version: view.pending.current_version })}
              </span>
            </div>
            <Button variant="primary" icon={Icons.Download} disabled={view.installing} onClick={() => void install()}>
              {view.installing ? t("updates.installing") : t("updates.install")}
            </Button>
          </div>
          {view.installing && (
            <div data-update-progress className="flex items-center gap-2">
              <progress
                className="h-1.5 flex-1 accent-accent-ink"
                max={100}
                value={pct ?? undefined}
                aria-label={t("updates.downloading")}
              />
              <span className="text-xs text-muted tabular-nums">
                {pct === null ? t("updates.downloading") : `${pct}%`}
              </span>
            </div>
          )}
          {view.pending.notes ? (
            <UpdateNotes notes={view.pending.notes} version={view.pending.version} />
          ) : (
            <p className="m-0 text-sm text-muted">{t("updates.noNotes")}</p>
          )}
        </div>
      )}
      <PageParts.Card title={t("updates.settings")} lede={t("updates.explain")}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-4">
          <span className="text-base font-medium">{t("updates.channel")}</span>
          <Select
            aria-label={t("updates.channel")}
            value={settings?.channel ?? "stable"}
            onValueChange={(value) => void save(value as Channel, settings?.auto_check ?? true)}
            options={[
              { value: "stable", label: t("updates.channel.stable") },
              { value: "beta", label: t("updates.channel.beta") },
            ]}
            className="w-56"
          />
        </div>
        <div className="flex items-center justify-between gap-3 py-4">
          <label htmlFor={autoId} className="text-base font-medium">
            {t("updates.auto")}
          </label>
          <Switch
            id={autoId}
            checked={settings?.auto_check ?? true}
            onCheckedChange={(checked) => void save(settings?.channel ?? "stable", checked)}
          />
        </div>
      </PageParts.Card>
    </div>
  );
}

/**
 * The notes of an available update: only what the new version brings. Manifests from 0.1.18 carry a section for
 * each of the last few releases too; those older sections are left out.
 */
function UpdateNotes({ notes, version }: { notes: string; version: string }) {
  const parsed = parseUpdateNotes(notes);
  const releases = parsed?.filter((release) => release.version === version) ?? [];
  if (releases.length === 0) {
    return (
      <pre
        className="m-0 max-h-56 overflow-auto whitespace-pre-wrap rounded-sm bg-surface p-2 font-sans text-sm"
        data-update-notes
      >
        {notes}
      </pre>
    );
  }
  return (
    <div className="flex max-h-72 flex-col gap-3 overflow-auto rounded-sm bg-surface p-2" data-update-notes>
      {releases.map((release) => (
        <section key={release.version} className="flex flex-col gap-1" data-update-release={release.version}>
          <h4 className="m-0 text-sm font-semibold">
            {t("whatsNew.version", { version: release.version })}
            <span className="ms-2 text-xs font-normal text-muted">{release.date}</span>
          </h4>
          <ul className="m-0 flex list-disc flex-col gap-1 ps-5 text-sm">
            {release.highlights.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
