import { useAtomValue } from "@effect/atom-react";
import { formatAntigravityReset } from "@t3tools/client-runtime/fork/antigravityAccounts/accounts";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderResetCredits,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";
import { resolveServerBackgroundActivitySettings } from "@t3tools/shared/backgroundActivitySettings";
import {
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import {
  antigravityQuotaGroupLabel,
  formatDuration,
  formatReadAgo,
  formatResetsIn,
  limitsNotice,
  resetCreditChoices,
  usageWindowLabel,
} from "@t3tools/shared/usageLimitsCopy";
import { useNavigate } from "@tanstack/react-router";
import * as Duration from "effect/Duration";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react";
import {
  AlignLeftIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDotIcon,
  ExternalLinkIcon,
  GaugeIcon,
  Link2Icon,
  ServerIcon,
  TicketIcon,
} from "lucide-react";
import { useState } from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { PopoverClose } from "../components/ui/popover";
import { RefreshIcon } from "../components/ui/refresh-icon";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import {
  ResetCreditDialog,
  barColor,
  usePaceMark,
  useResetCredit,
} from "../components/usage/UsageLimits";
import { AccountChip } from "../components/usage/UsageLimitsPooled";
import { usageLimitsRefreshInput } from "../components/usage/usageLimitsRefresh";
import {
  readUsagePagePreferences,
  saveUsagePagePreferences,
} from "../components/usage/usagePagePreferences";
import { PROVIDER_PRESENTATION } from "../components/usage/usageProviders";
import { useNowMinute } from "../hooks/useNowMinute";
import { updateClientSettings, useClientSettings, usePrimarySettings } from "../hooks/useSettings";
import { useT, useUiLocale } from "../hooks/useT";
import { cn } from "../lib/utils";
import { ensureLocalApi } from "../localApi";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { formatRelativeTimeLabel, formatUpcomingTimestamp } from "../timestampFormat";
import { FOOTER_TONE_CLASS, FooterChip } from "./FooterChip";
import { type FooterChipSize, type FooterDensity, footerChipSize } from "./footerDensity.logic";
import {
  collectFooterLimitPanels,
  collectFooterLimits,
  footerLimitSeverity,
  type FooterLimitEntry,
  type FooterLimitEnvironment,
  type FooterLimitOtherAccount,
  type FooterLimitPanelItem,
  footerLimitsStaleAfterMs,
  mostUrgentLimit,
  splitUsageWindowLabel,
  windowHasReset,
} from "./footerLimits.logic";
import { PlanBadge } from "./PlanBadge";
import { QuotaRing } from "./QuotaRing";
import { RefreshAccountButton, useAccountUsageRefresh } from "./RefreshAccountUsage";
import { useEnableCodexCustomEndpointLimits } from "./useEnableCodexCustomEndpointLimits";
import {
  setUsageLimitsDisplayStyle,
  useUsageLimitsDisplayStyle,
  type UsageLimitsDisplayStyle,
} from "./usageLimitsDisplayStore";

function providerLabel(provider: ServerProvider): string {
  if (provider.displayName) return provider.displayName;
  const presentation = Object.values(PROVIDER_PRESENTATION).find(
    (entry) => entry.driverKind === provider.driver,
  );
  return presentation?.label ?? provider.driver;
}

function shortPlanLabel(plan: string | undefined): string | null {
  if (!plan) return null;
  const trimmed = plan.trim();
  if (
    !trimmed ||
    trimmed.toLowerCase() === "google account" ||
    trimmed.toLowerCase() === "chatgpt"
  ) {
    return null;
  }
  const stripped = trimmed
    .replace(/^ChatGPT\s+/i, "")
    .replace(/\s+Subscription$/i, "")
    .trim();
  return stripped || trimmed;
}

function barFillColor(color: string, tone: "ok" | "warning" | "danger"): string {
  if (tone === "danger") return "var(--destructive)";
  if (tone === "warning") return "var(--warning)";
  return color;
}

const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const NO_PROVIDERS_ATOM = Atom.make<ReadonlyArray<ServerProvider> | null>(null);
const NO_SETTINGS_ATOM = Atom.make<ServerSettings | null>(null);

export interface FooterLimitsData {
  readonly entries: readonly FooterLimitEntry[];
  readonly panels: readonly FooterLimitPanelItem[];
}

/**
 * Usable subscription windows and actionable provider panels of the shown environment. Windows
 * that have reset and readings older than twice the server's refresh interval no longer set the
 * color; the minute clock re-evaluates both without any extra refresh.
 */
export function useFooterLimits(environmentId: EnvironmentId | null): FooterLimitsData {
  const providers = useAtomValue(
    environmentId === null
      ? NO_PROVIDERS_ATOM
      : serverEnvironment.providersValueAtom(environmentId),
  );
  const settings = useAtomValue(
    environmentId === null ? NO_SETTINGS_ATOM : serverEnvironment.settingsValueAtom(environmentId),
  );
  const now = Date.parse(`${useNowMinute()}Z`);
  const refreshInterval = resolveServerBackgroundActivitySettings(
    settings ?? DEFAULT_SERVER_SETTINGS,
  ).providerHealthRefreshInterval;
  const clock = {
    now,
    staleAfterMs: footerLimitsStaleAfterMs(Duration.toMillis(refreshInterval)),
  };
  const resolvedProviders = providers ?? EMPTY_PROVIDERS;
  return {
    entries: collectFooterLimits(resolvedProviders, providerLabel, clock),
    panels: collectFooterLimitPanels(resolvedProviders, providerLabel, clock),
  };
}

function limitsLabels(data: FooterLimitsData) {
  const urgent = mostUrgentLimit(data.entries);
  if (urgent !== null) {
    return {
      full: data.entries.map((entry) => `${entry.label} ${entry.remaining}%`).join(" · "),
      // The tightest provider by name, so a bare percentage never has to be guessed at.
      compact: `${urgent.label} ${urgent.remaining}%`,
    };
  }
  const first = data.panels[0];
  if (!first) return { full: "", compact: "" };
  return {
    full: data.panels.map((item) => item.label).join(" · "),
    compact: first.label,
  };
}

export function footerLimitsSize(data: FooterLimitsData): FooterChipSize {
  return footerChipSize(limitsLabels(data));
}

function WindowRingTile({
  window,
  color,
  stale,
  showUsed,
  now,
  featured,
  compact = false,
  onToggleMode,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly color: string;
  readonly stale: boolean;
  readonly showUsed: boolean;
  readonly now: number;
  readonly featured: boolean;
  readonly compact?: boolean;
  readonly onToggleMode: () => void;
}) {
  const t = useT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const reset = windowHasReset(window, now);
  const remaining = reset ? 100 : remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const tone = stale || reset ? "ok" : footerLimitSeverity(remaining);
  const resetsAtMs = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  const hasFutureReset = Boolean(window.resetsAt && !reset && Number.isFinite(resetsAtMs));
  const timeLeft = !stale && !reset ? paceRemainingPercent(window, now) : null;
  const paceMark = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed);
  const translated = usageWindowLabel(window.label, m);
  const { family, period } = splitUsageWindowLabel(translated);
  // Keep the full translated label in tooltip/aria-label; drop the redundant "(shared)" suffix on the tight ring tile.
  const compactFamily = family?.replace(/\s*(?:\(shared\)|（共用）)$/u, "") ?? null;
  const resetCaption = reset
    ? t("resets now")
    : hasFutureReset
      ? formatDuration(resetsAtMs - now, m)
      : window.usedPercent === 0
        ? t("Not used yet")
        : null;
  const resetTimestamp =
    hasFutureReset && window.resetsAt
      ? formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)
      : null;

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          onClick={onToggleMode}
          aria-label={
            showUsed
              ? `${translated}: ${t("{used}% used", { used: displayed })}`
              : `${translated}: ${t("{remaining}% left", { remaining })}`
          }
          className={cn(
            "group flex min-w-0 cursor-pointer items-center rounded-lg border border-border/50 bg-muted/25 text-start transition-colors outline-none hover:border-border hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            featured ? "gap-3 p-2.5" : compact ? "gap-2 p-1.5" : "gap-2.5 p-2",
          )}
        />
      }
      label={
        <div className="flex flex-col gap-0.5 text-2xs">
          <span className="font-medium text-foreground">{translated}</span>
          <span className="text-muted-foreground tabular-nums">
            {showUsed
              ? t("{used}% used", { used: displayed })
              : t("{remaining}% left", { remaining })}
            {timeLeft !== null ? ` · ${t("{percent}% of window left", { percent: timeLeft })}` : ""}
          </span>
          {hasFutureReset && resetTimestamp ? (
            <span className="text-muted-foreground tabular-nums">
              {t("Resets in {duration} · {time}", {
                duration: formatDuration(resetsAtMs - now, m),
                time: resetTimestamp,
              })}
            </span>
          ) : reset ? (
            <span className="text-muted-foreground">{t("resets now")}</span>
          ) : null}
          <span className="text-muted-foreground/80">
            {showUsed ? t("Click to show remaining") : t("Click to show used")}
          </span>
        </div>
      }
    >
      <QuotaRing
        percent={displayed}
        color={color}
        tone={tone}
        size={featured ? "lg" : compact ? "sm" : "md"}
        pacePercent={paceMark}
        innerSurfaceClassName="bg-popover"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {compactFamily ? (
          <span className="truncate text-3xs leading-tight text-muted-foreground">
            {compactFamily}
          </span>
        ) : null}
        <span className="truncate font-medium text-foreground text-xs leading-tight">{period}</span>
        {featured ? (
          <span className="truncate text-2xs text-muted-foreground tabular-nums">
            {hasFutureReset && resetTimestamp
              ? t("Resets in {duration} · {time}", {
                  duration: formatDuration(resetsAtMs - now, m),
                  time: resetTimestamp,
                })
              : (resetCaption ?? "")}
          </span>
        ) : resetCaption ? (
          <span
            className={cn(
              "truncate text-2xs leading-tight tabular-nums",
              tone === "ok" ? "text-muted-foreground" : FOOTER_TONE_CLASS[tone],
            )}
          >
            {resetCaption}
          </span>
        ) : null}
      </div>
    </SharedTooltipTrigger>
  );
}

