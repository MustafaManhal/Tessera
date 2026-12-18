// The agent choice in the New task dialog: one drop-down listing "No agent" and every installed agent profile (pick
// one: the task's tab runs it), then the agents that are not installed yet, and a way to add one. Each row has the
// logo and the name on one line.
import {
  Button,
  Icons,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  t,
} from "@tessera/ui";
import { useEffect, useState } from "react";
import { AgentLogo } from "./AgentLogo";
import { agentsClient } from "./service";
import type { AgentInfo } from "./types";
import { type Launchable, launchableLabel } from "./useLaunchable";

export function TaskAgentSelect({
  items,
  chosen,
  onChoose,
  onManage,
}: {
  items: Launchable[];
  /** The chosen profile, or null for none. */
  chosen: string | null;
  onChoose: (profileId: string | null) => void;
  /** Opens the Agents page, where an agent is installed or added. */
  onManage: () => void;
}) {
  const [missing, setMissing] = useState<AgentInfo[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () =>
      agentsClient()
        .agentCatalog(false)
        .then((agents) => alive && setMissing(agents.filter((agent) => !agent.installed)))
        .catch(() => alive && setMissing([]));
    void load();
    const stop = agentsClient().onChanged(() => void load());
    return () => {
      alive = false;
      stop();
    };
  }, []);
  const picked = items.filter((item) => item.profile.id === chosen);
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button size="sm" data-agent-picker className="self-start">
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              {picked.length === 0
                ? t("newTask.agentsPick")
                : picked.map((item) => (
                    <span
                      key={item.profile.id}
                      className="inline-flex items-center gap-1.5"
                      data-agent-picked={item.agent.id}
                    >
                      <AgentLogo agent={item.agent.id} name={item.agent.name} size={14} />
                      {item.agent.name}
                    </span>
                  ))}
            </span>
            <Icons.ChevronDown size={14} className="shrink-0" aria-hidden />
          </span>
        </Button>
      </MenuTrigger>
      <MenuContent align="start">
        {items.length > 0 && <MenuLabel>{t("newTask.agentsInstalled")}</MenuLabel>}
        {items.length > 0 && (
          <MenuRadioGroup value={chosen ?? ""} onValueChange={(value) => onChoose(value || null)}>
            <MenuRadioItem value="" data-agent-option="none">
              {t("newTask.agentNone")}
            </MenuRadioItem>
            {items.map((item) => (
              <MenuRadioItem key={item.profile.id} value={item.profile.id} data-agent-option={item.agent.id}>
                <span className="flex items-center gap-2">
                  <AgentLogo agent={item.agent.id} name={item.agent.name} size={16} />
                  <span>{item.profile.is_default ? item.agent.name : launchableLabel(item)}</span>
                  {item.profile.skip_permissions && (
                    <Icons.TriangleAlert
                      size={12}
                      className="text-st-error"
                      aria-label={t("newTask.skipMarker", { name: item.agent.name })}
                    />
                  )}
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        )}
        {items.length === 0 && <MenuLabel>{t("newTask.agentsNone")}</MenuLabel>}
        {missing.length > 0 && (
          <>
            <MenuSeparator />
            <MenuLabel>{t("newTask.agentsGet")}</MenuLabel>
            {missing.map((agent) => (
              <MenuItem key={agent.id} data-agent-install={agent.id} onSelect={onManage}>
                <span className="flex items-center gap-2">
                  <AgentLogo agent={agent.id} name={agent.name} size={16} />
                  <span>{t("newTask.agentsInstall", { name: agent.name })}</span>
                </span>
              </MenuItem>
            ))}
          </>
        )}
        <MenuSeparator />
        <MenuItem icon={Icons.Plus} data-agent-add onSelect={onManage}>
          {t("newTask.agentsAdd")}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
