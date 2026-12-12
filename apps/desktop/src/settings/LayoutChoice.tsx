// Settings, Appearance, Layout: modern (activity bar on the left, details on the right) or classic (the layout from
// before), each drawn as a small window so the difference shows at a glance.
import { cn, t } from "@tessera/ui";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { setShellLayout } from "../store/uiSlice";
import type { ShellLayout } from "../shell/shellPrefs";
import { PageParts } from "./PageParts";

function Thumbnail({ layout }: { layout: ShellLayout }) {
  const line = (width: string) => <span className={cn("h-1 rounded-full bg-muted/60", width)} />;
  return (
    <span aria-hidden className="flex h-24 flex-col overflow-hidden rounded-md border border-border bg-bg">
      <span className="h-3 shrink-0 border-b border-border bg-titlebar" />
      <span className="flex min-h-0 flex-1">
        {layout === "modern" && (
          <span className="flex w-3.5 shrink-0 flex-col items-center gap-1 border-e border-border bg-titlebar py-1">
            <span className="size-1.5 rounded-sm bg-accent-ink" />
            <span className="size-1.5 rounded-sm bg-muted/60" />
            <span className="size-1.5 rounded-sm bg-muted/60" />
          </span>
        )}
        <span className="flex w-[28%] flex-col gap-1 border-e border-border bg-sidebar p-1.5">
          {line("w-3/4")}
          {line("w-1/2")}
          {line("w-2/3")}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1 bg-term-bg p-1.5">
          {line("w-1/2")}
          {line("w-3/4")}
        </span>
        {layout === "modern" && (
          <span className="flex w-[22%] flex-col gap-1 border-s border-border bg-sidebar p-1.5">
            {line("w-2/3")}
            {line("w-1/2")}
          </span>
        )}
      </span>
      <span className="h-2 shrink-0 border-t border-border bg-statusbar" />
    </span>
  );
}

export function LayoutChoice() {
  const dispatch = useAppDispatch();
  const current = useAppSelector((state) => state.ui.shell.layout);
  const options: ShellLayout[] = ["modern", "classic"];
  return (
    <PageParts.Card title={t("layout.setting")} lede={t("layout.settingHint")} data-setting="shell.layout">
      <div role="radiogroup" aria-label={t("layout.setting")} className="grid grid-cols-2 gap-3 py-4 sm:max-w-md">
        {options.map((option) => (
          // biome-ignore lint/a11y/useSemanticElements: a card with a picture; the theme cards use the same pattern.
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={current === option}
            data-layout-option={option}
            onClick={() => dispatch(setShellLayout(option))}
            className={cn(
              "flex cursor-pointer flex-col gap-2 rounded-lg border bg-transparent p-2 text-start focus-visible:outline-2 focus-visible:outline-focus",
              current === option
                ? "border-accent-ink ring-1 ring-accent-ink"
                : "border-border hover:border-border-strong",
            )}
          >
            <Thumbnail layout={option} />
            <span className="text-sm font-medium">{t(option === "modern" ? "layout.modern" : "layout.classic")}</span>
          </button>
        ))}
      </div>
    </PageParts.Card>
  );
}
