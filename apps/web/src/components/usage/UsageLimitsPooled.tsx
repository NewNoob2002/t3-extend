import { ProviderDriverKind } from "@t3tools/contracts"; // fork:
import {
  CHATGPT_USAGE_URL,
  collectCodexCustomEndpointBlocked, // fork:
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type CodexCustomEndpointBlocked, // fork:
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  type ResetCreditChoice,
} from "@t3tools/shared/usageLimits";
import { T, Var, useGT, useMessages, plural, part } from "gt-react";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AlertTriangleIcon,
  ExternalLinkIcon,
  InfoIcon,
  Link2Icon, // fork:
  TicketIcon,
} from "lucide-react";
import {
  createContext,
  Fragment,
  type ReactNode,
  type RefObject,
  use,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ensureLocalApi } from "../../localApi";
import {
  updateClientSettings, // fork:
  useClientSettings,
  usePrimarySettings,
} from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Badge } from "../ui/badge"; // fork:
import { Button } from "../ui/button";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Toggle, ToggleGroup } from "../ui/toggle-group"; // fork:
import { SharedTooltipTrigger } from "../ui/shared-tooltip"; // fork:
import {
  PaceIcon,
  ResetCreditDialog,
  ResetCredits, // fork:
  barColor,
  usePaceMark,
  useResetCredit,
} from "./UsageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatReadAgo, // fork:
  usageWindowLabel, // fork:
  formatDuration,
  formatResetsIn,
  resetCreditChoices,
} from "@t3tools/shared/usageLimitsCopy";
import { listsAccountUsage } from "@t3tools/client-runtime/fork/antigravityAccounts/usageRows"; // fork:
import { AccountUsageList } from "../../fork/AccountUsageList"; // fork:
import { PlanBadge } from "../../fork/PlanBadge"; // fork:
import { useEnableCodexCustomEndpointLimits } from "../../fork/useEnableCodexCustomEndpointLimits"; // fork:
import {
  poolUsageSummary,
  usageProviderCollapseKey,
} from "@t3tools/client-runtime/fork/usageCollapse/collapse"; // fork:
import { toggleUsageCollapsed, useUsageCollapsed } from "../../fork/usageCollapseStore"; // fork:
import { FoldChevron, FoldSummary } from "../../fork/UsageFold"; // fork:

export function accountInitials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
}

