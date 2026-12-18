// The ports panel (M14.11): the TCP ports this user's processes listen on, and stopping one. In a browser (tests, the
// gallery) a small fixed sample answers, and stopping removes the port from it.
import { commands, unwrap } from "@tessera/ipc";
import { isNativeRuntime } from "../native/runtime";

export interface PortListener {
  port: number;
  pid: number;
  /** The program's name, empty when unknown. */
  command: string;
  /** Only on the loopback address. */
  local_only: boolean;
}

let sample: PortListener[] = [
  { port: 4000, pid: 4101, command: "node", local_only: false },
  { port: 5173, pid: 5102, command: "node", local_only: true },
  { port: 7000, pid: 320, command: "ControlCenter", local_only: false },
];

export async function listPorts(): Promise<PortListener[]> {
  if (!isNativeRuntime()) return sample.map((listener) => ({ ...listener }));
  return unwrap(commands.portsList());
}

export async function stopPort(port: number, pid: number): Promise<void> {
  if (!isNativeRuntime()) {
    sample = sample.filter((listener) => !(listener.port === port && listener.pid === pid));
    return;
  }
  await unwrap(commands.portStop(port, pid));
}

/** The address a browser opens for a port. */
export const portUrl = (port: number) => `http://localhost:${port}`;

/** The task's ports first (in its order), then the rest by port; `mine` tells which are the task's. */
export function splitPorts(
  listeners: readonly PortListener[],
  taskPorts: readonly number[],
): { mine: PortListener[]; other: PortListener[] } {
  const mine = listeners
    .filter((listener) => taskPorts.includes(listener.port))
    .sort((a, b) => taskPorts.indexOf(a.port) - taskPorts.indexOf(b.port));
  const other = listeners.filter((listener) => !taskPorts.includes(listener.port));
  return { mine, other };
}
