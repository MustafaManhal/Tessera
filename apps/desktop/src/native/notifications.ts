// OS notifications behind one adapter (FR-10):
// - Tauri on macOS: Notification Center through the UserNotifications framework (`os_notify.rs`): a real permission
//   prompt, banners while Tessera is in front, and a click focuses the pane.
// - Tauri on Windows: @tauri-apps/plugin-notification (toasts need no permission there).
// - Browser (dev server): the Notification API.
// - Tests (navigator.webdriver) and dev builds without either: a recording sink at `window.__tesseraNotifications`,
//   whose `permission` a test can set and whose `click(index)` acts like clicking a shown notification.
import { isTauri } from "@tauri-apps/api/core";
import { getPlatform } from "@tessera/ui";
import type { PaneId } from "../layout";
import { reportNativeCommandError } from "./errors";

export type NotificationPermission = "granted" | "denied" | "default";

export interface OsNotification {
  paneId: PaneId;
  title: string;
  body: string;
}

export interface NotificationSink {
  permission(): Promise<NotificationPermission>;
  requestPermission(): Promise<NotificationPermission>;
  show(notification: OsNotification): void;
  /** A click on a notification: the pane it came from. Returns the unsubscribe. */
  onActivate(listener: (paneId: PaneId) => void): () => void;
}

export interface RecordingSink extends NotificationSink {
  permissionState: NotificationPermission;
  /** What `requestPermission` turns the permission into. */
  answer: NotificationPermission;
  readonly shown: OsNotification[];
  requests: number;
  click(index: number): void;
}

declare global {
  interface Window {
    __tesseraNotifications?: RecordingSink;
  }
}

export function createRecordingSink(): RecordingSink {
  const listeners = new Set<(paneId: PaneId) => void>();
  const sink: RecordingSink = {
    permissionState: "granted",
    answer: "granted",
    shown: [],
    requests: 0,
    permission: async () => sink.permissionState,
    requestPermission: async () => {
      sink.requests += 1;
      sink.permissionState = sink.answer;
      return sink.permissionState;
    },
    show: (notification) => {
      sink.shown.push(notification);
    },
    onActivate: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    click: (index) => {
      const notification = sink.shown[index];
      if (notification) for (const listener of listeners) listener(notification.paneId);
    },
  };
  return sink;
}

function tauriSink(): NotificationSink {
  const plugin = import("@tauri-apps/plugin-notification");
  // Windows: a desktop app needs no permission to show a toast, but the plugin's JavaScript asks through the web
  // Notification API, so WebView2 showed a website prompt ("tauri.localhost wants to show notifications: Allow /
  // Block") and a Block there silenced Tessera for good. Windows' own Settings, Notifications still turns them off.
  const windows = getPlatform() === "windows";
  // macOS: the plugin's notifications never reached Notification Center on current macOS (Tessera was never listed in
  // System Settings → Notifications), so Tessera posts through the UserNotifications framework itself
  // (`os_notify.rs`). "unsupported" (a dev binary outside an app bundle) falls back to the plugin.
  const mac = getPlatform() === "mac";
  const ipc = import("@tessera/ipc");
  let native: boolean | null = mac ? null : false;
  const nativePermission = async (): Promise<NotificationPermission | null> => {
    if (native === false) return null;
    const answer = await (await ipc).commands.osNotificationPermission();
    native = answer !== "unsupported";
    return answer === "unsupported" ? null : answer;
  };
  return {
    permission: async () => {
      const own = await nativePermission();
      if (own) return own;
      return windows || (await (await plugin).isPermissionGranted()) ? "granted" : "default";
    },
    requestPermission: async () => {
      if (windows) return "granted";
      if ((await nativePermission()) !== null) {
        const answer = await (await ipc).commands.osNotificationRequest();
        if (answer !== "unsupported") return answer;
      }
      const answer = await (await plugin).requestPermission();
      return answer === "granted" || answer === "denied" ? answer : "default";
    },
    show: ({ paneId, title, body }) => {
      const viaPlugin = () =>
        plugin
          .then(({ sendNotification }) => sendNotification({ title, body, extra: { paneId } }))
          .catch((error: unknown) => reportNativeCommandError("native.notificationFailed", error));
      if (native === false) {
        void viaPlugin();
        return;
      }
      void ipc
        .then(({ commands }) => commands.osNotificationShow(title, body, paneId))
        .then((shown) => {
          if (!shown) {
            native = false;
            void viaPlugin();
          }
        })
        .catch((error: unknown) => reportNativeCommandError("native.notificationFailed", error));
    },
    onActivate: (listener) => {
      let stops: (() => void)[] = [];
      let cancelled = false;
      const keep = (stop: () => void) => {
        if (cancelled) stop();
        else stops.push(stop);
      };
      // A click on a Notification Center banner (macOS, `os_notify.rs`).
      if (mac)
        void import("@tauri-apps/api/event")
          .then(({ listen }) => listen<string>("os-notification-activated", (event) => listener(event.payload)))
          .then((unlisten) => keep(unlisten))
          .catch((error: unknown) => {
            if (!cancelled) reportNativeCommandError("native.notificationFailed", error);
          });
      void plugin
        .then(({ onAction }) =>
          onAction((event) => {
            const paneId = event.notification?.data?.paneId;
            if (typeof paneId === "string") listener(paneId);
          }),
        )
        .then((handle) => keep(() => void handle.unregister()))
        .catch((error: unknown) => {
          if (!cancelled) reportNativeCommandError("native.notificationFailed", error);
        });
      return () => {
        cancelled = true;
        for (const stop of stops) stop();
        stops = [];
      };
    },
  };
}

function browserSink(): NotificationSink {
  const listeners = new Set<(paneId: PaneId) => void>();
  const current = (): NotificationPermission => Notification.permission;
  return {
    permission: async () => current(),
    requestPermission: async () => Notification.requestPermission(),
    show: ({ paneId, title, body }) => {
      if (current() !== "granted") return;
      const shown = new Notification(title, { body, tag: paneId });
      shown.onclick = () => {
        window.focus();
        for (const listener of listeners) listener(paneId);
        shown.close();
      };
    },
    onActivate: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function createNotificationSink(): NotificationSink {
  if (isTauri()) return tauriSink();
  if (typeof navigator !== "undefined" && !navigator.webdriver && typeof Notification !== "undefined") {
    return browserSink();
  }
  const sink = createRecordingSink();
  if (typeof window !== "undefined") window.__tesseraNotifications = sink;
  return sink;
}
