// fork: clean project icon + colored text label (no pill border/fill) aligned with sidebar ProjectFavicon identity.
import type { ProjectIconColor } from "@t3tools/contracts";

import { ProjectFavicon, type ProjectFaviconProject } from "../../components/ProjectFavicon";
import { ProjectMonogram } from "../../components/ProjectMonogram";
import { cn } from "../../lib/utils";
import { deriveProjectIdentity } from "../../projectIdentity";

export interface BoardProjectVisual {
  readonly primary: ProjectFaviconProject;
  readonly fallbacks: ReadonlyArray<ProjectFaviconProject>;
}

const PROJECT_TEXT_TONES: Readonly<Record<ProjectIconColor, string>> = {
  gray: "text-gray-600 dark:text-gray-400",
  red: "text-red-600 dark:text-red-400",
  orange: "text-orange-600 dark:text-orange-400",
  amber: "text-amber-700 dark:text-amber-400",
  yellow: "text-yellow-700 dark:text-yellow-400",
  lime: "text-lime-700 dark:text-lime-400",
  green: "text-green-600 dark:text-green-400",
  emerald: "text-emerald-600 dark:text-emerald-400",
  teal: "text-teal-600 dark:text-teal-400",
  cyan: "text-cyan-700 dark:text-cyan-400",
  sky: "text-sky-600 dark:text-sky-400",
  blue: "text-blue-600 dark:text-blue-400",
  indigo: "text-indigo-600 dark:text-indigo-400",
  violet: "text-violet-600 dark:text-violet-400",
  purple: "text-purple-600 dark:text-purple-400",
  fuchsia: "text-fuchsia-600 dark:text-fuchsia-400",
  pink: "text-pink-600 dark:text-pink-400",
  rose: "text-rose-600 dark:text-rose-400",
};

function resolveBoardProjectColor(
  projectLabel: string,
  visual: BoardProjectVisual | null | undefined,
): ProjectIconColor {
  const icon = visual?.primary.projectIcon;
  if (icon && icon.kind !== "emoji") {
    return icon.color;
  }
  return deriveProjectIdentity(projectLabel).color;
}

interface BoardProjectBadgeProps {
  readonly projectLabel: string;
  readonly visual?: BoardProjectVisual | null | undefined;
  readonly size?: "xs" | "sm" | undefined;
  readonly className?: string | undefined;
}

export function BoardProjectBadge({
  projectLabel,
  visual,
  size = "xs",
  className,
}: BoardProjectBadgeProps) {
  const identity = deriveProjectIdentity(projectLabel);
  const color = resolveBoardProjectColor(projectLabel, visual);
  const tone = PROJECT_TEXT_TONES[color];
  const iconClass = size === "sm" ? "size-4" : "size-3.5";

  return (
    <span
      data-board-project-badge=""
      className={cn(
        "inline-flex min-w-0 max-w-full items-center gap-1.5 font-medium leading-none",
        size === "sm" ? "text-xs" : "text-2xs",
        tone,
        className,
      )}
    >
      {visual ? (
        <ProjectFavicon
          project={visual.primary}
          fallbackProjects={visual.fallbacks}
          monogramTitle={projectLabel}
          className={iconClass}
          defer
        />
      ) : (
        <ProjectMonogram text={identity.monogram} color={color} className={iconClass} />
      )}
      <span className="min-w-0 truncate">{projectLabel}</span>
    </span>
  );
}
