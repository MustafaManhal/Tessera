import { commands, unwrap } from "@tessera/ipc";
import { isNativeRuntime } from "../native/runtime";

export interface ClaudeTeamMember {
  name: string;
  agentId: string;
  agentType: string | null;
}

const BROWSER_FIXTURE: ClaudeTeamMember[] = [
  { name: "team-lead", agentId: "team-lead@session-fixture-", agentType: "team-lead" },
  { name: "researcher", agentId: "researcher@session-fixture-", agentType: "Explore" },
];

export async function claudeTeamMembers(sessionId: string): Promise<ClaudeTeamMember[] | null> {
  if (!isNativeRuntime()) return sessionId.startsWith("fixture-") ? BROWSER_FIXTURE : null;
  return unwrap(commands.claudeTeamMembers(sessionId));
}
