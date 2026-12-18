// Agent installs, repairs and uninstalls that are running or failed, kept outside the Settings page: one goes on when
// Settings closes or
// another agent is selected, so coming back shows "Installing…" (not a fresh "Install" that invites a second run), and
// the end is announced with a toast wherever the user is. One install per agent at a time. The backend's list of running
// installs is the source of truth: `syncInstalls` reads it, so an install started before the window reloaded still
// shows "Installing…" and the page rescans when it ends.
import { type StringKey, t } from "@tessera/ui";
import { useSyncExternalStore } from "react";
import { notifications } from "../notify";
import { agentsErrorMessage } from "./errors";
import { agentsClient } from "./service";

/** What runs: the install command, the repair (reinstall) command or the uninstall command. */
export type InstallAction = "install" | "repair" | "uninstall";

export type InstallState =
  | { status: "running"; action: InstallAction }
  | { status: "failed"; action: InstallAction; output: string };

const DONE: Record<InstallAction, StringKey> = {
  install: "agents.installDone",
  repair: "agents.repairDone",
  uninstall: "agents.uninstallDone",
};
const FAILED: Record<InstallAction, StringKey> = {
  install: "agents.installFailed",
  repair: "agents.repairFailed",
  uninstall: "agents.uninstallFailed",
};

const states = new Map<string, InstallState>();
const running = new Map<string, Promise<boolean>>();
/** Installs this window learnt from the backend (no promise here): polled until the backend no longer lists them. */
const watched = new Set<string>();
let watchTimer: ReturnType<typeof setTimeout> | null = null;
const WATCH_MS = 2000;
const listeners = new Set<() => void>();
const installedListeners = new Set<(id: string) => void>();
let snapshot: ReadonlyMap<string, InstallState> = new Map();

function emit() {
  snapshot = new Map(states);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every install that is running or failed, by agent id. */
export function useInstalls(): ReadonlyMap<string, InstallState> {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** One agent's install, or undefined when none is running or failed. */
export function useInstall(id: string): InstallState | undefined {
  return useInstalls().get(id);
}

/** One agent's install outside React, or undefined when none is running or failed. */
export function installState(id: string): InstallState | undefined {
  return snapshot.get(id);
}

/** Calls `listener` with the agent id each time an install, repair or uninstall ends (the page rescans the catalog). */
export function onAgentInstalled(listener: (id: string) => void): () => void {
  installedListeners.add(listener);
  return () => installedListeners.delete(listener);
}

/**
 * Runs the agent's install, repair or uninstall command, unless one is already running for it (then that one's result
 * is returned). True when it finished well. The result is announced with a toast, so it is seen even when Settings was
 * closed meanwhile. One command per agent at a time, like the backend.
 */
export function startInstall(agent: { id: string; name: string }, action: InstallAction = "install"): Promise<boolean> {
  const current = running.get(agent.id);
  if (current) return current;
  // Already running in the backend (started before a reload): keep showing it rather than start a second run.
  if (watched.has(agent.id)) return Promise.resolve(false);
  states.set(agent.id, { status: "running", action });
  emit();
  const run = (async () => {
    let failure: string | null = null;
    try {
      const client = agentsClient();
      const result = await (action === "repair"
        ? client.agentRepair(agent.id)
        : action === "uninstall"
          ? client.agentUninstall(agent.id)
          : client.agentInstall(agent.id));
      if (!result.ok) failure = result.output || t(FAILED[action], { name: agent.name });
    } catch (cause) {
      failure = agentsErrorMessage(cause);
    }
    running.delete(agent.id);
    if (failure === null) {
      states.delete(agent.id);
      emit();
      notifications().toastNow({ kind: "success", title: t(DONE[action], { name: agent.name }) });
      for (const listener of installedListeners) listener(agent.id);
      return true;
    }
    states.set(agent.id, { status: "failed", action, output: failure });
    emit();
    notifications().toastNow({ kind: "error", title: t(FAILED[action], { name: agent.name }) });
    // A failed repair or uninstall may still have changed what is on disk: look again.
    if (action !== "install") for (const listener of installedListeners) listener(agent.id);
    return false;
  })();
  running.set(agent.id, run);
  return run;
}

/**
 * Asks the backend which installs are running and shows each as "Installing…", also one this window did not start
 * (Settings was opened again after a reload). Those are polled until they end; then the page rescans.
 */
export async function syncInstalls(): Promise<void> {
  let ids: string[];
  try {
    ids = await agentsClient().agentInstallsRunning();
  } catch {
    return;
  }
  let changed = false;
  for (const id of ids) {
    if (running.has(id) || watched.has(id)) continue;
    watched.add(id);
    states.set(id, { status: "running", action: "install" });
    changed = true;
  }
  for (const id of [...watched]) {
    if (ids.includes(id)) continue;
    watched.delete(id);
    if (states.get(id)?.status === "running") states.delete(id);
    changed = true;
    for (const listener of installedListeners) listener(id);
  }
  if (changed) emit();
  if (watchTimer === null && watched.size > 0) {
    watchTimer = setTimeout(() => {
      watchTimer = null;
      void syncInstalls();
    }, WATCH_MS);
  }
}

/** Forgets a failed install's output (the user is trying again or dismissed it). */
export function clearInstallFailure(id: string): void {
  if (states.get(id)?.status !== "failed") return;
  states.delete(id);
  emit();
}

/** For tests: forget everything. */
export function resetInstalls(): void {
  states.clear();
  running.clear();
  watched.clear();
  if (watchTimer !== null) clearTimeout(watchTimer);
  watchTimer = null;
  emit();
}
