// fork: only expanded replies subscribe to the source thread's retained turn records.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import {
  formatReplyMetrics,
  replyTurnDetails,
} from "@t3tools/client-runtime/fork/contextBreakdown/turnDetails";
import type { EnvironmentId, OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useT } from "../../hooks/useT";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { ContextCacheDetails } from "./ContextCacheDetails";
import { TurnObservation } from "./TurnObservation";

export function ReplyDetailsButton({
  expanded,
  onPress,
}: {
  readonly expanded: boolean;
  readonly onPress: () => void;
}) {
  const t = useT();
  return (
    <Pressable
      accessibilityLabel={t("Request details")}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      onPress={onPress}
      style={{ minHeight: 44, minWidth: 44 }}
      className="flex-row items-center justify-center gap-1 active:opacity-60"
    >
      <SymbolView name="chart.bar.xaxis" size={16} tintColorClassName="accent-icon-muted" />
      <SymbolView
        name={expanded ? "chevron.up" : "chevron.down"}
        size={11}
        tintColorClassName="accent-icon-muted"
      />
    </Pressable>
  );
}

export function ReplyTurnDetails({
  environmentId,
  reply,
}: {
  readonly environmentId: EnvironmentId;
  readonly reply: OrchestrationV2ProjectedTurnItem;
}) {
  const t = useT();
  const thread = useQuietThreadStructure(scopeThreadRef(environmentId, reply.sourceThreadId));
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
    <View className="w-full gap-3 rounded-xl border border-border p-3">
      {details ? (
        <>
          {details.summary ? <TurnObservation last={details.summary} inReply /> : null}
          {details.timing ? (
            <Text className="text-xs tabular-nums text-foreground-muted">{details.timing}</Text>
          ) : null}
          <ContextCacheDetails details={details.cache} />
        </>
      ) : (
        <Text className="text-sm text-foreground-muted">
          {loading
            ? t("Loading request details…")
            : t("No request details available for this reply.")}
        </Text>
      )}
    </View>
  );
}
