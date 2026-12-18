// fork: only expanded replies subscribe to the source thread's retained turn records.
import { useSyncLayout } from "@legendapp/list/react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import {
  formatReplyMetrics,
  replyTurnDetails,
} from "@t3tools/client-runtime/fork/contextBreakdown/turnDetails";
import type { EnvironmentId, OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { ChartNoAxesColumn, ChevronDown } from "lucide-react";
import { use, useState } from "react";
import { TimelineRowCtx } from "~/components/chat/timelineRowContext";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useT } from "~/hooks/useT";
import { useQuietThreadProjection } from "~/state/entities";
import { ContextCacheDetails } from "./ContextCacheDetails";
import { TurnObservation } from "./TurnObservation";

export function ReplyTurnDisclosure({
  anchorKey,
  reply,
}: {
  readonly anchorKey: string;
  readonly reply: OrchestrationV2ProjectedTurnItem;
}) {
  const ctx = use(TimelineRowCtx);
  const t = useT();
  const syncLayout = useSyncLayout();
  const key = `request:${reply.sourceItemId}`;
  const { expandedEntries } = ctx.workGroupViewState;
  const [expanded, setExpanded] = useState(() => expandedEntries.has(key));
  const toggle = () => {
    ctx.onToggleWorkEntry(anchorKey);
    if (expanded) expandedEntries.delete(key);
    else expandedEntries.add(key);
    setExpanded(!expanded);
    syncLayout();
  };
  return (
    <>
      <SharedTooltipTrigger
        label={t("Request details")}
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            aria-label={t("Request details")}
            aria-expanded={expanded}
            onClick={toggle}
          />
        }
      >
        <ChartNoAxesColumn className="size-3.5" aria-hidden="true" />
        <ChevronDown className={expanded ? "size-3 rotate-180" : "size-3"} aria-hidden="true" />
      </SharedTooltipTrigger>
      {expanded ? (
        <div className="min-w-0 basis-full">
          <ReplyTurnDetails environmentId={ctx.activeThreadEnvironmentId} reply={reply} />
        </div>
      ) : null}
    </>
  );
}

function ReplyTurnDetails({
  environmentId,
  reply,
}: {
  readonly environmentId: EnvironmentId;
  readonly reply: OrchestrationV2ProjectedTurnItem;
}) {
  const t = useT();
  const thread = useQuietThreadProjection(scopeThreadRef(environmentId, reply.sourceThreadId));
  const local = replyTurnDetails(thread?.projection, reply, t);
  if (!local && reply.item.providerTurnId) {
    return (
      <StoredReply
        environmentId={environmentId}
        reply={reply}
        providerTurnId={reply.item.providerTurnId}
      />
    );
  }
  return <Readings details={local} />;
}

function StoredReply({
  environmentId,
  reply,
  providerTurnId,
}: {
  readonly environmentId: EnvironmentId;
  readonly reply: OrchestrationV2ProjectedTurnItem;
  readonly providerTurnId: NonNullable<OrchestrationV2ProjectedTurnItem["item"]["providerTurnId"]>;
}) {
  const t = useT();
  const result = useAtomValue(
    serverEnvironment.replyMetrics({
      environmentId,
      input: { threadId: reply.sourceThreadId, providerTurnId },
    }),
  );
  const metrics = result._tag === "Success" ? result.value : null;
  const match =
    metrics &&
    metrics.id === providerTurnId &&
    (!reply.item.providerThreadId || reply.item.providerThreadId === metrics.providerThreadId);
  return (
    <Readings
      details={match ? formatReplyMetrics(metrics, t) : null}
      loading={result._tag === "Initial"}
    />
  );
}

function Readings({
  details,
  loading,
}: {
  readonly details: ReturnType<typeof replyTurnDetails>;
  readonly loading?: boolean;
}) {
  const t = useT();
  return (
    <div className="flex min-w-0 max-w-xl flex-col gap-2.5 rounded-xl border border-border bg-background p-3 text-xs">
      {details ? (
        <>
          {details.summary ? <TurnObservation last={details.summary} inReply /> : null}
          {details.timing ? <span className="text-muted-foreground">{details.timing}</span> : null}
          <ContextCacheDetails details={details.cache} />
        </>
      ) : (
        <span className="text-muted-foreground">
          {loading
            ? t("Loading request details…")
            : t("No request details available for this reply.")}
        </span>
      )}
    </div>
  );
}