function accountHue(email: string): number {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

export function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Account ${{ initials: accountInitials(email) }}`}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-semibold"
      style={{ backgroundColor: `oklch(0.85 0.08 ${hue})`, color: `oklch(0.35 0.1 ${hue})` }}
    >
      {accountInitials(email)}
    </span>
  );
}

// fork: compact plan badge label for provider headers (e.g. "ChatGPT Pro 200 Subscription" -> "Pro 200").
function compactPlanLabel(plan: string | undefined): string | null {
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

// fork: severity-aware meter fill color matching Magpie's low-headroom cues.
function meterFillColor(remaining: number, color: string): string {
  if (remaining < 5) return "var(--destructive)";
  if (remaining < 20) return "var(--warning)";
  return color;
}

function AccountAvatar({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.redeem) {
    return (
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={
          account.displayName ??
          providerClients.get(account.driver)?.label ??
          String(account.driver)
        }
        accentColor={account.accentColor}
        showBadge={Boolean(account.displayName)}
        indicatorBackground="var(--popover)"
        className={cn("size-5", className)}
        iconClassName="size-4 text-foreground/80"
      />
    );
  }
  return account.email ? <AccountChip email={account.email} /> : null;
}

function AccountName({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.displayName) return <span className={className}>{account.displayName}</span>;
  if (account.email) {
    return (
      <span className={cn("inline-flex min-w-0 items-center", className)}>
        <AccountChip email={account.email} />
      </span>
    );
  }
  return (
    <span className={className}>
      {providerClients.get(account.driver)?.label ?? String(account.driver)}
    </span>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function SegmentPopover({
  account,
  window,
  reset,
  now,
  redeem,
  onRedeem,
  readAgoMs, // fork:
  paceMeaningful, // fork:
}: {
  readonly account: LimitAccount;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly now: number;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly onRedeem: (choice: ResetCreditChoice) => void;
  /** fork: how old a remembered reading is; absent for a live one. */
  readonly readAgoMs?: number | null | undefined;
  /** fork: false when the reading is too old for its pace to mean anything. */
  readonly paceMeaningful?: boolean | undefined;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceMeaningful === false ? null : paceRemainingPercent(window, now); // fork:
  const resetsIn = formatResetsIn(window, now, m, "in");
  const where =
    account.environments.length > 0
      ? account.environments.map((environment) => environment.label).join(", ")
      : account.sourceLabel;
  const choices =
    redeem && account.redeem && account.limits.resetCredits?.availableCount
      ? resetCreditChoices(account.limits.resetCredits, account.redeem.input, now, true, m)
      : [];
  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AccountAvatar account={account} />
          <span className="truncate">
            {account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver}
          </span>
          {account.current ? ( // fork:
            <Badge size="sm" variant="secondary">
              {gt({ context: "the account in use" })`Current`}
            </Badge>
          ) : null}
        </span>
        {account.email ? (
          <RedactedSensitiveText
            value={account.email}
            ariaLabel={gt`Toggle account email visibility`}
            revealTooltip={gt`Click to reveal email`}
            hideTooltip={gt`Click to hide email`}
            className="w-fit"
          />
        ) : null}
      </div>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        {account.plan ? (
          <Row label={gt({ context: "subscription plan" })`Plan`}>{account.plan}</Row>
        ) : null}
        {where ? (
          <Row
            label={
              account.environments.length > 0
                ? gt`Signed in`
                : gt({ context: "signed in through a source" })`Via`
            }
          >
            {where}
          </Row>
        ) : null}
      </dl>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <Row
          label={
            showUsed
              ? gt({ context: "consumed usage" })`Used`
              : gt({ context: "remaining usage" })`Left`
          }
        >
          {displayed}%
        </Row>
        {readAgoMs !== null && readAgoMs !== undefined ? ( // fork:
          <Row label={gt({ context: "when the usage was last read" })`Reading`}>
            {formatReadAgo(readAgoMs, m)}
            {paceMeaningful === false ? ` · ${gt`may be out of date`}` : ""}
          </Row>
        ) : null}
        {window.resetsAt ? (
          <Row label={gt({ context: "when the usage window resets" })`Resets`}>
            {formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)}
            {resetsIn ? ` · ${resetsIn}` : ""}
          </Row>
        ) : null}
        {timeLeft !== null ? (
          <Row label={gt`Even pace`}>
            {showUsed
              ? gt`${{ elapsed: usageLimitDisplayPercent(timeLeft, true) }}% used by now`
              : gt`${{ timeLeft }}% left by now`}
          </Row>
        ) : null}
        {reset && reset.restoresPercent > 0 ? (
          <Row label={gt({ context: "a reset credit restores part of the pool" })`Restores`}>
            {gt`+${{ percent: reset.restoresPercent }}% of pool`}
          </Row>
        ) : null}
      </dl>
      {choices.length > 0 && redeem ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          {choices.map((choice) => (
            <span key={choice.key} className="flex items-center gap-3">
              <span className="tabular-nums">{choice.summary}</span>
              {choice.availableCount > 0 ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={redeem.busy || !redeem.canManageProviders}
                  className="ms-auto"
                  onClick={() => onRedeem(choice)}
                >
                  {redeem.busy ? gt`Using…` : choice.actionLabel}
                </Button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Every segment on the page shares one popover, so hovering or clicking another
 * segment moves it instead of opening a second one. The payload is the segment
 * it currently describes.
 */
export type SegmentPayload = Omit<Parameters<typeof SegmentPopover>[0], "now" | "onRedeem">; // fork: exported for the account list
export const SegmentPopoverContext = createContext<ReturnType<
  // fork: exported for the account list
  typeof PopoverCreateHandle<SegmentPayload>
> | null>(null);

function ActiveSegmentPopover({
  handle,
  actions,
  payload,
  pools,
  now,
}: {
  readonly handle: ReturnType<typeof PopoverCreateHandle<SegmentPayload>>;
  readonly actions: RefObject<PopoverPrimitive.Root.Actions | null>;
  readonly payload: SegmentPayload;
  readonly pools: readonly LimitPool[];
  readonly now: number;
}) {
  const available = pools.some((pool) =>
    displayLimitWindows(pool).some((window) =>
      window.members.some(
        (member) =>
          member.account.key === payload.account.key &&
          member.window.id === payload.window.id &&
          member.window.kind === payload.window.kind &&
          Boolean(member.account.redeem) === Boolean(payload.redeem),
      ),
    ),
  );
  // The trigger is gone, so the popup has nothing to anchor to: an exit transition would
  // slide it to the viewport origin. Unmount it outright, which also clears Base UI's
  // active-trigger bookkeeping so the segment can open again when it comes back.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the popover handle and unmounts the Base UI popup before paint when its trigger is gone
  useLayoutEffect(() => {
    if (available) return;
    handle.close();
    actions.current?.unmount();
  }, [available, handle, actions]);
  return (
    <PopoverPopup side="top" sideOffset={6}>
      <SegmentPopover
        {...payload}
        now={now}
        onRedeem={(choice) => {
          handle.close();
          payload.redeem?.confirm(choice);
        }}
      />
    </PopoverPopup>
  );
}

/**
 * The confirm is a sibling of the popover, not a child: dialogs stack under
 * popovers, and the popover closes as the confirm opens.
 */
function PoolSegment({
  account,
  ...props
}: {
  readonly account: LimitAccount;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly refillPercent: number;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
}) {
  return account.redeem ? (
    <RedeemableSegment account={account} redeemAt={account.redeem} {...props} />
  ) : (
    <SegmentTriggers account={account} redeem={null} {...props} />
  );
}

function RedeemableSegment({
  redeemAt,
  ...props
}: Omit<Parameters<typeof SegmentTriggers>[0], "redeem"> & {
  readonly redeemAt: NonNullable<LimitAccount["redeem"]>;
}) {
  const redeem = useResetCredit(redeemAt.environmentId);
  const gt = useGT();
  return (
    <>
      <SegmentTriggers redeem={redeem} {...props} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {/* The popover closed before the confirm, so progress and the outcome need a home outside it. */}
      {redeem.busy || redeem.status ? (
        <span role="status" className="col-span-full text-xs text-muted-foreground">
          <AccountName account={props.account} className="font-medium text-foreground" />{" "}
          {redeem.busy ? gt`Using reset credit…` : redeem.status}
        </span>
      ) : null}
    </>
  );
}

function SegmentTriggers({
  account,
  window,
  reset,
  redeem,
  refillPercent,
  color,
  now,
  index,
  showAccountName,
}: SegmentPayload & {
  readonly refillPercent: number;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const popover = use(SegmentPopoverContext) ?? undefined;
  const payload: SegmentPayload = { account, window, reset, redeem };
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceRemainingPercent(window, now);
  const [segmentRef, paceMark] = usePaceMark(
    timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed),
  );
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m);
  const refillIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const gt = useGT();
  const name =
    account.displayName ?? (account.email ? accountInitials(account.email) : account.driver);
  const segmentLabel = [
    showUsed
      ? gt`${{ name }}: ${{ used: displayed }}% used`
      : gt`${{ name }}: ${{ remaining }}% left`,
    resetsIn,
    timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
    credits
      ? gt`${plural(
          { count: credits },
          {
            one: part`${{ count: credits }} reset credit banked`,
            other: part`${{ count: credits }} reset credits banked`,
          },
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  const showRefillHatch = remaining < 100 && Boolean(reset) && refillPercent > 0;
  const hatchWidth = Math.min(100 - remaining, refillPercent);
  // A bare 45° gradient repeats every 5√2px, so some stripes rasterize thinner; a whole-pixel tile doesn't.
  const hatchPattern = {
    backgroundImage: `repeating-linear-gradient(135deg, transparent 0 1px, ${color} 1px 2px, transparent 2px 50%)`,
    backgroundSize: "7px 7px",
  };
  return (
    <>
      <PopoverTrigger
        handle={popover}
        payload={payload}
        openOnHover
        render={
          <button
            ref={segmentRef}
            type="button"
            style={{ gridColumn: index, gridRow: 1, ...paceMark?.gappedTrack }}
            aria-label={segmentLabel}
            className="relative h-6 min-w-0 cursor-pointer rounded-md bg-muted text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[popup-open]:ring-1 data-[popup-open]:ring-inset data-[popup-open]:ring-border" // fork: compact segment bar
          />
        }
      >
        <div aria-hidden className="absolute inset-0 overflow-hidden rounded-md">
          {/* Clipped inside the rounded clip so the bar's own corners keep their antialiasing. */}
          <div className="absolute inset-0" style={paceMark?.gap}>
            <div
              aria-hidden
              className="absolute inset-y-0 left-0 overflow-hidden rounded-md"
              style={{ width: `${displayed}%` }}
            >
              <div className="absolute inset-0 opacity-35" style={{ backgroundColor: color }} />
              {showUsed && showRefillHatch && displayed > 0 ? (
                <div
                  aria-hidden
                  className="absolute inset-y-0 right-0 opacity-20"
                  style={{
                    width: `${(hatchWidth / displayed) * 100}%`,
                    ...hatchPattern,
                  }}
                />
              ) : null}
            </div>
            {!showUsed && showRefillHatch ? (
              <div
                aria-hidden
                className="absolute inset-y-0 right-0 opacity-20"
                style={{
                  width: `${hatchWidth}%`,
                  ...hatchPattern,
                }}
              />
            ) : null}
          </div>
        </div>
        {paceMark ? (
          <span
            aria-hidden
            className="absolute inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={paceMark.tick}
          />
        ) : null}
        <span
          aria-hidden
          className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-md text-3xs leading-none font-semibold text-foreground/80 tabular-nums @2xl/pool:hidden"
        >
          {index}
        </span>
        <div className="relative hidden h-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md px-2 text-xs @2xl/pool:flex">
          {showAccountName ? (
            <AccountName
              account={account}
              className="min-w-0 truncate font-medium text-foreground"
            />
          ) : null}
          {/* A single-account bar repeats the headline percentage. */}
          {showAccountName ? (
            <span className="shrink-0 font-semibold text-foreground tabular-nums">
              {usageLimitDisplayPercent(remaining, showUsed)}%
            </span>
          ) : null}
          {resetsIn || credits ? (
            <span className="ms-auto flex min-w-0 items-center gap-1.5 overflow-hidden rounded-sm bg-background/85 px-1.5 py-0.5 text-2xs whitespace-nowrap text-foreground tabular-nums">
              {refillIn ?? ""}
              {credits ? (
                <>
                  {resetsIn ? (
                    <span aria-hidden className="text-muted-foreground">
                      ·
                    </span>
                  ) : null}
                  <span aria-hidden className="inline-flex items-center gap-0.5 font-semibold">
                    <TicketIcon className="size-3" aria-hidden />
                    {credits}
                  </span>
                </>
              ) : null}
            </span>
          ) : null}
        </div>
      </PopoverTrigger>
      <LegendRow payload={payload} color={color} now={now} index={index} />
    </>
  );
}

function LegendRow({
  payload,
  color,
  now,
  index,
}: {
  readonly payload: SegmentPayload;
  readonly color: string;
  readonly now: number;
  readonly index: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const popover = use(SegmentPopoverContext) ?? undefined;
  const { account, window } = payload;
  const remaining = remainingPercent(window);
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const gt = useGT();
  return (
    <PopoverTrigger
      handle={popover}
      payload={payload}
      style={{ gridColumn: "1 / -1", gridRow: index + 1 }}
      render={<Button variant="ghost" size="compact" />}
      className="min-w-0 @2xl/pool:hidden"
    >
      <span className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-3xs leading-none font-semibold text-foreground/80 tabular-nums">
        <span
          aria-hidden
          className="absolute inset-0 rounded-sm opacity-35"
          style={{ backgroundColor: color }}
        />
        <span className="sr-only">{`${gt`Segment`} `}</span>
        <span className="relative">{index}</span>
      </span>
      <AccountName account={account} className="min-w-0 truncate font-medium text-foreground" />
      <span className="shrink-0 font-semibold text-foreground tabular-nums">
        {usageLimitDisplayPercent(remaining, showUsed)}%
      </span>
      <span className="ms-auto flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
        {resetsIn ?? ""}
        {credits ? (
          <>
            {resetsIn ? <span aria-hidden>·</span> : null}
            <span
              aria-hidden
              className="inline-flex items-center gap-0.5 font-semibold text-foreground"
            >
              <TicketIcon className="size-3" aria-hidden />
              {credits}
            </span>
            <span className="sr-only">
              {gt`${plural(
                { count: credits },
                {
                  one: part`${{ count: credits }} reset credit banked`,
                  other: part`${{ count: credits }} reset credits banked`,
                },
              )}`}
            </span>
          </>
        ) : null}
      </span>
    </PopoverTrigger>
  );
}

// fork: Magpie-inspired thin meter block for a single-account window inside a provider card.
function SingleAccountWindowMeter({
  pool,
  member,
  color,
  now,
  label,
  description,
  redeem,
}: {
  readonly pool: LimitPoolWindow;
  readonly member: LimitPoolMember;
  readonly color: string;
  readonly now: number;
  readonly label?: string | null | undefined;
  readonly description?: string | undefined;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const popover = use(SegmentPopoverContext) ?? undefined;
  const gt = useGT();
  const m = useMessages();
  const { account, window } = member;
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceRemainingPercent(window, now);
  const [barRef, paceMark] = usePaceMark(
    timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed),
  );
  const accent = normalizeProviderAccentColor(account.accentColor) ?? color;
  const fill = meterFillColor(remaining, accent);
  const reset = pool.resets.find((entry) => entry.member.account.key === account.key);
  const resetsIn = formatResetsIn(window, now, m);
  const resetsAt = window.resetsAt
    ? formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)
    : null;
  const title = label === null ? null : (label ?? usageWindowLabel(pool.label, m));
  const payload: SegmentPayload = { account, window, reset, redeem };
  const toneClass =
    remaining < 5
      ? "text-destructive-foreground"
      : remaining < 20
        ? "text-warning-foreground"
        : "text-foreground";
  const ariaLabel = [
    title,
    showUsed ? gt`${{ used: displayed }}% used` : gt`${{ remaining }}% left`,
    resetsIn,
    timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-medium text-foreground/90">
          {title ?? usageWindowLabel(pool.label, m)}
        </span>
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              onClick={() => void updateClientSettings({ usageLimitsShowUsed: !showUsed })}
              className={cn(
                "shrink-0 cursor-pointer rounded-sm font-semibold tabular-nums outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                toneClass,
              )}
            />
          }
          label={showUsed ? gt`Switch to remaining` : gt`Switch to used`}
        >
          {showUsed ? gt`${{ used: displayed }}% used` : gt`${{ remaining }}% left`}
        </SharedTooltipTrigger>
      </div>

      <PopoverTrigger
        handle={popover}
        payload={payload}
        openOnHover
        render={
          <button
            ref={barRef}
            type="button"
            aria-label={ariaLabel}
            className="relative h-2 w-full cursor-pointer rounded-full bg-foreground/10 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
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
            aria-hidden
            className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={paceMark.tick}
          />
        ) : null}
      </PopoverTrigger>

      <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground tabular-nums">
        <span className="min-w-0 truncate">
          {resetsAt && resetsIn
            ? `${resetsIn} · ${resetsAt}`
            : (resetsIn ?? (window.usedPercent === 0 ? gt`Not used yet` : ""))}
        </span>
        {pool.pace ? <PaceIcon pace={pool.pace} /> : null}
      </div>

      {description ? <p className="text-2xs text-muted-foreground">{description}</p> : null}
    </div>
  );
}