function WindowBarRow({
  window,
  color,
  stale,
  showUsed,
  now,
  onToggleMode,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly color: string;
  readonly stale: boolean;
  readonly showUsed: boolean;
  readonly now: number;
  readonly onToggleMode: () => void;
}) {
  const t = useT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const reset = windowHasReset(window, now);
  const remaining = reset ? 100 : remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const tone = stale || reset ? "ok" : footerLimitSeverity(remaining);
  const resetsAtMs = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  const hasFutureReset = Boolean(window.resetsAt && !reset && Number.isFinite(resetsAtMs));
  const timeLeft = !stale && !reset ? paceRemainingPercent(window, now) : null;
  const [barRef, paceMark] = usePaceMark(
    timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed),
  );
  const translated = usageWindowLabel(window.label, m);
  const compactLabel = translated.replace(/\s*(?:\(shared\)|（共用）)/gu, "");
  const resetsIn = reset
    ? t("resets now")
    : hasFutureReset
      ? formatResetsIn(window, now, m)
      : window.usedPercent === 0
        ? t("Not used yet")
        : null;
  const resetTimestamp =
    hasFutureReset && window.resetsAt
      ? formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)
      : null;
  const fill = barFillColor(color, tone);

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          onClick={onToggleMode}
          aria-label={
            showUsed
              ? `${translated}: ${t("{used}% used", { used: displayed })}`
              : `${translated}: ${t("{remaining}% left", { remaining })}`
          }
          className="group flex w-full min-w-0 cursor-pointer flex-col gap-1.5 rounded-lg px-1.5 py-1 text-start transition-colors outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      }
      label={
        <div className="flex flex-col gap-0.5 text-2xs">
          <span className="font-medium text-foreground">{translated}</span>
          <span className="text-muted-foreground tabular-nums">
            {showUsed
              ? t("{used}% used", { used: displayed })
              : t("{remaining}% left", { remaining })}
            {timeLeft !== null ? ` · ${t("{percent}% of window left", { percent: timeLeft })}` : ""}
          </span>
          {hasFutureReset && resetTimestamp ? (
            <span className="text-muted-foreground tabular-nums">
              {t("Resets in {duration} · {time}", {
                duration: formatDuration(resetsAtMs - now, m),
                time: resetTimestamp,
              })}
            </span>
          ) : reset ? (
            <span className="text-muted-foreground">{t("resets now")}</span>
          ) : null}
          <span className="text-muted-foreground/80">
            {showUsed ? t("Click to show remaining") : t("Click to show used")}
          </span>
        </div>
      }
    >
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="flex min-w-0 items-baseline gap-1 text-xs">
          <span className="truncate font-medium text-foreground">{compactLabel}</span>
          {resetsIn ? (
            <span className="shrink-0 truncate text-2xs text-muted-foreground tabular-nums">
              · {resetsIn}
            </span>
          ) : null}
        </span>
        <span
          className={cn(
            "shrink-0 text-xs font-semibold tabular-nums",
            tone === "ok" ? "text-foreground" : FOOTER_TONE_CLASS[tone],
          )}
        >
          {displayed}%
        </span>
      </div>
      <div ref={barRef} aria-hidden className="relative h-2 w-full rounded-full bg-foreground/12">
        <div className="absolute inset-0 overflow-hidden rounded-full" style={paceMark?.gap}>
          {displayed > 0 ? (
            <div
              className="absolute inset-y-0 left-0 rounded-full"
              style={{ width: `${displayed}%`, backgroundColor: fill }}
            />
          ) : null}
        </div>
        {paceMark ? (
          <span
            className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground ring-1 ring-popover"
            style={paceMark.tick}
          />
        ) : null}
      </div>
    </SharedTooltipTrigger>
  );
}

