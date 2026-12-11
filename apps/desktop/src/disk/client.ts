// Disk usage and clean build files (M14.17). In a browser (tests, the gallery) a fixed sample answers, and cleaning
// empties its ignored part.
import { commands, unwrap } from "@tessera/ipc";
import { t } from "@tessera/ui";
import { isNativeRuntime } from "../native/runtime";

export interface DiskUsage {
  root: string;
  total: number;
  ignored: number;
}

export function requireDiskBytes(bytes: number | null): number {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) throw new Error(t("disk.invalidResult"));
  return bytes;
}

export function projectForFolder<T extends { id: string; path: string }>(
  cwd: string,
  projects: readonly T[],
  caseInsensitive = false,
): T | undefined {
  const normalise = (path: string) => {
    const value = path.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
    return caseInsensitive ? value.toLocaleLowerCase() : value;
  };
  const folder = normalise(cwd);
  return projects
    .filter((project) => {
      const root = normalise(project.path);
      return root === "/" ? folder.startsWith("/") : folder === root || folder.startsWith(`${root}/`);
    })
    .sort((a, b) => normalise(b.path).length - normalise(a.path).length)[0];
}

let sampleIgnored = 812 * 1024 * 1024;

export async function readDiskUsage(path: string, projectId: string | null): Promise<DiskUsage> {
  if (!isNativeRuntime()) return { root: path, total: sampleIgnored + 46 * 1024 * 1024, ignored: sampleIgnored };
  const usage = unwrap(await commands.diskUsage(path, projectId));
  return { root: usage.root, total: requireDiskBytes(usage.total), ignored: requireDiskBytes(usage.ignored) };
}

export async function cleanBuildFiles(path: string, projectId: string | null): Promise<number> {
  if (!isNativeRuntime()) {
    const freed = sampleIgnored;
    sampleIgnored = 0;
    return freed;
  }
  return requireDiskBytes(unwrap(await commands.cleanBuildFiles(path, projectId)));
}

/** Bytes for people: "812 MB", "1.4 GB", "120 KB". */
export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = value >= 10 || unit === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}
