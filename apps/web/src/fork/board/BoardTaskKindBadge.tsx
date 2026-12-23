// fork: semantic task-kind tag (feature / bug / improvement / chore / research) for board cards and detail drawer.
import type { ForkBoardTaskKind } from "@t3tools/contracts";
import {
  BlocksIcon,
  BugIcon,
  CompassIcon,
  SlidersHorizontalIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";

import { useT } from "../../hooks/useT";
import { cn } from "../../lib/utils";

const TASK_KIND_META: Readonly<
  Record<
    ForkBoardTaskKind,
    {
      readonly icon: LucideIcon;
      readonly badgeClassName: string;
    }
  >
> = {
  feature: {
    icon: BlocksIcon,
    badgeClassName: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  bug: {
    icon: BugIcon,
    badgeClassName: "border-red-500/25 bg-red-500/12 text-red-700 dark:text-red-300",
  },
  improvement: {
    icon: SlidersHorizontalIcon,
    badgeClassName:
      "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  chore: {
    icon: WrenchIcon,
    badgeClassName: "border-zinc-500/25 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300",
  },
  research: {
    icon: CompassIcon,
    badgeClassName: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
};

export function boardTaskKindLabel(kind: ForkBoardTaskKind, t: ReturnType<typeof useT>): string {
  switch (kind) {
    case "feature":
      return t("Feature", undefined, "board kind");
    case "bug":
      return t("Bug", undefined, "board kind");
    case "improvement":
      return t("Improvement", undefined, "board kind");
    case "chore":
      return t("Chore", undefined, "board kind");
    case "research":
      return t("Research", undefined, "board kind");
  }
}

interface BoardTaskKindBadgeProps {
  readonly kind: ForkBoardTaskKind;
  readonly size?: "xs" | "sm" | undefined;
  readonly className?: string | undefined;
}

export function BoardTaskKindBadge({ kind, size = "xs", className }: BoardTaskKindBadgeProps) {
  const t = useT();
  const { icon: Icon, badgeClassName } = TASK_KIND_META[kind];
  const label = boardTaskKindLabel(kind, t);

  return (
    <span
      data-board-task-kind={kind}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border font-medium leading-none",
        size === "sm" ? "px-2 py-1 text-xs" : "px-1.5 py-0.5 text-3xs",
        badgeClassName,
        className,
      )}
    >
      <Icon className={size === "sm" ? "size-3" : "size-2.5"} aria-hidden />
      <span>{label}</span>
    </span>
  );
}
