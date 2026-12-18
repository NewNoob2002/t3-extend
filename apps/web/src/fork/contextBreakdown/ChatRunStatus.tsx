// fork: use the pane status slot for the current run, including pop-outs and tiled chats.
import { useAtomValue } from "@effect/atom-react";
import {
  createRunPhaseAtom,
  runPhaseLabel,
} from "@t3tools/client-runtime/fork/contextBreakdown/runPhase";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useT } from "~/hooks/useT";
import { cn } from "~/lib/utils";
import { environmentThreadDetails, environmentThreadShells } from "~/state/threads";
import { ChatTileStatus } from "../ChatTileStatus";

const runPhaseAtom = createRunPhaseAtom(environmentThreadDetails, environmentThreadShells);

export function ChatRunStatus(props: {
  readonly threadRef: ScopedThreadRef;
  readonly compact: boolean;
}) {
  const phase = useAtomValue(runPhaseAtom(props.threadRef));
  const t = useT();
  if (phase === null) return props.compact ? <ChatTileStatus threadRef={props.threadRef} /> : null;
  const label = runPhaseLabel(phase, t);
  const quiet = phase === "quiet-waiting" || phase === "quiet-output";
  return (
    <SharedTooltipTrigger
      label={label}
      side="bottom"
      render={
        <span
          role="status"
          aria-label={label}
          data-run-phase={phase}
          className={cn(
            "inline-flex min-w-0 max-w-[40%] shrink-0 items-center gap-1.5 text-xs",
            quiet ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        />
      }
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          quiet || phase === "user" ? "bg-warning" : "bg-info",
        )}
      />
      <span
        className={cn("truncate", props.compact && !quiet && "@max-[240px]/chat-header:hidden")}
      >
        {label}
      </span>
    </SharedTooltipTrigger>
  );
}
