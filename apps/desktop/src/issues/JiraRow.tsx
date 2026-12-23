import { Button, Dialog, DialogContent, DialogFooter, DialogTitle, Input, t } from "@tessera/ui";
import { useEffect, useState } from "react";
import { issuesClient } from "./service";
import type { JiraAccount } from "./types";

export function JiraRow() {
  const [account, setAccount] = useState<JiraAccount | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [siteUrl, setSiteUrl] = useState("");
  const [email, setEmail] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    void issuesClient()
      .jiraStatus()
      .then(setAccount)
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      setAccount(await issuesClient().jiraConnect(siteUrl, email, apiToken));
      setApiToken("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    setConfirming(false);
    await issuesClient().jiraDisconnect();
    setAccount(null);
  };

  if (!loaded) return null;
  const ready = siteUrl.trim() !== "" && email.trim() !== "" && apiToken !== "";
  const accountName = account ? `${account.email} · ${account.site_url}` : "";
  return (
    <div className="flex flex-col gap-2" data-jira-row>
      <div className="text-sm font-medium">{t("jira.title")}</div>
      <p className="text-xs text-muted">{t("jira.explain")}</p>
      {account ? (
        <div className="flex items-center gap-2">
          <span className="text-sm" data-jira-account>
            {accountName}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>
            {t("jira.disconnect")}
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && !busy) void connect();
          }}
        >
          <Input
            type="url"
            autoComplete="url"
            spellCheck={false}
            aria-label={t("jira.siteUrl")}
            placeholder={t("jira.siteUrl")}
            value={siteUrl}
            onChange={(event) => setSiteUrl(event.target.value)}
            className="max-w-64"
          />
          <Input
            type="email"
            autoComplete="username"
            aria-label={t("jira.email")}
            placeholder={t("jira.email")}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="max-w-64"
          />
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={t("jira.apiToken")}
            placeholder={t("jira.apiToken")}
            value={apiToken}
            onChange={(event) => setApiToken(event.target.value)}
            className="max-w-64"
          />
          <Button size="sm" variant="primary" type="submit" disabled={busy || !ready}>
            {busy ? t("jira.checking") : t("jira.connect")}
          </Button>
        </form>
      )}
      {error && (
        <p className="text-xs text-danger" role="alert" data-jira-error>
          {error}
        </p>
      )}
      <Dialog open={confirming} onOpenChange={(open) => !open && setConfirming(false)}>
        <DialogContent className="w-80">
          <DialogTitle>{t("jira.disconnectTitle")}</DialogTitle>
          <p className="text-sm text-muted">{t("jira.disconnectBody", { name: accountName })}</p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              {t("button.cancel")}
            </Button>
            <Button variant="danger" onClick={() => void disconnect()}>
              {t("jira.disconnect")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
