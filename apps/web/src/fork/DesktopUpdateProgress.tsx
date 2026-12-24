// fork: how far the desktop update's download is, how fast it runs and when it should finish.
import type { DesktopUpdateState } from "@t3tools/contracts";

import { useT } from "../hooks/useT";
import { formatBytes } from "../lib/formatBytes";

export function secondsLeft(progress: NonNullable<DesktopUpdateState["downloadProgress"]>) {
  if (progress.bytesPerSecond <= 0) return null;
  return Math.ceil(
    Math.max(0, progress.totalBytes - progress.transferredBytes) / progress.bytesPerSecond,
  );
}

/** Spans throughout: it also renders inside a settings row's description paragraph. */
export function DesktopUpdateProgress({ state }: { readonly state: DesktopUpdateState }) {
  const t = useT();
  if (state.status !== "downloading") return null;
  const percent = Math.min(100, Math.max(0, Math.floor(state.downloadPercent ?? 0)));
  const progress = state.downloadProgress;
  const left = progress ? secondsLeft(progress) : null;
  const parts = [
    `${percent}%`,
    ...(progress
      ? [
          `${formatBytes(progress.transferredBytes)} / ${formatBytes(progress.totalBytes)}`,
          `${formatBytes(progress.bytesPerSecond)}/s`,
        ]
      : []),
    ...(left === null
      ? []
      : [
          left < 60
            ? t("{count} s left", { count: left })
            : t("about {count} min left", { count: Math.ceil(left / 60) }),
        ]),
  ];
  return (
    <span className="mt-1.5 block w-full min-w-56 text-left">
      <span
        role="progressbar"
        aria-label={t("Update download")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="block h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/20"
      >
        <span className="block h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </span>
      <span className="mt-1 block text-xs text-muted-foreground tabular-nums">
        {parts.join(" · ")}
      </span>
    </span>
  );
}
