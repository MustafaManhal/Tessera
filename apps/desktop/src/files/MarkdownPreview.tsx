// The Markdown preview (M14.15): a Markdown file from the Files view, read in place. Links to the web open in the
// browser; a link to another Markdown file of the folder opens it here; any other relative link opens in the editor.
// Rendered from a parsed tree with React elements only (see markdown.ts).
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, IconButton, Icons, t } from "@tessera/ui";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { commands, unwrap } from "@tessera/ipc";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isNativeRuntime } from "../native/runtime";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { setMarkdownPreview } from "../store/uiSlice";
import { openExternal, openInEditor } from "../terminal/open";
import { type Block, type Inline, isRelativeImageHref, parseMarkdown } from "./markdown";

const SAMPLE = `# Sample project

A **demo** project with \`pnpm\` scripts. See [the setup guide](docs/setup.md) or [the site](https://example.com).

## Getting started

1. Install the packages
2. Run \`pnpm dev\`

- [x] Tests
- [ ] Docs

> Works on macOS and Windows.

| Script | What it does |
| --- | --- |
| dev | Starts the server |

\`\`\`sh
pnpm dev
\`\`\`
`;

export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(path);
}

export function MarkdownPreviewHost() {
  const path = useAppSelector((state) => state.ui.markdownPreview);
  const dispatch = useAppDispatch();
  return path ? (
    <MarkdownPreviewDialog key={path} path={path} onClose={() => dispatch(setMarkdownPreview(null))} />
  ) : null;
}

async function readText(path: string): Promise<string> {
  if (!isNativeRuntime()) return SAMPLE;
  return unwrap(commands.fileReadText(path));
}

const dirname = (path: string) => path.replace(/[\\/][^\\/]*$/, "");

/** `href` relative to the folder of `from`, with `.` and `..` resolved; the same separator as `from`. */
export function resolveRelative(from: string, href: string): string {
  const separator = from.includes("\\") && !from.includes("/") ? "\\" : "/";
  const parts = dirname(from).split(/[\\/]/);
  for (const part of href.split(/[?#]/)[0]?.split("/") ?? []) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(decodeURIComponent(part));
  }
  return parts.join(separator);
}

export function MarkdownPreviewDialog({ path, onClose }: { path: string; onClose: () => void }) {
  const [current, setCurrent] = useState(path);
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    setText(null);
    setFailed(null);
    let alive = true;
    readText(current)
      .then((value) => alive && setText(value))
      .catch((cause: unknown) => alive && setFailed(cause instanceof Error ? cause.message : String(cause)));
    return () => {
      alive = false;
    };
  }, [current]);
  const blocks = useMemo(() => (text === null ? [] : parseMarkdown(text)), [text]);

  const follow = (href: string) => {
    if (/^https?:\/\/|^mailto:/i.test(href)) {
      void openExternal(href);
    } else if (href.startsWith("#") || /^[a-z][a-z\d+.-]*:/i.test(href)) {
      // An anchor in the page or another scheme: nothing to open.
    } else {
      const target = resolveRelative(current, href);
      if (isMarkdownPath(target)) setCurrent(target);
      else openInEditor(target, 1);
    }
  };

  const name = current.split(/[\\/]/).at(-1) ?? current;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        data-markdown-preview={name}
        className="h-[85vh] max-w-[min(90vw,52rem)] gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border py-2 ps-4 pe-12">
          {current !== path && (
            <IconButton size="sm" icon={Icons.ArrowLeft} label={t("browser.back")} onClick={() => setCurrent(path)} />
          )}
          <Icons.FileText size={14} aria-hidden className="shrink-0 text-muted" />
          <DialogTitle className="m-0 min-w-0 flex-1 truncate text-sm font-semibold" title={current}>
            {name}
          </DialogTitle>
          <Button size="sm" variant="ghost" icon={Icons.SquarePen} onClick={() => openInEditor(current, 1)}>
            {t("review.editor")}
          </Button>
        </div>
        <article
          className="min-h-0 flex-1 overflow-y-auto px-8 py-6 text-base leading-relaxed text-fg"
          data-markdown-body
        >
          {failed ? (
            <p className="m-0 text-st-error">{failed}</p>
          ) : text === null ? (
            <p className="m-0 text-muted">{t("panel.loading")}</p>
          ) : (
            <Blocks blocks={blocks} follow={follow} from={current} />
          )}
        </article>
        <DialogDescription className="sr-only">{current}</DialogDescription>
      </DialogContent>
    </Dialog>
  );
}

const HEADING_CLASS = [
  "mt-6 mb-3 border-b border-border pb-2 text-2xl font-semibold first:mt-0",
  "mt-6 mb-3 border-b border-border pb-1.5 text-xl font-semibold first:mt-0",
  "mt-5 mb-2 text-lg font-semibold first:mt-0",
  "mt-4 mb-2 text-base font-semibold first:mt-0",
  "mt-4 mb-2 text-sm font-semibold first:mt-0",
  "mt-4 mb-2 text-sm font-semibold text-muted first:mt-0",
];