function WindowMeters({
  windows,
  color,
  stale,
  showUsed,
  style,
  now,
  compact = false,
  onToggleMode,
}: {
  readonly windows: readonly ServerProviderUsageWindow[];
  readonly color: string;
  readonly stale: boolean;
  readonly showUsed: boolean;
  readonly style: UsageLimitsDisplayStyle;
  readonly now: number;
  readonly compact?: boolean;
  readonly onToggleMode: () => void;
}) {
  if (style === "bar") {
    return (
      <div className="flex flex-col gap-1">
        {windows.map((window) => (
          <WindowBarRow
            key={window.id}
            window={window}
            color={color}
            stale={stale}
            showUsed={showUsed}
            now={now}
            onToggleMode={onToggleMode}
          />
        ))}
      </div>
    );
  }
  return (
    <div className={cn("grid gap-1.5", windows.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
      {windows.map((window) => (
        <WindowRingTile
          key={window.id}
          window={window}
          color={color}
          stale={stale}
          showUsed={showUsed}
          now={now}
          featured={!compact && windows.length === 1}
          compact={compact}
          onToggleMode={onToggleMode}
        />
      ))}
    </div>
  );
}

function FooterResetCreditsCard({
  environmentId,
  instanceId,
  credits,
  now,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly instanceId: ProviderInstanceId;
  readonly credits: ServerProviderResetCredits;
  readonly now: number;
}) {
  if (credits.availableCount === 0) return null;
  if (environmentId === null) {
    return <FooterResetCreditsSummary credits={credits} now={now} />;
  }
  return (
    <RedeemableFooterResetCredits
      environmentId={environmentId}
      instanceId={instanceId}
      credits={credits}
      now={now}
    />
  );
}

function FooterResetCreditsSummary({
  credits,
  now,
}: {
  readonly credits: ServerProviderResetCredits;
  readonly now: number;
}) {
  const t = useT();
  const m = useMessages();
  const expiresMs = credits.nextExpiresAt ? Date.parse(credits.nextExpiresAt) - now : Number.NaN;
  const expires = Number.isFinite(expiresMs) ? formatDuration(expiresMs, m) : null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border/50 bg-muted/25 px-2.5 py-2">
      <TicketIcon className="mt-0.5 size-3.5 shrink-0 text-foreground/80" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium text-foreground text-xs tabular-nums">
          {t("Resettable {count} time(s)", { count: credits.availableCount })}
        </span>
        {expires ? (
          <span className="text-2xs text-muted-foreground tabular-nums">
            {t("Expires in {duration}", { duration: expires })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function RedeemableFooterResetCredits({
  environmentId,
  instanceId,
  credits,
  now,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly credits: ServerProviderResetCredits;
  readonly now: number;
}) {
  const t = useT();
  const m = useMessages();
  const redeem = useResetCredit(environmentId);
  const choices = resetCreditChoices(credits, { instanceId }, now, true, m);
  const expiresMs = credits.nextExpiresAt ? Date.parse(credits.nextExpiresAt) - now : Number.NaN;
  const expires = Number.isFinite(expiresMs) ? formatDuration(expiresMs, m) : null;
  const hasMultipleOptions = Boolean(credits.options && credits.options.length > 1);

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border/50 bg-muted/25 px-2.5 py-2">
      {hasMultipleOptions ? (
        choices.map((choice) => (
          <div key={choice.key} className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 text-2xs text-foreground tabular-nums">
              <TicketIcon className="size-3.5 shrink-0 text-foreground/80" aria-hidden />
              <span className="truncate">{choice.summary}</span>
            </span>
            {choice.availableCount > 0 ? (
              <Button
                size="xs"
                variant="outline"
                disabled={redeem.busy || !redeem.canManageProviders}
                onClick={() => redeem.confirm(choice)}
              >
                {redeem.busy ? t("Using…") : choice.actionLabel}
              </Button>
            ) : null}
          </div>
        ))
      ) : (
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <TicketIcon className="mt-0.5 size-3.5 shrink-0 text-foreground/80" aria-hidden />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium text-foreground text-xs tabular-nums">
                {t("Resettable {count} time(s)", { count: credits.availableCount })}
              </span>
              {expires ? (
                <span className="text-2xs text-muted-foreground tabular-nums">
                  {t("Expires in {duration}", { duration: expires })}
                </span>
              ) : null}
            </div>
          </div>
          {choices[0] && choices[0].availableCount > 0 ? (
            <Button
              size="xs"
              variant="outline"
              disabled={redeem.busy || !redeem.canManageProviders}
              onClick={() => {
                const first = choices[0];
                if (first) redeem.confirm(first);
              }}
            >
              {redeem.busy ? t("Using…") : choices[0].actionLabel}
            </Button>
          ) : null}
        </div>
      )}
      {redeem.status ? (
        <span role="status" className="text-2xs text-muted-foreground">
          {redeem.status}
        </span>
      ) : null}
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
    </div>
  );
}

function OtherSavedAccountRow({
  account,
  environmentId,
  instanceId,
  color,
  now,
  showUsed,
  style,
  expanded,
  onToggleExpand,
  onToggleMode,
  refreshController,
}: {
  readonly account: FooterLimitOtherAccount;
  readonly environmentId: EnvironmentId | null;
  readonly instanceId: ProviderInstanceId;
  readonly color: string;
  readonly now: number;
  readonly showUsed: boolean;
  readonly style: UsageLimitsDisplayStyle;
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
  readonly onToggleMode: () => void;
  readonly refreshController: ReturnType<typeof useAccountUsageRefresh>;
}) {
  const t = useT();
  const m = useMessages();
  const locale = useUiLocale();
  const displayed =
    account.remaining === null ? null : usageLimitDisplayPercent(account.remaining, showUsed);
  const name = account.email ?? account.id.slice(0, 8);
  const readAgoMs = account.checkedAt ? Math.max(0, now - Date.parse(account.checkedAt)) : null;
  const readAgo =
    readAgoMs !== null && Number.isFinite(readAgoMs) ? formatReadAgo(readAgoMs, m) : null;
  const plan = shortPlanLabel(account.plan);
  const failure = account.usageProbeFailure;
  const failureText =
    failure === undefined
      ? null
      : failure.reason === "expired"
        ? t("sign-in expired, sign in to this account again")
        : failure.reason === "timeout"
          ? t("timed out")
          : failure.reason === "unavailable"
            ? t("quota could not be read")
            : t("unexpected error");
  const exhaustedList =
    account.exhaustedGroups && account.exhaustedGroups.length > 0
      ? account.exhaustedGroups
          .map((entry) => ({ group: entry.group, until: Date.parse(entry.until) }))
          .filter((entry) => Number.isFinite(entry.until) && entry.until > now)
      : account.exhaustedUntil && Date.parse(account.exhaustedUntil) > now
        ? [{ group: null, until: Date.parse(account.exhaustedUntil) }]
        : [];
  const creditCount = account.resetCredits?.availableCount ?? 0;

  return (
    <div className="flex flex-col rounded-lg border border-border/50 bg-muted/20">
      <div className="flex min-w-0 items-center gap-1.5 px-2 py-1.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggleExpand}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {expanded ? (
            <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          )}
          {account.email ? <AccountChip email={account.email} /> : null}
          <span className="min-w-0 flex-1 truncate text-2xs font-medium text-foreground">
            {name}
          </span>
          <PlanBadge plan={plan} />
          {creditCount > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-3xs font-medium text-muted-foreground tabular-nums">
              <TicketIcon className="size-2.5" aria-hidden />
              {creditCount}
            </span>
          ) : null}
          <span
            className={cn(
              "shrink-0 text-2xs font-semibold tabular-nums",
              displayed === null
                ? "text-muted-foreground/75"
                : account.severity === "ok"
                  ? "text-foreground"
                  : FOOTER_TONE_CLASS[account.severity],
            )}
          >
            {displayed === null ? "-" : `${displayed}%`}
          </span>
        </button>
        {account.refreshable && environmentId !== null ? (
          <RefreshAccountButton
            target={{ environmentId, instanceId, accountId: account.id }}
            controller={refreshController}
            label={t("Refresh this account")}
          />
        ) : null}
      </div>

      {expanded ? (
        <div className="flex flex-col gap-2 border-t border-border/40 px-2 py-2">
          <div className="flex flex-wrap items-center justify-between gap-1 text-3xs text-muted-foreground tabular-nums">
            <span>{readAgo ?? t("No reading yet")}</span>
            {account.windows.length > 0 && account.stale ? (
              <span>{t("may be out of date")}</span>
            ) : null}
          </div>

          {exhaustedList.map(({ group, until }) => {
            const time = formatAntigravityReset(until, locale);
            return (
              <span key={group ?? "all"} className="text-3xs text-muted-foreground tabular-nums">
                {group === null
                  ? t("Out of quota until {time}", { time })
                  : t("{group} out of quota until {time}", {
                      group: antigravityQuotaGroupLabel(group, m),
                      time,
                    })}
              </span>
            );
          })}

          {failureText ? (
            <span role="status" className="text-3xs text-destructive">
              {t("Could not refresh: {reason}", { reason: failureText })}
            </span>
          ) : null}

          {account.windows.length > 0 ? (
            <WindowMeters
              windows={account.windows}
              color={color}
              stale={account.stale}
              showUsed={showUsed}
              style={style}
              now={now}
              compact
              onToggleMode={onToggleMode}
            />
          ) : null}

          {account.resetCredits && account.resetCredits.availableCount > 0 ? (
            <FooterResetCreditsSummary credits={account.resetCredits} now={now} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ReadyProviderCard({
  entry,
  environmentId,
  now,
  showUsed,
  style,
  onToggleMode,
}: {
  readonly entry: FooterLimitEntry;
  readonly environmentId: EnvironmentId | null;
  readonly now: number;
  readonly showUsed: boolean;
  readonly style: UsageLimitsDisplayStyle;
  readonly onToggleMode: () => void;
}) {
  const t = useT();
  const m = useMessages();
  const color = normalizeProviderAccentColor(entry.accentColor) ?? barColor(entry.driver);
  const plan = shortPlanLabel(entry.plan);
  const refreshController = useAccountUsageRefresh();
  const [expandedAccountIds, setExpandedAccountIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const toggleAccount = (accountId: string) => {
    setExpandedAccountIds((prev) => {
      const next = new Set(prev);
      if (next.has(accountId)) next.delete(accountId);
      else next.add(accountId);
      return next;
    });
  };

  const allExpanded =
    entry.otherAccounts.length > 0 &&
    entry.otherAccounts.every((account) => expandedAccountIds.has(account.id));

  const toggleAllAccounts = () => {
    if (allExpanded) {
      setExpandedAccountIds(new Set());
      return;
    }
    setExpandedAccountIds(new Set(entry.otherAccounts.map((account) => account.id)));
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border/60 bg-card/70 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ProviderInstanceIcon
            driverKind={entry.driver}
            displayName={entry.label}
            accentColor={entry.accentColor}
            indicatorBackground="var(--popover)"
            className="size-6"
            iconClassName="size-4 text-foreground/85"
          />
          <div className="flex min-w-0 flex-col">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium text-foreground text-xs">{entry.label}</span>
              <PlanBadge plan={plan} />
            </div>
            {entry.email ? (
              <span className="truncate text-2xs text-muted-foreground">{entry.email}</span>
            ) : null}
          </div>
        </div>
        <span className="shrink-0 pt-0.5 text-2xs text-muted-foreground tabular-nums">
          {t("Updated {time}", { time: formatRelativeTimeLabel(entry.checkedAt, now, m) })}
        </span>
      </div>

      <WindowMeters
        windows={entry.windows}
        color={color}
        stale={entry.stale}
        showUsed={showUsed}
        style={style}
        now={now}
        onToggleMode={onToggleMode}
      />

      {entry.resetCredits && entry.resetCredits.availableCount > 0 ? (
        <FooterResetCreditsCard
          environmentId={environmentId}
          instanceId={entry.instanceId}
          credits={entry.resetCredits}
          now={now}
        />
      ) : null}

      {entry.otherAccounts.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t border-border/50 pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-3xs font-medium text-muted-foreground">
              {t("Other saved accounts ({count})", { count: entry.otherAccounts.length })}
            </span>
            {entry.otherAccounts.length > 1 ? (
              <button
                type="button"
                onClick={toggleAllAccounts}
                className="cursor-pointer rounded-sm px-1 py-0.5 text-3xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {allExpanded ? t("Collapse all") : t("Expand all")}
              </button>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            {entry.otherAccounts.map((account) => (
              <OtherSavedAccountRow
                key={account.id}
                account={account}
                environmentId={environmentId}
                instanceId={entry.instanceId}
                color={color}
                now={now}
                showUsed={showUsed}
                style={style}
                expanded={expandedAccountIds.has(account.id)}
                onToggleExpand={() => toggleAccount(account.id)}
                onToggleMode={onToggleMode}
                refreshController={refreshController}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CodexCustomEndpointCard({
  item,
  environmentId,
}: {
  readonly item: Extract<FooterLimitPanelItem, { readonly kind: "codexCustomEndpointBlocked" }>;
  readonly environmentId: EnvironmentId | null;
}) {
  const t = useT();
  const plan = shortPlanLabel(item.plan);
  const { canManage, isEnabling, enable } = useEnableCodexCustomEndpointLimits(environmentId);
  const enabling = environmentId !== null && isEnabling(environmentId, item.instanceId);

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border/60 bg-card/70 p-3">
      <div className="flex items-center gap-2">
        <ProviderInstanceIcon
          driverKind={item.driver}
          displayName={item.label}
          accentColor={item.accentColor}
          indicatorBackground="var(--popover)"
          className="size-6"
          iconClassName="size-4 text-foreground/85"
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium text-foreground text-xs">{item.label}</span>
            <PlanBadge plan={plan} />
          </div>
          {item.email ? (
            <span className="truncate text-2xs text-muted-foreground">{item.email}</span>
          ) : null}
        </div>
      </div>

      {item.endpoint ? (
        <div className="flex items-center gap-1.5 rounded-md border border-border/50 bg-muted/30 px-2 py-1 text-2xs text-muted-foreground">
          <Link2Icon className="size-3 shrink-0" aria-hidden />
          <span className="truncate font-mono">{item.endpoint}</span>
        </div>
      ) : null}

      <p className="text-2xs leading-relaxed text-muted-foreground">
        {t(
          "Codex uses a custom endpoint, so subscription limits are hidden by default. Enable reading to fetch your signed-in ChatGPT account's limits through Codex CLI.",
        )}
      </p>

      {environmentId !== null ? (
        <div className="flex items-center justify-end gap-2">
          <Button
            size="xs"
            disabled={!canManage || enabling}
            onClick={() => void enable(environmentId, item.instanceId)}
          >
            {enabling ? t("Enabling…") : t("Enable subscription limits")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function UnavailableProviderCard({
  item,
}: {
  readonly item: Extract<FooterLimitPanelItem, { readonly kind: "unavailable" }>;
}) {
  const m = useMessages();
  const t = useT();
  const plan = shortPlanLabel(item.plan);
  const notice = limitsNotice(item.limits, m);
  const external = item.limits.externalUsage;

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border/60 bg-card/70 p-3">
      <div className="flex items-center gap-2">
        <ProviderInstanceIcon
          driverKind={item.driver}
          displayName={item.label}
          accentColor={item.accentColor}
          indicatorBackground="var(--popover)"
          className="size-6"
          iconClassName="size-4 text-foreground/85"
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium text-foreground text-xs">{item.label}</span>
            <PlanBadge plan={plan} />
          </div>
          {item.email ? (
            <span className="truncate text-2xs text-muted-foreground">{item.email}</span>
          ) : null}
        </div>
      </div>
      {notice ? <p className="text-2xs leading-relaxed text-muted-foreground">{notice}</p> : null}
      {external ? (
        <div className="flex justify-end">
          <Button
            size="xs"
            variant="outline"
            onClick={() => void ensureLocalApi().shell.openExternal(external.url)}
          >
            {t("Manage usage")}
            <ExternalLinkIcon className="size-3" aria-hidden />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ProviderSwitcher({
  panels,
  activeId,
  showUsed,
  style,
  now,
  onSelectProvider,
}: {
  readonly panels: readonly FooterLimitPanelItem[];
  readonly activeId: ProviderInstanceId;
  readonly showUsed: boolean;
  readonly style: UsageLimitsDisplayStyle;
  readonly now: number;
  readonly onSelectProvider: (instanceId: ProviderInstanceId) => void;
}) {
  const t = useT();
  const m = useMessages();

  if (panels.length <= 1) return null;

  if (style === "bar") {
    return (
      <div
        role="tablist"
        aria-label={t("Subscription providers")}
        className="flex flex-col gap-0.5 rounded-xl border border-border/60 bg-card/55 p-1"
      >
        {panels.map((item) => {
          const isSelected = item.instanceId === activeId;
          const plan =
            item.kind === "limits" ? shortPlanLabel(item.entry.plan) : shortPlanLabel(item.plan);
          const percent =
            item.kind === "limits"
              ? usageLimitDisplayPercent(item.entry.remaining, showUsed)
              : null;
          const tightest = item.kind === "limits" ? item.entry.tightest : null;
          const resetsAtMs = tightest?.resetsAt ? Date.parse(tightest.resetsAt) : Number.NaN;
          const countdown =
            tightest && Number.isFinite(resetsAtMs) && resetsAtMs > now
              ? formatDuration(resetsAtMs - now, m)
              : null;
          const color = normalizeProviderAccentColor(item.accentColor) ?? barColor(item.driver);
          const tone = item.kind === "limits" ? item.entry.severity : "ok";
          const fill = barFillColor(color, tone);

          return (
            <button
              key={item.instanceId}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => onSelectProvider(item.instanceId)}
              className={cn(
                "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                isSelected
                  ? "bg-muted/75 text-foreground ring-1 ring-border/60"
                  : "text-foreground/85 hover:bg-muted/45",
              )}
            >
              <ProviderInstanceIcon
                driverKind={item.driver}
                displayName={item.label}
                accentColor={item.accentColor}
                indicatorBackground="var(--popover)"
                className="size-4.5"
                iconClassName="size-3.5"
              />
              <span className="flex min-w-0 flex-1 items-baseline gap-1">
                <span className="shrink-0 text-xs font-medium">{item.label}</span>
                {plan ? (
                  <span className="min-w-0 truncate text-3xs text-muted-foreground">· {plan}</span>
                ) : null}
              </span>
              {item.kind === "limits" && percent !== null ? (
                <span className="flex shrink-0 items-center gap-1.5">
                  {countdown ? (
                    <span className="hidden max-w-20 truncate text-3xs text-muted-foreground tabular-nums sm:inline">
                      {countdown}
                    </span>
                  ) : null}
                  <span
                    aria-hidden
                    className="relative h-1.5 w-11 shrink-0 overflow-hidden rounded-full bg-foreground/12"
                  >
                    <span
                      className="absolute inset-y-0 left-0 rounded-full"
                      style={{ width: `${percent}%`, backgroundColor: fill }}
                    />
                  </span>
                  <span
                    className={cn(
                      "w-8 shrink-0 text-end text-2xs font-semibold tabular-nums",
                      tone === "ok" ? "text-foreground" : FOOTER_TONE_CLASS[tone],
                    )}
                  >
                    {percent}%
                  </span>
                  <ChevronRightIcon
                    className={cn(
                      "size-3 shrink-0 transition-colors",
                      isSelected ? "text-foreground" : "text-muted-foreground/70",
                    )}
                    aria-hidden
                  />
                </span>
              ) : item.kind === "codexCustomEndpointBlocked" ? (
                <span className="flex shrink-0 items-center gap-1">
                  <Badge size="sm" variant="warning">
                    !
                  </Badge>
                  <ChevronRightIcon
                    className="size-3 shrink-0 text-muted-foreground/70"
                    aria-hidden
                  />
                </span>
              ) : (
                <ChevronRightIcon
                  className="size-3 shrink-0 text-muted-foreground/70"
                  aria-hidden
                />
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={t("Subscription providers")}
      className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/50 p-1"
    >
      {panels.map((item) => {
        const isSelected = item.instanceId === activeId;
        const percent =
          item.kind === "limits" ? usageLimitDisplayPercent(item.entry.remaining, showUsed) : null;
        return (
          <button
            key={item.instanceId}
            type="button"
            role="tab"
            aria-selected={isSelected}
            onClick={() => onSelectProvider(item.instanceId)}
            className={cn(
              "flex min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-2xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              isSelected
                ? "bg-background text-foreground shadow-xs ring-1 ring-border/60"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ProviderInstanceIcon
              driverKind={item.driver}
              displayName={item.label}
              accentColor={item.accentColor}
              indicatorBackground="var(--popover)"
              className="size-3.5"
              iconClassName="size-3"
            />
            <span className="max-w-24 truncate">{item.label}</span>
            {item.kind === "limits" && percent !== null ? (
              <span
                className={cn(
                  "shrink-0 tabular-nums",
                  item.entry.severity === "ok"
                    ? "text-muted-foreground"
                    : FOOTER_TONE_CLASS[item.entry.severity],
                )}
              >
                {percent}%
              </span>
            ) : item.kind === "codexCustomEndpointBlocked" ? (
              <Badge size="sm" variant="warning">
                !
              </Badge>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function EnvironmentSwitcher({
  environments,
  activeEnvironmentId,
  fallbackLabel,
  onSelectEnvironment,
}: {
  readonly environments: readonly FooterLimitEnvironment[];
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly fallbackLabel: string | null;
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
}) {
  const t = useT();
  const [menuOpen, setMenuOpen] = useState(false);

  if (environments.length <= 1) {
    const label = environments[0]?.label ?? fallbackLabel;
    return label ? <span className="truncate text-2xs text-muted-foreground">{label}</span> : null;
  }

  const current =
    environments.find((env) => env.environmentId === activeEnvironmentId) ?? environments[0]!;

  return (
    <div className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={t("Switch environment")}
        onClick={() => setMenuOpen((open) => !open)}
        className="flex max-w-32 cursor-pointer items-center gap-1 rounded-md border border-border/50 bg-muted/45 px-1.5 py-0.5 text-2xs font-medium text-foreground transition-colors outline-none hover:border-border hover:bg-muted/75 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ServerIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{current.label}</span>
        <ChevronDownIcon
          className={cn(
            "size-3 shrink-0 text-muted-foreground transition-transform",
            menuOpen && "rotate-180",
          )}
          aria-hidden
        />
      </button>
      {menuOpen ? (
        <div
          role="menu"
          aria-label={t("Environments")}
          className="absolute top-full left-0 z-20 mt-1 flex max-h-52 min-w-40 max-w-56 flex-col gap-0.5 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
        >
          {environments.map((env) => {
            const selected = env.environmentId === current.environmentId;
            return (
              <button
                key={env.environmentId}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  onSelectEnvironment(env.environmentId);
                  setMenuOpen(false);
                }}
                className={cn(
                  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-start text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  selected
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <ServerIcon className="size-3.5 shrink-0 opacity-75" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{env.label}</span>
                {selected ? (
                  <CheckIcon className="size-3.5 shrink-0 text-foreground" aria-hidden />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function LimitsPanel(props: {
  readonly scopeEnvironmentId: EnvironmentId | null;
  readonly environments: readonly FooterLimitEnvironment[];
  readonly scopeData: FooterLimitsData;
  readonly machineLabel: string | null;
  readonly pickedEnvironmentId: EnvironmentId | null;
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
  readonly selectedId: ProviderInstanceId | null;
  readonly onSelectProvider: (instanceId: ProviderInstanceId) => void;
}) {
  const {
    scopeEnvironmentId,
    environments,
    scopeData,
    machineLabel,
    pickedEnvironmentId,
    onSelectEnvironment,
    selectedId,
    onSelectProvider,
  } = props;
  const t = useT();
  const navigate = useNavigate();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const style = useUsageLimitsDisplayStyle();
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  // Only mounted while the panel is open, so the minute clock runs only then.
  const now = Date.parse(`${useNowMinute()}Z`);

  const activeEnvironmentId =
    pickedEnvironmentId !== null &&
    environments.some((env) => env.environmentId === pickedEnvironmentId)
      ? pickedEnvironmentId
      : scopeEnvironmentId;
  const switchedEnvironment =
    activeEnvironmentId !== null && activeEnvironmentId !== scopeEnvironmentId;
  const switchedData = useFooterLimits(switchedEnvironment ? activeEnvironmentId : null);
  const panels = switchedEnvironment ? switchedData.panels : scopeData.panels;

  const active = panels.find((item) => item.instanceId === selectedId) ?? panels[0] ?? null;
  const hasLimits = panels.some((item) => item.kind === "limits");

  const toggleMode = () => {
    void updateClientSettings({ usageLimitsShowUsed: !showUsed });
  };

  const handleRefresh = async () => {
    if (refreshing || activeEnvironmentId === null) return;
    setRefreshing(true);
    await refreshProviders({
      environmentId: activeEnvironmentId,
      input: usageLimitsRefreshInput(false),
    });
    setRefreshing(false);
  };

  const openUsageDetails = () => {
    saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
    void navigate({ to: "/usage" });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-medium text-foreground text-xs">
            {t("Subscription limits")}
          </span>
          <EnvironmentSwitcher
            environments={environments}
            activeEnvironmentId={activeEnvironmentId}
            fallbackLabel={machineLabel}
            onSelectEnvironment={(environmentId) => {
              onSelectEnvironment(environmentId);
            }}
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hasLimits ? (
            <>
              <div
                role="group"
                aria-label={t("Display style")}
                className="inline-flex rounded-md bg-muted/60 p-0.5"
              >
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={t("Ring view")}
                      aria-pressed={style === "ring"}
                      onClick={() => setUsageLimitsDisplayStyle("ring")}
                      className={cn(
                        "inline-flex cursor-pointer items-center justify-center rounded-sm p-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        style === "ring"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    />
                  }
                  label={t("Ring view")}
                >
                  <CircleDotIcon className="size-3" aria-hidden />
                </SharedTooltipTrigger>
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={t("Bar view")}
                      aria-pressed={style === "bar"}
                      onClick={() => setUsageLimitsDisplayStyle("bar")}
                      className={cn(
                        "inline-flex cursor-pointer items-center justify-center rounded-sm p-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        style === "bar"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    />
                  }
                  label={t("Bar view")}
                >
                  <AlignLeftIcon className="size-3" aria-hidden />
                </SharedTooltipTrigger>
              </div>
              <div
                role="group"
                aria-label={t("Display mode")}
                className="inline-flex rounded-md bg-muted/60 p-0.5 text-3xs"
              >
                <button
                  type="button"
                  aria-pressed={!showUsed}
                  onClick={() => void updateClientSettings({ usageLimitsShowUsed: false })}
                  className={cn(
                    "cursor-pointer rounded-sm px-1.5 py-0.5 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    !showUsed
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t("Left")}
                </button>
                <button
                  type="button"
                  aria-pressed={showUsed}
                  onClick={() => void updateClientSettings({ usageLimitsShowUsed: true })}
                  className={cn(
                    "cursor-pointer rounded-sm px-1.5 py-0.5 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    showUsed
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t("Used")}
                </button>
              </div>
            </>
          ) : null}
          {activeEnvironmentId !== null ? (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={t("Refresh limits")}
              aria-busy={refreshing}
              disabled={refreshing}
              onClick={() => void handleRefresh()}
            >
              <RefreshIcon size="xs" refreshing={refreshing} />
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex max-h-[min(64vh,460px)] min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain pe-0.5">
        {active === null ? (
          <div className="flex min-h-24 items-center justify-center rounded-xl border border-border/60 bg-card/70 p-4 text-center text-xs text-muted-foreground">
            {t("No provider on this environment reports subscription limits.")}
          </div>
        ) : (
          <>
            <ProviderSwitcher
              panels={panels}
              activeId={active.instanceId}
              showUsed={showUsed}
              style={style}
              now={now}
              onSelectProvider={onSelectProvider}
            />

            {active.kind === "limits" ? (
              <ReadyProviderCard
                key={`${activeEnvironmentId ?? "local"}:${active.instanceId}`}
                entry={active.entry}
                environmentId={activeEnvironmentId}
                now={now}
                showUsed={showUsed}
                style={style}
                onToggleMode={toggleMode}
              />
            ) : active.kind === "codexCustomEndpointBlocked" ? (
              <CodexCustomEndpointCard item={active} environmentId={activeEnvironmentId} />
            ) : (
              <UnavailableProviderCard item={active} />
            )}
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/40 pt-1.5">
        <span className="truncate text-3xs text-muted-foreground">
          {active?.kind === "limits"
            ? style === "ring"
              ? t("Click a ring to switch left / used")
              : t("Click a bar to switch left / used")
            : ""}
        </span>
        <PopoverClose
          onClick={openUsageDetails}
          render={<Button size="xs" variant="ghost-muted" />}
        >
          {t("Usage details")}
          <ArrowUpRightIcon className="size-3" aria-hidden />
        </PopoverClose>
      </div>
    </div>
  );
}

const EMPTY_ENVIRONMENTS: readonly FooterLimitEnvironment[] = [];

export function FooterUsageLimits(props: {
  readonly environmentId: EnvironmentId | null;
  readonly environments?: readonly FooterLimitEnvironment[];
  readonly data: FooterLimitsData;
  readonly density: FooterDensity;
  readonly machineLabel: string | null;
}) {
  const { environmentId, environments = EMPTY_ENVIRONMENTS, data, density, machineLabel } = props;
  const t = useT();
  const [pickedEnvironmentId, setPickedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [selectedId, setSelectedId] = useState<ProviderInstanceId | null>(null);
  const urgent = mostUrgentLimit(data.entries);
  if (data.panels.length === 0) return null;
  const tone = urgent?.severity ?? "ok";
  const labels = limitsLabels(data);
  return (
    <FooterChip
      icon={<GaugeIcon />}
      density={density}
      tone={tone}
      popoverWidth="lg"
      ariaLabel={t("Subscription limits")}
      fullLabel={
        data.entries.length > 0 ? (
          data.entries.map((entry, index) => (
            <span key={entry.instanceId}>
              {index === 0 ? "" : " · "}
              <span className={FOOTER_TONE_CLASS[entry.severity]}>
                {entry.label} {entry.remaining}%
              </span>
            </span>
          ))
        ) : (
          <span>{labels.full}</span>
        )
      }
      compactLabel={labels.compact}
    >
      <LimitsPanel
        scopeEnvironmentId={environmentId}
        environments={environments}
        scopeData={data}
        machineLabel={machineLabel}
        pickedEnvironmentId={pickedEnvironmentId}
        onSelectEnvironment={(nextEnvironmentId) => {
          setPickedEnvironmentId(nextEnvironmentId);
          setSelectedId(null);
        }}
        selectedId={selectedId}
        onSelectProvider={setSelectedId}
      />
    </FooterChip>
  );
}
