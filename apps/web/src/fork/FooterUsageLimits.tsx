import { useAtomValue } from "@effect/atom-react";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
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
  formatDuration,
  limitsNotice,
  resetCreditChoices,
  usageWindowLabel,
} from "@t3tools/shared/usageLimitsCopy";
import { useNavigate } from "@tanstack/react-router";
import * as Duration from "effect/Duration";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react";
import { ArrowUpRightIcon, ExternalLinkIcon, GaugeIcon, Link2Icon, TicketIcon } from "lucide-react";
import { useState } from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { PopoverClose } from "../components/ui/popover";
import { RefreshIcon } from "../components/ui/refresh-icon";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { barColor } from "../components/usage/UsageLimits";
import { AccountChip } from "../components/usage/UsageLimitsPooled";
import { usageLimitsRefreshInput } from "../components/usage/usageLimitsRefresh";
import {
  readUsagePagePreferences,
  saveUsagePagePreferences,
} from "../components/usage/usagePagePreferences";
import { PROVIDER_PRESENTATION } from "../components/usage/usageProviders";
import { useNowMinute } from "../hooks/useNowMinute";
import { updateClientSettings, useClientSettings, usePrimarySettings } from "../hooks/useSettings";
import { useT } from "../hooks/useT";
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
  type FooterLimitPanelItem,
  footerLimitsStaleAfterMs,
  mostUrgentLimit,
  splitUsageWindowLabel,
  windowHasReset,
} from "./footerLimits.logic";
import { PlanBadge } from "./PlanBadge";
import { QuotaRing } from "./QuotaRing";
import { useEnableCodexCustomEndpointLimits } from "./useEnableCodexCustomEndpointLimits";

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
  onToggleMode,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly color: string;
  readonly stale: boolean;
  readonly showUsed: boolean;
  readonly now: number;
  readonly featured: boolean;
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
            featured ? "gap-3 p-2.5" : "gap-2.5 p-2",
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
        size={featured ? "lg" : "md"}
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