// fork: wraps SingleAccountWindowMeter with reset-credit confirmation dialog when redeemable.
function SingleAccountWindowItem({
  pool,
  member,
  color,
  now,
  label,
  description,
}: {
  readonly pool: LimitPoolWindow;
  readonly member: LimitPoolMember;
  readonly color: string;
  readonly now: number;
  readonly label?: string | null | undefined;
  readonly description?: string | undefined;
}) {
  const redeemAt = member.account.redeem;
  if (!redeemAt) {
    return (
      <SingleAccountWindowMeter
        pool={pool}
        member={member}
        color={color}
        now={now}
        label={label}
        description={description}
        redeem={null}
      />
    );
  }
  return (
    <RedeemableSingleAccountWindowMeter
      redeemAt={redeemAt}
      pool={pool}
      member={member}
      color={color}
      now={now}
      label={label}
      description={description}
    />
  );
}

function RedeemableSingleAccountWindowMeter({
  redeemAt,
  ...props
}: Omit<Parameters<typeof SingleAccountWindowMeter>[0], "redeem"> & {
  readonly redeemAt: NonNullable<LimitAccount["redeem"]>;
}) {
  const redeem = useResetCredit(redeemAt.environmentId);
  return (
    <>
      <SingleAccountWindowMeter {...props} redeem={redeem} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
    </>
  );
}

