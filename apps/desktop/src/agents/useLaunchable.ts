// Profiles that can start right now: those of installed agents, defaults first. Used by the title bar's agent menu,
// the New task chips, the "Start agent in this task" picker and Test launch.
//
// The list is kept once for the whole app and loaded ahead of time (`prefetchLaunchable`, called at start), so a menu
// shows the agents the moment it opens. Opening a menu still asks again in the background, and `agents:changed`
// reloads it, so an install or a new profile shows up without a restart.
import { useEffect, useState } from "react";
import type { AgentsClient } from "./client";
import { agentsClient } from "./service";
import type { AgentInfo, AgentProfile } from "./types";

export interface Launchable {
  agent: AgentInfo;
  profile: AgentProfile;
}

interface Shared {
  client: AgentsClient;
  /** Null until the first load finishes. */
  items: Launchable[] | null;
  /** The load running now, so callers share one request. */
  running: Promise<void> | null;
  /** Another load was asked for while one ran: run once more when it ends. */
  again: boolean;
  stop: () => void;
}

let shared: Shared | null = null;
const listeners = new Set<() => void>();

/** The last list seen, kept on this computer so the menu has its agents at once after a restart, before the scan. */
const SAVED_KEY = "tessera.launchable";

function savedItems(): Launchable[] | null {
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (item): item is Launchable =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as Launchable).agent?.id === "string" &&
        typeof (item as Launchable).profile?.id === "string",
    );
  } catch {
    return null;
  }
}

function saveItems(items: Launchable[]): void {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(items));
  } catch {
    // Blocked storage: the next start waits for the scan.
  }
}

function order(agents: readonly AgentInfo[], profiles: readonly AgentProfile[]): Launchable[] {
  const byId = new Map(agents.filter((agent) => agent.installed).map((agent) => [agent.id, agent]));
  return profiles
    .filter((profile) => byId.has(profile.agent_id))
    .map((profile) => ({ agent: byId.get(profile.agent_id) as AgentInfo, profile }))
    .sort(
      (a, b) =>
        Number(b.profile.is_default) - Number(a.profile.is_default) ||
        a.agent.name.localeCompare(b.agent.name) ||
        a.profile.name.localeCompare(b.profile.name),
    );
}

/** The shared state for the current client (tests swap clients; a new client starts empty). */
function current(): Shared | null {
  let client: AgentsClient;
  try {
    client = agentsClient();
  } catch {
    return null;
  }
  if (shared?.client === client) return shared;
  shared?.stop();
  // Only the app's first client starts from the saved list; a client a test sets starts empty.
  const next: Shared = {
    client,
    items: shared === null ? savedItems() : null,
    running: null,
    again: false,
    stop: () => {},
  };
  next.stop = client.onChanged(() => void load(next));
  shared = next;
  return next;
}

function load(state: Shared): Promise<void> {
  if (state.running) {
    state.again = true;
    return state.running;
  }
  state.running = (async () => {
    try {
      const [agents, profiles] = await Promise.all([
        state.client.agentCatalog(false),
        state.client.agentProfilesList(null),
      ]);
      state.items = order(agents, profiles);
      saveItems(state.items);
    } catch {
      // Keep the last good list; the first failure shows the empty state.
      state.items ??= [];
    } finally {
      state.running = null;
    }
    if (shared === state) for (const listener of listeners) listener();
    if (state.again) {
      state.again = false;
      await load(state);
    }
  })();
  return state.running;
}

/** Starts loading the list (or refreshes it) without waiting. Safe to call often: requests are shared. */
export function prefetchLaunchable(): void {
  const state = current();
  if (state && !state.running) void load(state);
}

/** Pass `open` false for a menu that is closed: it keeps the list it has and asks again when it opens. */
export function useLaunchable(open = true): { items: Launchable[]; loading: boolean } {
  const [items, setItems] = useState<Launchable[] | null>(() => current()?.items ?? null);
  useEffect(() => {
    const update = () => setItems(shared?.items ?? null);
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);
  useEffect(() => {
    if (open) prefetchLaunchable();
  }, [open]);
  return { items: items ?? [], loading: items === null };
}

/** "Claude Code · Default" */
export function launchableLabel({ agent, profile }: Launchable): string {
  return `${agent.name} · ${profile.name}`;
}
