import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RootState } from "../../src/store";

// A typed agent (one typed into a shell pane, or started from the agent menu). Claude Code reports its turn's end and
// its questions through hooks: the sound plays then, never at a pause in the output. An agent without hooks still
// gets the guess from its output: after real work, the sound plays, the notifications list keeps it, and an OS
// notification goes out when the user looks elsewhere.

const played: string[] = [];
const notified: { paneId: string; body: string }[] = [];
const recorded: { title: string; read?: boolean }[] = [];
vi.mock("../../src/native/sound", () => ({ playSound: async (name: string) => void played.push(name) }));
vi.mock("../../src/notify", () => ({
  notifications: () => ({ notify: (notice: { paneId: string; body: string }) => void notified.push(notice) }),
}));
vi.mock("../../src/notify/record", () => ({
  recordInbox: async (entry: { title: string; read?: boolean }) => void recorded.push(entry),
}));

const { TYPED_WORK_MS, typedAgentHook, typedAgentStopped } = await import("../../src/agents/attentionEngine");

function state(
  options: { focused?: boolean; config?: Record<string, unknown>; muted?: boolean; program?: string } = {},
): RootState {
  return {
    ui: { windowFocused: options.focused ?? false },
    layout: {
      activeTab: "t1",
      tabs: [{ id: "t1", focusedPane: "p1", zoomedPane: null, root: { type: "pane", id: "p1" } }],
      panes: {
        p1: { taskId: "task1", runningProcess: options.program ?? "codex", cwd: "~" },
        p2: { taskId: "task1", runningProcess: "claude", cwd: "~" },
      },
    },
    config: { values: options.config ?? {} },
    projects: {
      tasks: { task1: { project_id: "prj" } },
      projects: { prj: { is_muted: options.muted ?? false } },
    },
  } as unknown as RootState;
}

const api = (s: RootState) => ({ getState: () => s, dispatch: vi.fn() as never });

describe("typedAgentStopped", () => {
  beforeEach(() => {
    played.length = 0;
    notified.length = 0;
    recorded.length = 0;
  });

  it("chimes, records and notifies after real work while the user looks elsewhere", () => {
    typedAgentStopped(api(state()), "p1", TYPED_WORK_MS + 1);
    expect(played).toEqual(["default"]);
    expect(notified).toHaveLength(1);
    expect(recorded[0]?.title).toContain("codex");
  });

  it("a short burst of output is not a finished turn", () => {
    typedAgentStopped(api(state()), "p1", TYPED_WORK_MS - 1);
    expect(played).toEqual([]);
    expect(notified).toEqual([]);
  });

  it("follows the sound choice, the sound switch, the done switch and the project mute", () => {
    typedAgentStopped(api(state({ config: { notifications: { "sound-name": "glass" } } })), "p1", TYPED_WORK_MS);
    expect(played).toEqual(["glass"]);
    typedAgentStopped(api(state({ config: { notifications: { sound: false } } })), "p1", TYPED_WORK_MS);
    expect(played).toEqual(["glass"]);
    expect(notified).toHaveLength(2);
    typedAgentStopped(api(state({ config: { notifications: { "agent-done": false } } })), "p1", TYPED_WORK_MS);
    typedAgentStopped(api(state({ muted: true })), "p1", TYPED_WORK_MS);
    expect(notified).toHaveLength(2);
  });

  it("while the user looks at the pane: the sound, but no OS notification", () => {
    typedAgentStopped(api(state({ focused: true })), "p1", TYPED_WORK_MS);
    expect(played).toEqual(["default"]);
    expect(notified).toEqual([]);
    expect(recorded[0]?.read).toBe(true);
  });
});

describe("typed Claude Code through its hooks", () => {
  beforeEach(() => {
    played.length = 0;
    notified.length = 0;
    recorded.length = 0;
  });

  it("a pause in Claude's output is not its end: no sound", () => {
    typedAgentStopped(api(state({ program: "claude" })), "p1", TYPED_WORK_MS * 10);
    expect(played).toEqual([]);
    expect(notified).toEqual([]);
  });

  it("Stop chimes and notifies; a permission question too; the one-minute reminder does not", () => {
    const s = state();
    typedAgentHook(api(s), "p2", "UserPromptSubmit", "");
    expect(played).toEqual([]);
    typedAgentHook(api(s), "p2", "Stop", "");
    expect(played).toEqual(["default"]);
    expect(notified).toHaveLength(1);
    typedAgentHook(api(s), "p2", "Notification", "Claude needs your permission to use Bash");
    expect(played).toHaveLength(2);
    expect(notified[1]?.body).toBe("Claude needs your permission to use Bash");
    expect(recorded[1]?.read).toBe(false);
    typedAgentHook(api(s), "p2", "Notification", "Claude is waiting for your input");
    expect(played).toHaveLength(2);
    // Once the pane reports through hooks, a pause never chimes there.
    typedAgentStopped(api(s), "p2", TYPED_WORK_MS * 10);
    expect(played).toHaveLength(2);
  });
});
