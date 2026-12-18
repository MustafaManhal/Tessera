// The attention side effects of `agent:session_changed` (brief 32): debounce, gates, mark, notify, record.
// Wired from listeners.ts on every sessionUpserted; pure decisions live in attention.ts for unit tests.
import { t } from "@tessera/ui";
import { notifications } from "../notify";
import { isPaneLookedAt } from "../notify/service";
import { playSound } from "../native/sound";
import { recordInbox } from "../notify/record";
import type { AppDispatch, RootState } from "../store";
import { clearAgentAttention, setAgentAttention } from "../store/attentionSlice";
import type { AgentSession } from "./types";
import {
  ATTENTION_DEBOUNCE_MS,
  type AttentionKind,
  attentionConfigKey,
  attentionKind,
  configValue,
  isDndActive,
} from "./attention";

interface Api {
  getState(): RootState;
  dispatch: AppDispatch;
}

/** Pending debounced marks, keyed by agent session id (a session can only hold one). */
const pending = new Map<string, ReturnType<typeof setTimeout>>();

function cancel(sessionId: string): void {
  const timer = pending.get(sessionId);
  if (timer) clearTimeout(timer);
  pending.delete(sessionId);
}

/** The project mute for a task id: task → project → is_muted. Unknown tasks are not muted. */
export function projectMuted(state: RootState, taskId: string | null): boolean {
  if (!taskId) return false;
  const task = state.projects.tasks[taskId];
  if (!task) return false;
  return state.projects.projects[task.project_id]?.is_muted === true;
}

/** The config switch for a kind; missing config means the default (on). */
function settingOn(state: RootState, kind: AttentionKind): boolean {
  const value = configValue(state.config.values, `notifications.${attentionConfigKey(kind)}`);
  return typeof value === "boolean" ? value : true;
}

/**
 * The sound for a finished or waiting agent. It plays whether or not the user is looking at the pane (a finished
 * agent is worth hearing), and follows the sound switch, the project mute and do-not-disturb.
 */
function chime(state: RootState, session: AgentSession, kind: AttentionKind): void {
  if (session.status !== (kind === "needs_input" ? "needs_input" : "idle")) return;
  if (projectMuted(state, session.task_id) || !settingOn(state, kind)) return;
  if (isDndActive(configValue(state.config.values, "notifications.dnd-until"), Math.floor(Date.now() / 1000))) return;
  if (configValue(state.config.values, "notifications.sound") === false) return;
  const name = configValue(state.config.values, "notifications.sound-name");
  void playSound(typeof name === "string" && name ? name : "default");
}

/** Re-checks every gate at fire time — the world may have changed during the debounce. */
function stillRelevant(state: RootState, session: AgentSession, kind: AttentionKind): boolean {
  if (!session.pane_id || !state.layout.panes[session.pane_id]) return false;
  if (session.status !== (kind === "needs_input" ? "needs_input" : "idle")) return false;
  if (isPaneLookedAt(state, session.pane_id)) return false;
  if (projectMuted(state, session.task_id)) return false;
  if (!settingOn(state, kind)) return false;
  return true;
}

function fire(api: Api, sessionId: string, kind: AttentionKind): void {
  pending.delete(sessionId);
  const state = api.getState();
  const session = state.agentSessions.sessions[sessionId];
  if (!session) return;
  chime(state, session, kind);
  // Every finished or waiting agent is kept in the notifications list, even when the user was looking at it; the
  // ring, badge and OS notification below are only for an agent the user is not looking at.
  const message = session.status_message?.trim() || "";
  const statusNow = session.status === (kind === "needs_input" ? "needs_input" : "idle");
  if (statusNow && !projectMuted(state, session.task_id)) {
    void recordInbox({
      source: "agent",
      taskId: session.task_id,
      paneSessionId: session.pane_session_id,
      title: t("attention.inboxTitle", { agent: session.agent_id }),
      body: message || t(kind === "needs_input" ? "attention.agentNeedsInput" : "attention.agentDone"),
      // A finished turn the user watched happen is history; a question is always worth an unread mark.
      read: kind === "done" && !!session.pane_id && isPaneLookedAt(state, session.pane_id),
    });
  }
  if (!stillRelevant(state, session, kind)) return;
  const paneId = session.pane_id as string;
  const text = session.status_message?.trim() || "";
  api.dispatch(
    setAgentAttention({
      agentSessionId: session.id,
      kind,
      text,
      paneId,
      taskId: session.task_id,
      at: Date.now(),
    }),
  );
  // The OS notification goes through the usual service (throttled, permission-aware); DND is applied there.
  notifications().notify({
    paneId,
    title: "",
    body: text || t(kind === "needs_input" ? "attention.agentNeedsInput" : "attention.agentDone"),
    badge: "notification",
    source: "agent",
  });
}

