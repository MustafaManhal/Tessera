// Project environment variables (M14.16): set for every shell and agent of the project's tasks. Edited as `.env`
// lines (NAME=value, # comments and blank lines ignored). In a browser a map in memory stands in for the database.
import { commands, unwrap } from "@tessera/ipc";
import { isNativeRuntime } from "../native/runtime";

export interface EnvVar {
  name: string;
  value: string;
}

const memory = new Map<string, EnvVar[]>();

export async function readProjectEnv(projectId: string): Promise<EnvVar[]> {
  if (!isNativeRuntime()) return memory.get(projectId) ?? [];
  return unwrap(commands.projectEnvGet(projectId));
}

export async function writeProjectEnv(projectId: string, vars: EnvVar[]): Promise<void> {
  if (!isNativeRuntime()) {
    memory.set(projectId, vars);
    return;
  }
  await unwrap(commands.projectEnvSet(projectId, vars));
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The variables in `.env` text, or the 1-based line numbers that are not `NAME=value`. Later lines win. */
export function parseEnvText(text: string): { vars: EnvVar[]; bad: number[] } {
  const byName = new Map<string, string>();
  const bad: number[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const body = line.startsWith("export ") ? line.slice(7).trim() : line;
    const equals = body.indexOf("=");
    const name = equals > 0 ? body.slice(0, equals).trim() : "";
    if (!NAME.test(name)) {
      bad.push(index + 1);
      return;
    }
    let value = body.slice(equals + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    byName.set(name, value);
  });
  return { vars: [...byName].map(([name, value]) => ({ name, value })), bad };
}

/** The variables as `.env` lines. */
export function envText(vars: readonly EnvVar[]): string {
  return vars.map((v) => `${v.name}=${/\s|#/.test(v.value) ? JSON.stringify(v.value) : v.value}`).join("\n");
}