function PoolBar({
  pool,
  color,
  now,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
}) {
  const restores = new Map(pool.resets.map((reset) => [reset.member.account.key, reset]));
  const gt = useGT();
  return (
    <div className="@container/pool min-w-0">
      <div
        className="grid gap-x-1 gap-y-1"
        style={{ gridTemplateColumns: `repeat(${pool.columns.length}, minmax(0, 1fr))` }}
      >
        {pool.columns.map((member, position) =>
          member.window ? (
            <PoolSegment
              key={member.account.key}
              account={member.account}
              window={member.window}
              reset={restores.get(member.account.key)}
              refillPercent={member.refillPercent}
              color={normalizeProviderAccentColor(member.account.accentColor) ?? color}
              now={now}
              index={position + 1}
              showAccountName={pool.columns.length > 1}
            />
          ) : pool.kind === "monthly" && member.account.limits.zeroSpendCap ? (
            <div
              key={member.account.key}
              style={{ gridColumn: position + 1, gridRow: 1 }}
              className="flex h-6 min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-md border border-dashed border-border text-3xs whitespace-nowrap text-muted-foreground @2xl/pool:justify-start @2xl/pool:px-2 @2xl/pool:text-xs"
            >
              <AccountName
                account={member.account}
                className="hidden min-w-0 truncate @2xl/pool:inline-flex"
              />
              {gt`$0 cap`}
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

function PoolWindowCard({
  pool,
  color,
  now,
  label,
  description,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly label?: string | null | undefined;
  readonly description?: string | undefined;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  return (
    <div
      className="flex flex-col gap-2.5 rounded-lg border border-border/50 bg-background/60 p-3" // fork: Magpie compact card
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          {label !== null ? (
            <span className="text-xs font-medium text-foreground">
              {label ?? usageWindowLabel(pool.label, m) /* fork: */}
            </span>
          ) : null}
          <span className="flex items-baseline gap-1">
            <span className="text-base font-semibold text-foreground tabular-nums">
              {usageLimitDisplayPercent(pool.remainingPercent, showUsed)}%
            </span>
            <span className="text-2xs text-muted-foreground">
              {showUsed ? (
                <T context="consumed usage percentage">used</T>
              ) : (
                <T context="remaining usage percentage">left</T>
              )}
            </span>
          </span>
          {pool.pace ? <PaceIcon pace={pool.pace} /> : null}
        </div>
        {nextRefill && pool.columns.length > 1 ? (
          <span className="text-2xs text-muted-foreground tabular-nums">
            <T context="usage limit refill">
              <span className="font-medium text-foreground">
                ↻ +<Var>{nextRefill.restoresPercent}</Var>%
              </span>{" "}
              in <Var>{formatDuration(nextRefill.at - now, m)}</Var>
            </T>
          </span>
        ) : null}
      </div>
      <PoolBar pool={pool} color={color} now={now} />
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
    </div>
  );
}

type ExternalUsageLink = ReturnType<typeof collectExternalUsageLinks>[number];

function ExternalUsageMessage({ link }: { readonly link: ExternalUsageLink }) {
  return link.url === CHATGPT_USAGE_URL ? (
    <T>
      T3 Extend cannot show limits for ChatGPT connections. View your usage in ChatGPT, or use a
      Codex CLI subscription login to see limits here.
    </T>
  ) : (
    (link.message ?? null)
  );
}

function ManageUsageButton({ link }: { readonly link: ExternalUsageLink }) {
  const gt = useGT();
  return (
    <Button
      variant="ghost-muted"
      size="xs"
      onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
    >
      {gt`Manage usage`}
      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </Button>
  );
}

/** A provider that already has limit bars keeps its external usage note behind an info button. */
function ExternalUsageInfo({ link }: { readonly link: ExternalUsageLink }) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={<Button size="icon-micro" variant="ghost-muted" aria-label={link.label} />}
      >
        <InfoIcon className="size-3.5" />
      </PopoverTrigger>
      <PopoverPopup
        side="bottom"
        align="start"
        width="md"
        padding="compact"
        aria-label={link.label}
      >
        <div className="flex flex-col items-start gap-1.5 text-xs">
          <p className="text-foreground">
            <ExternalUsageMessage link={link} />
          </p>
          <p className="break-words text-muted-foreground">{link.accounts.join(", ")}</p>
          <span className="-ms-2">
            <ManageUsageButton link={link} />
          </span>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

// fork: actionable Magpie card when Codex has a ChatGPT login behind a custom endpoint.
function CodexCustomEndpointCard({
  item,
  showEnvironment,
}: {
  readonly item: CodexCustomEndpointBlocked;
  readonly showEnvironment: boolean;
}) {
  const gt = useGT();
  const plan = compactPlanLabel(item.plan);
  const { canManage, isEnabling, enable } = useEnableCodexCustomEndpointLimits(item.environmentId);
  const enabling = isEnabling(item.environmentId, item.instanceId);

  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card/55 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <ProviderInstanceIcon
            driverKind={ProviderDriverKind.make("codex")}
            displayName={item.displayName}
            indicatorBackground="var(--card)"
            className="size-6"
            iconClassName="size-4 text-foreground/85"
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <h2 className="truncate text-sm font-medium text-foreground">{item.displayName}</h2>
              <PlanBadge plan={plan} />
              {showEnvironment ? (
                <span className="truncate text-2xs text-muted-foreground">
                  {item.environmentLabel}
                </span>
              ) : null}
            </div>
            {item.email ? (
              <span className="truncate text-xs text-muted-foreground">{item.email}</span>
            ) : null}
          </div>
        </div>
        <Badge size="sm" variant="warning">
          {gt`Custom endpoint`}
        </Badge>
      </div>

      {item.endpoint ? (
        <div className="flex items-center gap-1.5 rounded-lg border border-border/50 bg-muted/30 px-2.5 py-1.5 text-xs text-muted-foreground">
          <Link2Icon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate font-mono">{item.endpoint}</span>
        </div>
      ) : null}

      <p className="text-xs leading-relaxed text-muted-foreground">
        <T>
          Codex is using a custom endpoint, so subscription limits are hidden by default. Enable
          reading to fetch your signed-in ChatGPT account's limits through Codex CLI.
        </T>
      </p>

      <div className="mt-auto flex justify-end">
        <Button
          size="xs"
          disabled={!canManage || enabling}
          onClick={() => void enable(item.environmentId, item.instanceId)}
        >
          {enabling ? gt`Enabling…` : gt`Enable subscription limits`}
        </Button>
      </div>
    </section>
  );
}

function PoolSection({
  pool,
  now,
  links,
}: {
  readonly pool: LimitPool;
  readonly now: number;
  readonly links: readonly ExternalUsageLink[];
}) {
  const color = barColor(pool.driver);
  const label = providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const windows = displayLimitWindows(pool);
  const m = useMessages();
  const gt = useGT(); // fork:
  const listed = listsAccountUsage(pool); // fork:
  const singleAccount = pool.accounts.length === 1 ? pool.accounts[0] : undefined; // fork:
  const multiAccount = pool.accounts.length > 1; // fork:
  const collapseKey = usageProviderCollapseKey(pool.driver); // fork:
  const collapsed = useUsageCollapsed(collapseKey); // fork:
  const contentId = useId(); // fork:
  const plan = compactPlanLabel(singleAccount?.tier ?? singleAccount?.plan); // fork:
  const creditCount = singleAccount?.limits.resetCredits?.availableCount ?? 0; // fork:

  return (
    <section
      className={cn(
        "@container/usage flex min-w-0 flex-col gap-3.5 rounded-xl border border-border/60 bg-card/55 p-4",
        multiAccount && "lg:col-span-2",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-foreground">
          {/* fork: the name, icon and count are one button that folds the block */}
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls={contentId}
            onClick={() => toggleUsageCollapsed(collapseKey)}
            className="-mx-1.5 flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <FoldChevron open={!collapsed} />
            <ProviderInstanceIcon
              driverKind={pool.driver}
              displayName={label}
              indicatorBackground="var(--card)"
              className="size-5"
              iconClassName="size-4 text-foreground/85"
            />
            <span>{label}</span>
            {listed ? (
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {gt`${plural({ count: pool.accounts.length }, { one: part`${{ count: pool.accounts.length }} account`, other: part`${{ count: pool.accounts.length }} accounts` })}`}
              </span>
            ) : null}
          </button>
          {singleAccount ? ( // fork:
            <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-normal text-muted-foreground">
              {singleAccount.email ? (
                <>
                  <AccountChip email={singleAccount.email} />
                  <span className="max-w-52 truncate">{singleAccount.email}</span>
                </>
              ) : null}
              {pool.driver === "antigravity" && singleAccount.email ? (
                <Badge size="sm" variant="secondary">
                  {gt({ context: "the account in use" })`Current`}
                </Badge>
              ) : null}
              <PlanBadge plan={plan} />
              {singleAccount.snapshot ? (
                <span className="shrink-0 tabular-nums">
                  {formatReadAgo(Math.max(0, now - Date.parse(singleAccount.limits.checkedAt)), m)}
                </span>
              ) : null}
              {creditCount > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-sm bg-muted/60 px-1.5 py-0.5 text-2xs font-medium text-foreground tabular-nums">
                  <TicketIcon className="size-3" aria-hidden />
                  {creditCount}
                </span>
              ) : null}
            </span>
          ) : null}
          {collapsed ? <FoldSummary summary={poolUsageSummary(pool)} /> : null}
          {links.map((link) => (
            <ExternalUsageInfo key={`${link.driver}:${link.url}`} link={link} />
          ))}
        </h2>
      </div>

      <div id={contentId} className={collapsed ? "hidden" : "flex flex-col gap-3"}>
        {collapsed ? null : listed ? (
          /* fork: several Antigravity accounts render as Magpie nested account cards */
          <AccountUsageList pool={pool} color={color} now={now} />
        ) : singleAccount ? (
          /* fork: single-account providers use Magpie's clean 2-column thin-bar grid */
          <>
            <div
              className={cn(
                "grid gap-x-5 gap-y-3.5",
                windows.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2",
              )}
            >
              {windows.map((window) => {
                const member = window.members[0];
                if (!member) return null;
                const details =
                  pool.driver === "cursor"
                    ? cursorUsageWindowDetails(window.id, pool, m)
                    : undefined;
                return (
                  <SingleAccountWindowItem
                    key={`${window.kind}:${window.id}`}
                    pool={window}
                    member={member}
                    color={color}
                    now={now}
                    label={details?.label}
                    description={details?.description}
                  />
                );
              })}
            </div>
            {singleAccount.redeem &&
            singleAccount.limits.resetCredits &&
            singleAccount.limits.resetCredits.availableCount > 0 ? (
              <div className="border-t border-border/50 pt-2.5">
                <ResetCredits
                  environmentId={singleAccount.redeem.environmentId}
                  input={singleAccount.redeem.input}
                  credits={singleAccount.limits.resetCredits}
                  now={now}
                />
              </div>
            ) : null}
          </>
        ) : (
          <div
            className={cn(
              "grid gap-3",
              windows.length === 1 ? "grid-cols-1" : "grid-cols-1 xl:grid-cols-2",
            )}
          >
            {windows.map((window) => {
              const details =
                pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
              return (
                <PoolWindowCard
                  key={`${window.kind}:${window.id}`}
                  pool={window}
                  color={color}
                  now={now}
                  label={details?.label}
                  description={details?.description}
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export function UsageLimitsPooled({
  presentations,
  now,
}: {
  readonly presentations: Parameters<typeof collectLimitAccounts>[0];
  readonly now: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const [segmentPopover] = useState(() => PopoverCreateHandle<SegmentPayload>());
  const segmentPopoverActions = useRef<PopoverPrimitive.Root.Actions | null>(null);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const codexBlocked = collectCodexCustomEndpointBlocked(presentations); // fork:
  const quotaSources = collectHttpQuotaSources(presentations);
  const notices = collectLimitNotices(presentations, m);
  const externalLinks = collectExternalUsageLinks(presentations, m);
  const unplacedLinks = externalLinks.filter(
    (link) => !pools.some((pool) => pool.driver === link.driver),
  );
  const hasAnyContent =
    pools.length > 0 ||
    codexBlocked.length > 0 ||
    notices.length > 0 ||
    externalLinks.length > 0 ||
    quotaSources.length > 0;

  return (
    <div className="flex flex-col gap-5">
      {!hasAnyContent ? (
        <p className="text-sm text-muted-foreground">
          <T>No provider on the selected environments reports subscription limits.</T>
        </p>
      ) : null}

      {pools.length > 0 ? ( // fork: quick Left / Used switcher on the Limits view
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {gt`${plural(
              { count: pools.length },
              {
                one: part`${{ count: pools.length }} provider reporting limits`,
                other: part`${{ count: pools.length }} providers reporting limits`,
              },
            )}`}
          </span>
          <ToggleGroup
            aria-label={gt`Usage display mode`}
            variant="segmented"
            value={[showUsed ? "used" : "left"]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "left" || value === "used") {
                void updateClientSettings({ usageLimitsShowUsed: value === "used" });
              }
            }}
          >
            <Toggle value="left">{gt({ context: "remaining usage" })`Left`}</Toggle>
            <Toggle value="used">{gt({ context: "consumed usage" })`Used`}</Toggle>
          </ToggleGroup>
        </div>
      ) : null}

      <SegmentPopoverContext value={segmentPopover}>
        {pools.length > 0 || codexBlocked.length > 0 ? (
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            {pools.map((pool) => (
              <Fragment key={pool.driver}>
                <PoolSection
                  pool={pool}
                  now={now}
                  links={externalLinks.filter((link) => link.driver === pool.driver)}
                />
              </Fragment>
            ))}
            {codexBlocked.map((item) => (
              <CodexCustomEndpointCard
                key={`${item.environmentId}:${item.instanceId}`}
                item={item}
                showEnvironment={presentations.size > 1}
              />
            ))}
          </div>
        ) : null}
      </SegmentPopoverContext>

      <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
        {({ payload }) =>
          payload ? (
            <ActiveSegmentPopover
              handle={segmentPopover}
              actions={segmentPopoverActions}
              payload={payload}
              pools={pools}
              now={now}
            />
          ) : null
        }
      </Popover>

      {quotaSources.map((source) => (
        <section
          key={source.key}
          className="space-y-3 rounded-xl border border-border/60 bg-card/55 p-4"
        >
          <h2 className="text-sm font-medium">{source.label}</h2>
          {source.quotaAccounts?.map((account) => (
            <div key={account.id} className="space-y-1">
              <h3 className="text-sm font-medium">{account.label}</h3>
              {account.windows.map((window) => {
                const remaining = remainingPercent(window);
                const reset = formatResetsIn(window, now, m);
                return (
                  <div
                    key={window.id}
                    className="flex justify-between gap-3 text-sm text-muted-foreground"
                  >
                    <span>{usageWindowLabel(window.label, m) /* fork: */}</span>
                    <span className="tabular-nums">
                      {showUsed
                        ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
                        : gt`${{ remaining }}% left`}
                      {reset ? ` · ${reset}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}
      {unplacedLinks.map((link) => (
        <section
          key={`${link.driver}:${link.url}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/55 p-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {link.url === CHATGPT_USAGE_URL ? (
              <OpenAI className="size-5 shrink-0" aria-hidden="true" />
            ) : null}
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-medium">{link.label}</h2>
              <p className="text-xs break-words text-muted-foreground">
                {link.accounts.join(", ")}
              </p>
              <p className="max-w-xl text-xs text-muted-foreground empty:hidden">
                <ExternalUsageMessage link={link} />
              </p>
            </div>
          </div>
          <ManageUsageButton link={link} />
        </section>
      ))}
      <LimitNotices notices={notices} />
    </div>
  );
}

function LimitNotices({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <Alert variant="warning" controlAlignment="first-line">
      <AlertTriangleIcon />
      {notices.map((notice) => (
        <AlertTitle key={notice} className="break-words">
          {notice}
        </AlertTitle>
      ))}
    </Alert>
  );
}
