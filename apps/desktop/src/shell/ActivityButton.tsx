// One big icon in the activity bar (modern layout): a tooltip with the name and shortcut on the right, and a bar on
// the inner edge while the view it opens is showing.
import { cn, type LucideIcon, Tooltip } from "@tessera/ui";
import type { ComponentProps } from "react";

export interface ActivityButtonProps extends Omit<ComponentProps<"button">, "children" | "aria-label"> {
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  /** The view this button opens is showing (a toggle: `aria-pressed`). Leave out for a plain button. */
  active?: boolean;
}

export function ActivityButton({ icon: Icon, label, shortcut, active, className, ...props }: ActivityButtonProps) {
  return (
    <Tooltip label={label} shortcut={shortcut} side="right">
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        className={cn(
          "relative grid size-10 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-focus",
          active &&
            "text-fg before:absolute before:inset-y-2 before:-start-1 before:w-0.5 before:rounded-full before:bg-accent-ink before:content-['']",
          className,
        )}
        {...props}
      >
        <Icon size={20} aria-hidden />
      </button>
    </Tooltip>
  );
}
