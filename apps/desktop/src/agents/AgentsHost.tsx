// Mounted once in the Shell: follows `agent:session_changed` so every agent pane (and the sidebar later) sees the
// backend's status without polling, and holds the "Start agent in this task" picker. The launch flow is in launch.ts.
import { useStore } from "react-redux";
import { useEffect } from "react";
import { announce } from "../store/uiSlice";
import { useAppDispatch } from "../store/hooks";
import type { RootState } from "../store";
import { agentsClient } from "./service";
import { AgentPicker } from "./AgentPicker";
import { sessionUpserted } from "./sessionsSlice";
import { isTauri } from "@tauri-apps/api/core";
import { typedAgentHook } from "./attentionEngine";

export function AgentsHost() {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  useEffect(
    () =>
      agentsClient().onSessionChanged((session) => {
        const before = store.getState().agentSessions.sessions[session.id]?.status;
        dispatch(sessionUpserted(session));
        // Screen readers hear only the states that ask for the user (brief 31): needs_input and error.
        if (session.status !== before && (session.status === "needs_input" || session.status === "error")) {
          dispatch(
            announce(
              session.status === "needs_input"
                ? session.status_message
                  ? `Agent needs you: ${session.status_message}`
                  : "An agent needs you."
                : "An agent reported an error.",
            ),
          );
        }
      }),
    [dispatch, store],
  );
  // An agent typed into a shell pane reports its turns through Tessera's hooks (`typed-agent-hook`, Claude Code).
  useEffect(() => {
    if (!isTauri()) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ pane_id: string; event: string; message: string }>("typed-agent-hook", ({ payload }) =>
          typedAgentHook({ getState: store.getState, dispatch }, payload.pane_id, payload.event, payload.message ?? ""),
        ),
      )
      .then((unlisten) => {
        if (cancelled) unlisten();
        else stop = unlisten;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [dispatch, store]);
  return <AgentPicker />;
}
