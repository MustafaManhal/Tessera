// The title bar's agent menu: the installed agents, one click away. Picking one types its command into the open
// task's terminal (`startHere.ts`), so the user does not type `claude` themselves. Its "Skip permission prompts"
// switch starts every agent that has such a mode without asking before each action (for a worker a lead agent
// guides); it is off until the user turns it on, remembered on this computer, and shown on the menu's button.
import {
  IconButton,
  Icons,
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
  t,
} from "@tessera/ui";
import { useRef, useState } from "react";
import { runAction } from "../actions/registry";
import { notifications } from "../notify";
import { focusedTerminal, paneTerminal } from "../terminal/panes";
import { useAppDispatch, useAppStore } from "../store/hooks";
import { AgentLogo } from "./AgentLogo";
import { startAgentHere } from "./startHere";
import { type Launchable, useLaunchable } from "./useLaunchable";

/** One row per installed agent (its default profile); an agent with several profiles lists each by name. */
function rows(items: readonly Launchable[]): { item: Launchable; label: string }[] {
  const count = new Map<string, number>();
  for (const item of items) count.set(item.agent.id, (count.get(item.agent.id) ?? 0) + 1);
  return items.map((item) => ({
    item,
    label: (count.get(item.agent.id) ?? 0) > 1 ? `${item.agent.name} · ${item.profile.name}` : item.agent.name,
  }));
}

/** Where the menu's "Skip permission prompts" switch is kept ("1" on). */
export const SKIP_KEY = "tessera.agentStarter.skipPermissions";

/** The saved "Skip permission prompts" choice, shared by the agent menu and New task. */
export function storedSkip(): boolean {
  try {
    return localStorage.getItem(SKIP_KEY) === "1";
  } catch {
    return false;
  }
}

/** Saves the "Skip permission prompts" choice. */
export function saveSkip(on: boolean): void {
  try {
    localStorage.setItem(SKIP_KEY, on ? "1" : "0");
  } catch {
    // Private storage off: the switch still holds for this session.
  }
}

export function AgentStarter() {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  const [skip, setSkip] = useState(storedSkip);
  const { items, loading } = useLaunchable(open);
  const toggleSkip = (next: boolean) => {
    setSkip(next);
    saveSkip(next);
  };

  const start = (item: Launchable) => {
    picked.current = true;
    // Off means the profile decides (a profile can be set to skip on its own in Agents and profiles).
    dispatch(startAgentHere(item.profile.id, undefined, skip ? true : null))
      // The agent runs in that pane: the keyboard goes there, not back to this menu's button (where Enter would open
      // the menu again).
      .then((paneId) => paneTerminal(paneId)?.engine.focus())
      .catch((cause: unknown) =>
        notifications().toastNow({
          kind: "error",
          title: t("agents.here.failed", {
            name: item.agent.name,
            message: cause instanceof Error ? cause.message : String(cause),
          }),
        }),
      );
  };

  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger asChild>
        <IconButton
          icon={Icons.Bot}
          label={skip ? t("agents.here.menuSkipping") : t("agents.here.menu")}
          size="sm"
          data-agent-starter
          data-skip-permissions={skip ? "on" : "off"}
          // A red dot on the button while agents start without permission prompts.
          className="relative data-[skip-permissions=on]:after:absolute data-[skip-permissions=on]:after:top-0.5 data-[skip-permissions=on]:after:right-0.5 data-[skip-permissions=on]:after:size-1.5 data-[skip-permissions=on]:after:rounded-full data-[skip-permissions=on]:after:bg-st-error data-[skip-permissions=on]:after:content-['']"
        />
      </MenuTrigger>
      <MenuContent
        align="end"
        data-agent-starter-menu
        onCloseAutoFocus={(event) => {
          if (!picked.current) return;
          picked.current = false;
          // After a pick the terminal keeps the focus; the menu does not hand it back to its button.
          event.preventDefault();
          focusedTerminal(store.getState().layout)?.engine.focus();
        }}
      >
        <MenuLabel>{t("agents.here.heading")}</MenuLabel>
        {rows(items).map(({ item, label }) => (
          <MenuItem key={item.profile.id} data-agent-starter-item={item.agent.id} onSelect={() => start(item)}>
            <span className="flex min-w-0 items-center gap-2">
              <AgentLogo agent={item.agent.id} name={item.agent.name} size={16} />
              <span className="truncate">{label}</span>
              {(skip || item.profile.skip_permissions) && item.agent.has_skip_permissions && (
                <Icons.ShieldOff
                  size={12}
                  className="shrink-0 text-st-error"
                  aria-label={t("newTask.skipMarker", { name: item.agent.name })}
                  data-agent-starter-skips
                />
              )}
            </span>
          </MenuItem>
        ))}
        {loading && (
          <MenuItem disabled data-agent-starter-loading>
            {t("agents.here.loading")}
          </MenuItem>
        )}
        {!loading && items.length === 0 && (
          <MenuItem disabled data-agent-starter-empty>
            {t("agents.here.none")}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuCheckboxItem
          checked={skip}
          data-agent-starter-skip
          // The menu stays open: switch, then pick the agent.
          onSelect={(event) => event.preventDefault()}
          onCheckedChange={(next) => toggleSkip(next === true)}
        >
          <span className="flex flex-col">
            <span>{t("agents.here.skip")}</span>
            <span className="text-xs text-muted">{t("agents.here.skipHint")}</span>
          </span>
        </MenuCheckboxItem>
        <MenuSeparator />
        <MenuItem icon={Icons.Settings2} onSelect={() => runAction("agents.open")}>
          {t("action.agents.open")}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