/**
 * One session change in, attention decisions out. `previous` is the row before this change (undefined for a new
 * session). Marks are debounced per session; a session that moves on before the timer fires never pings.
 */
export function agentAttentionEffect(session: AgentSession, previous: AgentSession | undefined, api: Api): void {
  // An agent that ends in an error is always reported in the notifications list.
  if (session.status === "error" && previous?.status !== "error") {
    void recordInbox({
      source: "agent-error",
      taskId: session.task_id,
      paneSessionId: session.pane_session_id,
      title: t("inbox.agentError", { agent: session.agent_id }),
      body: session.status_message?.trim() || t("inbox.agentErrorBody"),
    });
  }
  const kind = attentionKind(session.status, previous?.status);
  // The same status again (a message or source update) neither starts nor cancels anything.
  if (kind === null && previous?.status === session.status) return;
  if (kind === null) {
    // The status moved on (working again, exited, ...): drop this session's pending mark and any live one.
    cancel(session.id);
    if (session.pane_id) {
      api.dispatch(clearAgentAttention({ paneId: session.pane_id, agentSessionId: session.id }));
    }
    return;
  }
  // Re-qualifying while a mark is pending restarts the debounce (the latest transition wins).
  cancel(session.id);
  const timer = setTimeout(() => fire(api, session.id, kind), ATTENTION_DEBOUNCE_MS);
  pending.set(session.id, timer);
}

/** Test hook: pending debounce timers (a leaked one would ping after the test). */
export function pendingAttention(): number {
  return pending.size;
}

/** A typed agent must have worked this long before its stop is worth a sound (a redraw or a short reply is not). */
export const TYPED_WORK_MS = 4000;

/** Panes whose typed agent reports its own turns through hooks (Claude Code): no guessing from the output there. */
const hookedPanes = new Set<string>();

/** Agents that report through Tessera's launch hooks when typed into a shell (`claude --settings`). */
const HOOKED_PROGRAMS = new Set(["claude", "claude.exe"]);

/**
 * An agent typed into a shell pane reported through its hook (Claude Code's `Stop`, `Notification`,
 * `UserPromptSubmit`, from `pane_agent_commands::typed_hook`). `Stop` is the end of its turn: the finish sound and
 * notification. `Notification` is a question (a permission): the needs-you sound and notification; the reminder
 * Claude sends after a minute of waiting is left out (the user was told at `Stop`).
 */
export function typedAgentHook(api: Api, paneId: string, event: string, message: string): void {
  hookedPanes.add(paneId);
  if (event === "Stop") announceTypedAgent(api, paneId, "done", "");
  else if (event === "Notification" && !/waiting for your input/i.test(message))
    announceTypedAgent(api, paneId, "needs_input", message);
}

/**
 * An agent typed into a shell pane stopped writing output (`agentBusy.ts`). Only for agents without hooks: a pause
 * in the output is a guess, and Claude Code (which pauses mid-turn while a tool runs) reports its real end instead.
 */
export function typedAgentStopped(api: Api, paneId: string, workedMs: number): void {
  if (workedMs < TYPED_WORK_MS || hookedPanes.has(paneId)) return;
  const program = api.getState().layout.panes[paneId]?.runningProcess?.toLowerCase() ?? "";
  if (HOOKED_PROGRAMS.has(program.split(/[\\/]/).at(-1) ?? "")) return;
  announceTypedAgent(api, paneId, "done", "");
}

/**
 * The sound, the notifications-list row, the badge and the OS notification for a typed agent. The same gates as a
 * launched agent apply: the done or needs-you switch, the project mute, the sound switch and do-not-disturb. The sound
 * plays even while the user looks at the pane; the badge and OS notification only when they do not.
 */
function announceTypedAgent(api: Api, paneId: string, kind: AttentionKind, message: string): void {
  const state = api.getState();
  const pane = state.layout.panes[paneId];
  if (!pane) return;
  const taskId = pane.taskId ?? null;
  if (projectMuted(state, taskId) || !settingOn(state, kind)) return;
  const dnd = isDndActive(configValue(state.config.values, "notifications.dnd-until"), Math.floor(Date.now() / 1000));
  if (!dnd && configValue(state.config.values, "notifications.sound") !== false) {
    const name = configValue(state.config.values, "notifications.sound-name");
    void playSound(typeof name === "string" && name ? name : "default");
  }
  const agent = pane.runningProcess || t("attention.typedAgent");
  const body = message.trim() || t(kind === "needs_input" ? "attention.agentNeedsInput" : "attention.agentDone");
  const lookedAt = isPaneLookedAt(state, paneId);
  void recordInbox({
    source: "agent",
    taskId,
    title: t("attention.inboxTitle", { agent }),
    body,
    // A question is always worth an unread mark; a finish the user watched is history.
    read: kind === "done" && lookedAt,
  });
  if (lookedAt) return;
  notifications().notify({ paneId, title: "", body, badge: "notification", source: "agent" });
}