function ReadyProviderCard({
  entry,
  now,
  showUsed,
  onToggleMode,
}: {
  readonly entry: FooterLimitEntry;
  readonly now: number;
  readonly showUsed: boolean;
  readonly onToggleMode: () => void;
}) {
  const t = useT();
  const m = useMessages();
  const color = normalizeProviderAccentColor(entry.accentColor) ?? barColor(entry.driver);
  const plan = shortPlanLabel(entry.plan);
  const creditSummary =
    entry.resetCredits && entry.resetCredits.availableCount > 0
      ? resetCreditChoices(entry.resetCredits, { instanceId: entry.instanceId }, now, true, m)[0]
          ?.summary
      : null;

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

      <div
        className={cn("grid gap-1.5", entry.windows.length === 1 ? "grid-cols-1" : "grid-cols-2")}
      >
        {entry.windows.map((window) => (
          <WindowRingTile
            key={window.id}
            window={window}
            color={color}
            stale={entry.stale}
            showUsed={showUsed}
            now={now}
            featured={entry.windows.length === 1}
            onToggleMode={onToggleMode}
          />
        ))}
      </div>

      {creditSummary ? (
        <div className="flex items-center gap-1.5 border-t border-border/50 pt-2 text-2xs text-muted-foreground tabular-nums">
          <TicketIcon className="size-3.5 shrink-0 text-foreground/75" aria-hidden />
          <span className="min-w-0 truncate">{creditSummary}</span>
        </div>
      ) : null}

      {entry.otherAccounts.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t border-border/50 pt-2">
          <span className="text-3xs font-medium text-muted-foreground">
            {t("Other saved accounts ({count})", { count: entry.otherAccounts.length })}
          </span>
          <div className="flex flex-wrap gap-1">
            {entry.otherAccounts.slice(0, 4).map((account) => {
              const displayed =
                account.remaining === null
                  ? null
                  : usageLimitDisplayPercent(account.remaining, showUsed);
              const shortName = account.email
                ? account.email.split("@")[0]
                : account.id.slice(0, 6);
              return (
                <span
                  key={account.id}
                  className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/50 bg-muted/30 px-1.5 py-0.5 text-2xs text-muted-foreground"
                >
                  {account.email ? <AccountChip email={account.email} /> : null}
                  <span className="max-w-24 truncate">{shortName}</span>
                  <span
                    className={cn(
                      "shrink-0 font-medium tabular-nums",
                      displayed === null
                        ? "text-muted-foreground/75"
                        : account.severity === "ok"
                          ? "text-foreground"
                          : FOOTER_TONE_CLASS[account.severity],
                    )}
                  >
                    {displayed === null ? "-" : `${displayed}%`}
                  </span>
                </span>
              );
            })}
            {entry.otherAccounts.length > 4 ? (
              <span className="inline-flex items-center px-1 text-2xs text-muted-foreground tabular-nums">
                +{entry.otherAccounts.length - 4}
              </span>
            ) : null}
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

function LimitsPanel(props: {
  readonly environmentId: EnvironmentId | null;
  readonly panels: readonly FooterLimitPanelItem[];
  readonly machineLabel: string | null;
  readonly selectedId: ProviderInstanceId | null;
  readonly onSelectProvider: (instanceId: ProviderInstanceId) => void;
}) {
  const { environmentId, panels, machineLabel, selectedId, onSelectProvider } = props;
  const t = useT();
  const navigate = useNavigate();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  // Only mounted while the panel is open, so the minute clock runs only then.
  const now = Date.parse(`${useNowMinute()}Z`);

  const active = panels.find((item) => item.instanceId === selectedId) ?? panels[0] ?? null;
  const hasLimits = panels.some((item) => item.kind === "limits");

  const toggleMode = () => {
    void updateClientSettings({ usageLimitsShowUsed: !showUsed });
  };

  const handleRefresh = async () => {
    if (refreshing || environmentId === null) return;
    setRefreshing(true);
    await refreshProviders({
      environmentId,
      input: usageLimitsRefreshInput(false),
    });
    setRefreshing(false);
  };

  const openUsageDetails = () => {
    saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
    void navigate({ to: "/usage" });
  };

  if (active === null) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="font-medium text-foreground text-xs">{t("Subscription limits")}</span>
          {machineLabel !== null ? (
            <span className="truncate text-2xs text-muted-foreground">{machineLabel}</span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hasLimits ? (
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
          ) : null}
          {environmentId !== null ? (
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

      {panels.length > 1 ? (
        <div
          role="tablist"
          aria-label={t("Subscription providers")}
          className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/50 p-1"
        >
          {panels.map((item) => {
            const isSelected = item.instanceId === active.instanceId;
            const percent =
              item.kind === "limits"
                ? usageLimitDisplayPercent(item.entry.remaining, showUsed)
                : null;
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
      ) : null}

      {active.kind === "limits" ? (
        <ReadyProviderCard
          entry={active.entry}
          now={now}
          showUsed={showUsed}
          onToggleMode={toggleMode}
        />
      ) : active.kind === "codexCustomEndpointBlocked" ? (
        <CodexCustomEndpointCard item={active} environmentId={environmentId} />
      ) : (
        <UnavailableProviderCard item={active} />
      )}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="truncate text-3xs text-muted-foreground">
          {active.kind === "limits" ? t("Click a ring to switch left / used") : ""}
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

export function FooterUsageLimits(props: {
  readonly environmentId: EnvironmentId | null;
  readonly data: FooterLimitsData;
  readonly density: FooterDensity;
  readonly machineLabel: string | null;
}) {
  const { environmentId, data, density, machineLabel } = props;
  const t = useT();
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
        environmentId={environmentId}
        panels={data.panels}
        machineLabel={machineLabel}
        selectedId={selectedId}
        onSelectProvider={setSelectedId}
      />
    </FooterChip>
  );
}
