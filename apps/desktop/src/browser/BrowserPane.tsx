// The browser pane (M14.12): a local dev server shown beside the terminal, with an address bar, back, forward and
// reload. Only addresses on this computer show here (the window's content security policy allows frames from
// localhost alone); any other address opens in the system browser. The address is saved with the layout.
import { cn, IconButton, Icons, t } from "@tessera/ui";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { notifications } from "../notify";
import type { PaneContentHandle, PaneContentProps } from "../shell/pane/PaneContent";
import { useAppDispatch } from "../store/hooks";
import { layout } from "../store/layoutSlice";
import { openExternal } from "../terminal/open";
import { type History, isLocalUrl, normalizeUrl, step, visit } from "./url";

export function BrowserPane(props: PaneContentProps & { ref?: Ref<PaneContentHandle> }) {
  const { paneId, info, focused, onFocused, onTitleChange, ref } = props;
  const dispatch = useAppDispatch();
  const address = useRef<HTMLInputElement>(null);
  const [history, setHistory] = useState<History>(() =>
    info.url ? { entries: [info.url], index: 0 } : { entries: [], index: -1 },
  );
  const [draft, setDraft] = useState(info.url ?? "");
  const [reloads, setReloads] = useState(0);
  const [refused, setRefused] = useState<string | null>(null);
  const current = history.entries[history.index] ?? null;

  const titleChange = useRef(onTitleChange);
  titleChange.current = onTitleChange;

  useImperativeHandle(ref, () => ({ focus: () => address.current?.focus() }), []);

  useEffect(() => {
    if (focused && !current) address.current?.focus();
  }, [focused, current]);

  useEffect(() => {
    setDraft(current ?? "");
    if (!current) return;
    dispatch(layout({ type: "pane/setUrl", paneId, url: current }, "none"));
    const { host } = new URL(current);
    titleChange.current(host);
  }, [current, paneId, dispatch]);

  const go = (input: string) => {
    const url = normalizeUrl(input);
    if (!url) {
      setRefused(input);
      return;
    }
    setRefused(null);
    if (!isLocalUrl(url)) {
      void openExternal(url);
      setDraft(current ?? "");
      return;
    }
    setHistory((value) => visit(value, url));
  };

  const copyAddress = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current);
      notifications().toastNow({ kind: "info", title: t("browser.copied") });
    } catch (cause) {
      notifications().toastNow({
        kind: "error",
        title: t("browser.copyFailed"),
        description: cause instanceof Error ? cause.message : String(cause),
      });
    }
  };

  const frameLoaded = (frame: HTMLIFrameElement) => {
    if (!current) return;
    try {
      const location = frame.contentWindow?.location;
      if (!location) return;
      const url = new URL(location.href);
      if (url.origin !== new URL(current).origin || !isLocalUrl(url.href)) return;
      setHistory((value) => visit(value, url.href));
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "SecurityError") return;
      throw cause;
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a pointer anywhere in the pane focuses it, like a terminal.
    <div className="flex h-full min-h-0 flex-col bg-surface" data-browser-pane onPointerDown={onFocused}>
      <form
        className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1"
        onSubmit={(event) => {
          event.preventDefault();
          go(draft);
        }}
      >
        <IconButton
          size="sm"
          icon={Icons.ArrowLeft}
          label={t("browser.back")}
          disabled={history.index <= 0}
          data-browser-back
          onClick={() => setHistory((value) => step(value, -1))}
        />
        <IconButton
          size="sm"
          icon={Icons.ArrowRight}
          label={t("browser.forward")}
          disabled={history.index >= history.entries.length - 1}
          data-browser-forward
          onClick={() => setHistory((value) => step(value, 1))}
        />
        <IconButton
          size="sm"
          icon={Icons.RotateCw}
          label={t("browser.reload")}
          disabled={!current}
          data-browser-reload
          onClick={() => setReloads((value) => value + 1)}
        />
        <input
          ref={address}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.target.select()}
          placeholder={t("browser.placeholder")}
          aria-label={t("browser.address")}
          spellCheck={false}
          data-browser-address
          className={cn(
            "h-7 min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-2 font-mono text-xs text-fg outline-none",
            "focus:border-accent",
          )}
        />
        <IconButton
          size="sm"
          icon={Icons.ExternalLink}
          label={t("browser.openOutside")}
          disabled={!current}
          onClick={() => current && void openExternal(current)}
        />
        <IconButton
          size="sm"
          icon={Icons.Copy}
          label={t("browser.copyAddress")}
          disabled={!current}
          data-browser-copy
          onClick={() => void copyAddress()}
        />
      </form>
      {refused !== null && (
        <p className="m-0 border-b border-border px-3 py-1 text-xs text-st-error">
          {t("browser.invalid", { text: refused })}
        </p>
      )}
      {current ? (
        <iframe
          key={`${current}#${reloads}`}
          src={current}
          title={t("browser.frame", { url: current })}
          data-browser-frame={current}
          className="min-h-0 flex-1 border-0 bg-white"
          onLoad={(event) => frameLoaded(event.currentTarget)}
          // A dev server's page runs its own scripts and forms; it cannot reach Tessera's window or open popups
          // without the user.
          sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads"
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted">
          <Icons.Globe size={28} aria-hidden />
          <p className="m-0">{t("browser.empty")}</p>
        </div>
      )}
    </div>
  );
}
