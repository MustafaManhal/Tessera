// What the History view reads: a page of commits, one commit's files, and the branch and remote of a checkout. In the
// app these call git through the backend; in a browser (tests, the gallery) they answer from a small fixed sample.
import { commands, unwrap } from "@tessera/ipc";
import { isNativeRuntime } from "../native/runtime";

export interface HistoryCommit {
  hash: string;
  short: string;
  parents: string[];
  author: string;
  email: string;
  /** Seconds since the Unix epoch. */
  time: number;
  subject: string;
  /** As `git log --decorate` writes them: "HEAD -> main", "origin/main", "tag: v1.0". */
  refs: string[];
  /** Not on the upstream branch yet. */
  unpushed: boolean;
}

export interface HistoryPage {
  commits: HistoryCommit[];
  more: boolean;
  has_upstream: boolean;
}

export interface HistoryFile {
  path: string;
  old_path: string | null;
  status: string;
  added: number | null;
  deleted: number | null;
}

export interface HistoryDetail {
  message: string;
  committer: string | null;
  files: HistoryFile[];
}

export interface RepoSummary {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** The remote's web page (GitHub, GitLab, Bitbucket or any https host), without credentials. */
  web: string | null;
  /** "owner/repo" when the remote names one. */
  slug: string | null;
  /** The host's name for its link: "GitHub", "GitLab", "Bitbucket" or the host. */
  host: string | null;
  changed: number;
}

/** The web page of a git remote URL (`git@github.com:o/r.git`, `https://user:token@github.com/o/r`, `ssh://…`). */
export function remoteWeb(url: string | null | undefined): { web: string; slug: string; host: string } | null {
  if (!url) return null;
  let host = "";
  let path = "";
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(url.trim());
  if (scp) {
    host = scp[1] ?? "";
    path = scp[2] ?? "";
  } else {
    try {
      const parsed = new URL(url.trim());
      if (!["https:", "http:", "ssh:", "git:"].includes(parsed.protocol)) return null;
      host = parsed.hostname;
      path = parsed.pathname;
    } catch {
      return null;
    }
  }
  const slug = path
    .replace(/^\/+/, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
  if (!host || !slug || slug.includes("..")) return null;
  const known: Record<string, string> = {
    "github.com": "GitHub",
    "gitlab.com": "GitLab",
    "bitbucket.org": "Bitbucket",
  };
  return { web: `https://${host}/${slug}`, slug, host: known[host] ?? host };
}

/** The web page of one commit on the remote, where the host has a known address for it. */
export function commitWeb(web: string, hash: string): string {
  return web.includes("bitbucket.org") ? `${web}/commits/${hash}` : `${web}/commit/${hash}`;
}

const SAMPLE: HistoryCommit[] = Array.from({ length: 12 }, (_, i) => ({
  hash: `${(0xabcdef0 + i * 7919).toString(16)}${"0".repeat(33)}`.slice(0, 40),
  short: (0xabcdef0 + i * 7919).toString(16).slice(0, 7),
  parents:
    i === 11
      ? []
      : i === 0
        ? [
            `${(0xabcdef0 + (i + 1) * 7919).toString(16)}${"0".repeat(33)}`.slice(0, 40),
            `${(0xabcdef0 + (i + 2) * 7919).toString(16)}${"0".repeat(33)}`.slice(0, 40),
          ]
        : [`${(0xabcdef0 + (i + 1) * 7919).toString(16)}${"0".repeat(33)}`.slice(0, 40)],
  author: i % 3 === 0 ? "Ada Lovelace" : "Grace Hopper",
  email: "dev@example.com",
  time: Math.floor(Date.now() / 1000) - i * 5400 - (i > 4 ? 86400 * i : 0),
  subject: [
    "feat: history view lists the commits of the focused folder",
    "fix: the agent menu opens with its list at once",
    "docs: release notes",
    "refactor: one place for the remote's web address",
    "test: commit detail files",
    "chore: bump version",
    "feat: board and prompt library can be turned off",
    "fix: review panel empty state",
    "style: quieter details sidebar",
    "feat: first steps",
    "chore: tooling",
    "Initial commit",
  ][i] as string,
  refs: i === 0 ? ["HEAD -> main"] : i === 2 ? ["origin/main", "tag: v0.1.25"] : [],
  unpushed: i < 2,
}));

export async function readHistory(path: string, skip: number, limit: number): Promise<HistoryPage> {
  if (!isNativeRuntime()) {
    const commits = SAMPLE.slice(skip, skip + limit);
    return { commits, more: skip + limit < SAMPLE.length, has_upstream: true };
  }
  return (await unwrap(commands.gitLog(path, skip, limit))) as HistoryPage;
}

export async function readCommit(path: string, hash: string): Promise<HistoryDetail> {
  if (!isNativeRuntime()) {
    const commit = SAMPLE.find((c) => c.hash === hash);
    return {
      message: `${commit?.subject ?? ""}\n\nA longer explanation of the change.`,
      committer: null,
      files: [
        { path: "src/history/HistoryView.tsx", old_path: null, status: "A", added: 210, deleted: null },
        { path: "src/shell/Sidebar.tsx", old_path: null, status: "M", added: 4, deleted: 1 },
        { path: "assets/logo.png", old_path: null, status: "M", added: null, deleted: null },
      ].map((f) => ({ ...f, deleted: f.deleted ?? (f.added === null ? null : 0) })),
    };
  }
  return (await unwrap(commands.gitCommitDetail(path, hash))) as HistoryDetail;
}

export interface CommitFileDiff {
  base_text: string | null;
  head_text: string | null;
  too_large: boolean;
  binary: boolean;
}

/** One file before and after a commit, for the diff viewer (M14.10). */
export async function readCommitFileDiff(
  path: string,
  hash: string,
  file: HistoryFile,
  parentIndex = 1,
): Promise<CommitFileDiff> {
  if (!isNativeRuntime()) {
    if (file.path.endsWith(".png")) return { base_text: null, head_text: null, too_large: false, binary: true };
    const before =
      file.status === "A"
        ? ""
        : parentIndex === 2
          ? "export function Sidebar() {\n  return <section />;\n}\n"
          : "export function Sidebar() {\n  return null;\n}\n";
    const after = "export function Sidebar() {\n  return <aside />;\n}\n";
    return { base_text: before, head_text: after, too_large: false, binary: false };
  }
  const diff = await unwrap(commands.gitCommitFileDiff(path, hash, file.path, file.old_path, parentIndex));
  return { base_text: diff.base_text, head_text: diff.head_text, too_large: diff.too_large, binary: diff.binary };
}

export async function readRepo(path: string): Promise<RepoSummary> {
  if (!isNativeRuntime()) {
    return {
      branch: "main",
      upstream: "origin/main",
      ahead: 2,
      behind: 0,
      web: "https://github.com/example/tessera",
      slug: "example/tessera",
      host: "GitHub",
      changed: 1,
    };
  }
  const [status, info] = await Promise.all([
    unwrap(commands.gitStatus(path)),
    unwrap(commands.gitRepoInfo(path)).catch(() => null),
  ]);
  const remote = remoteWeb(info?.remote_url);
  return {
    branch: status.branch,
    upstream: status.upstream,
    ahead: status.ahead,
    behind: status.behind,
    web: remote?.web ?? null,
    slug: remote?.slug ?? null,
    host: remote?.host ?? null,
    changed: status.files.length,
  };
}
