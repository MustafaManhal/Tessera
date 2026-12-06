// Settings, Notifications: "Send a test notification" plays the chosen sound and sends a real OS notification, so the
// user can check both at once. When no banner shows, the system's own notification settings hold Tessera back.
import { Button, Icons, getPlatform, t, useToast } from "@tessera/ui";
import { useState } from "react";
import { configValue } from "../agents/attention";
import { notifications } from "../notify";
import { playSound } from "../native/sound";
import { useAppSelector } from "../store/hooks";

export function NotificationTestRow() {
  const { toast } = useToast();
  const values = useAppSelector((state) => state.config.values);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      if (configValue(values, "notifications.sound") !== false) {
        const name = configValue(values, "notifications.sound-name");
        void playSound(typeof name === "string" && name ? name : "default");
      }
      const permission = await notifications().sendTest(t("notify.testTitle"), t("notify.testBody"));
      if (permission !== "granted") toast({ kind: "error", title: t("notify.testBlocked") });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-4" data-notification-test>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-base">{t("notify.test")}</span>
        <span className="text-sm text-muted">
          {t(getPlatform() === "windows" ? "notify.testHintWindows" : "notify.testHintMac")}
        </span>
      </div>
      <div className="flex gap-2">
        <Button
          variant="ghost"
          icon={Icons.Volume2}
          data-sound-preview
          onClick={() => {
            const name = configValue(values, "notifications.sound-name");
            void playSound(typeof name === "string" && name ? name : "default");
          }}
        >
          {t("notify.playSound")}
        </Button>
        <Button icon={Icons.BellRing} disabled={busy} onClick={() => void send()}>
          {t("notify.testSend")}
        </Button>
      </div>
    </div>
  );
}