function Blocks({ blocks, follow, from }: { blocks: Block[]; follow: (href: string) => void; from: string }) {
  return (
    <>
      {blocks.map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: blocks of one parse never reorder.
        <BlockView key={index} block={block} follow={follow} from={from} />
      ))}
    </>
  );
}

function BlockView({ block, follow, from }: { block: Block; follow: (href: string) => void; from: string }): ReactNode {
  const inline = (children: Inline[]) => <Inlines nodes={children} follow={follow} from={from} />;
  switch (block.kind) {
    case "heading": {
      const Tag = `h${block.level}` as const;
      return <Tag className={HEADING_CLASS[block.level - 1]}>{inline(block.children)}</Tag>;
    }
    case "paragraph":
      return <p className="my-3">{inline(block.children)}</p>;
    case "code":
      return (
        <pre className="my-3 overflow-x-auto rounded-md bg-surface-2 p-3 font-mono text-sm" data-lang={block.lang}>
          <code>{block.text}</code>
        </pre>
      );
    case "quote":
      return (
        <blockquote className="my-3 border-s-4 border-border ps-4 text-muted">
          <Blocks blocks={block.children} follow={follow} from={from} />
        </blockquote>
      );
    case "rule":
      return <hr className="my-6 border-0 border-t border-border" />;
    case "list": {
      const items = block.items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: items of one parse never reorder.
        <li key={index} className={item.checked === null ? "my-1" : "my-1 list-none"}>
          {item.checked !== null && (
            <input type="checkbox" checked={item.checked} readOnly disabled className="me-2 -ms-5 align-middle" />
          )}
          {inline(item.children)}
          {item.nested.length > 0 && <Blocks blocks={item.nested} follow={follow} from={from} />}
        </li>
      ));
      return block.ordered ? (
        <ol start={block.start} className="my-3 list-decimal ps-6">
          {items}
        </ol>
      ) : (
        <ul className="my-3 list-disc ps-6">{items}</ul>
      );
    }
    case "table":
      return (
        <div className="my-3 overflow-x-auto">
          <table className="border-collapse text-sm">
            <thead>
              <tr>
                {block.header.map((cell, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: columns of one parse never reorder.
                  <th key={index} className="border border-border bg-surface-2 px-3 py-1.5 text-start font-semibold">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows of one parse never reorder.
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: columns of one parse never reorder.
                    <td key={index} className="border border-border px-3 py-1.5">
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

function Inlines({ nodes, follow, from }: { nodes: Inline[]; follow: (href: string) => void; from: string }) {
  const imageOccurrences = new Map<string, number>();
  return (
    <>
      {nodes.map((node, index) => {
        switch (node.kind) {
          case "text":
            // biome-ignore lint/suspicious/noArrayIndexKey: inline runs of one parse never reorder.
            return <span key={index}>{node.text}</span>;
          case "code":
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: inline runs of one parse never reorder.
              <code key={index} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.9em]">
                {node.text}
              </code>
            );
          case "strong":
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: inline runs of one parse never reorder.
              <strong key={index} className="font-semibold">
                <Inlines nodes={node.children} follow={follow} from={from} />
              </strong>
            );
          case "em":
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: inline runs of one parse never reorder.
              <em key={index}>
                <Inlines nodes={node.children} follow={follow} from={from} />
              </em>
            );
          case "del":
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: inline runs of one parse never reorder.
              <del key={index}>
                <Inlines nodes={node.children} follow={follow} from={from} />
              </del>
            );
          case "link":
            return (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: inline runs of one parse never reorder.
                key={index}
                type="button"
                title={node.href}
                data-markdown-link={node.href}
                className="cursor-pointer border-0 bg-transparent p-0 text-accent-ink underline underline-offset-2"
                onClick={() => follow(node.href)}
              >
                <Inlines nodes={node.children} follow={follow} from={from} />
              </button>
            );
          case "image": {
            const occurrence = imageOccurrences.get(node.href) ?? 0;
            imageOccurrences.set(node.href, occurrence + 1);
            return (
              <ImageInline
                key={`${from}:${node.href}:${occurrence}`}
                from={from}
                href={node.href}
                alt={node.alt}
                follow={follow}
              />
            );
          }
        }
        return null;
      })}
    </>
  );
}

function ImageInline({
  from,
  href,
  alt,
  follow,
}: {
  from: string;
  href: string;
  alt: string;
  follow: (href: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const path = isRelativeImageHref(href) ? resolveRelative(from, href) : null;
  const src = path && isNativeRuntime() ? convertFileSrc(path) : null;
  return (
    <button
      type="button"
      title={href}
      data-markdown-image={href}
      className="inline cursor-pointer border-0 bg-transparent p-0 text-accent-ink underline underline-offset-2"
      onClick={() => follow(href)}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="inline max-h-96 max-w-full align-middle"
          onError={() => setFailed(true)}
        />
      ) : (
        alt || href
      )}
    </button>
  );
}
