import { Button, Icons, Input, Switch, t } from "@tessera/ui";
import { useEffect, useState } from "react";
import { loadTriggers, saveTriggers, type TriggerRule } from "../terminal/triggers";
import { SettingsCard } from "./PageParts";

export function TriggerSettings() {
  const [rules, setRules] = useState<TriggerRule[]>([]);
  const [error, setError] = useState("");

  useEffect(() => setRules(loadTriggers()), []);

  const update = (next: TriggerRule[]) => {
    setRules(next);
    try {
      saveTriggers(next);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const add = () => {
    update([...rules, { id: crypto.randomUUID(), pattern: "ERROR", action: "highlight", enabled: true }]);
  };

  return (
    <SettingsCard title={t("triggers.title")} lede={t("triggers.hint")} data-setting="terminal.triggers">
      {rules.map((rule) => (
        <div key={rule.id} className="flex flex-wrap items-center gap-3 border-b border-border py-3">
          <Input
            aria-label={t("triggers.pattern")}
            value={rule.pattern}
            className="min-w-40 flex-1 font-mono"
            onChange={(event) =>
              update(rules.map((item) => (item.id === rule.id ? { ...item, pattern: event.target.value } : item)))
            }
          />
          <select
            aria-label={t("triggers.action")}
            className="h-9 rounded-md border border-border bg-bg px-2 text-fg"
            value={rule.action}
            onChange={(event) =>
              update(
                rules.map((item) =>
                  item.id === rule.id ? { ...item, action: event.target.value as TriggerRule["action"] } : item,
                ),
              )
            }
          >
            <option value="highlight">{t("triggers.highlight")}</option>
            <option value="notify">{t("triggers.notify")}</option>
          </select>
          <Switch
            aria-label={t("triggers.enabled")}
            checked={rule.enabled}
            onCheckedChange={(enabled) =>
              update(rules.map((item) => (item.id === rule.id ? { ...item, enabled } : item)))
            }
          />
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("triggers.remove")}
            icon={Icons.Trash2}
            onClick={() => update(rules.filter((item) => item.id !== rule.id))}
          />
        </div>
      ))}
      {error && (
        <p className="m-0 py-2 text-sm text-st-error" role="alert">
          {error}
        </p>
      )}
      <div className="py-3">
        <Button size="sm" icon={Icons.Plus} onClick={add}>
          {t("triggers.add")}
        </Button>
      </div>
    </SettingsCard>
  );
}
