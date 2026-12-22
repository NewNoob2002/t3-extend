// fork: Usage > Limits for an Antigravity pool of several Google accounts, styled after Magpie's
// nested account cards: pooled summary on top, then one crisp sub-card per saved account.
// Everything the segment card shows is kept: the pooled share with its pace and next refill, a pace
// tick on every bar, the refill hatching, reset credits, and the segment popover on each cell.
import { useClientSettings } from "../hooks/useSettings";
import { formatAntigravityReset } from "@t3tools/client-runtime/fork/antigravityAccounts/accounts";
import { accountRefreshTarget } from "@t3tools/client-runtime/fork/antigravityAccounts/refresh";
import {
  accountUsageFamilySpent,
  accountUsageGroups,
  accountUsageRows,
  type AccountUsageColumn,
  type AccountUsageGroup,
  type AccountUsageRow,
  type AccountUsageSection,
} from "@t3tools/client-runtime/fork/antigravityAccounts/usageRows";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { forecastWindowUsage } from "@t3tools/shared/fork/usageForecast";
import {
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import {
  antigravityQuotaGroupLabel,
  formatReadAgo,
  formatResetsIn,
  usageWindowLabel,
} from "@t3tools/shared/usageLimitsCopy";
import { part, plural, useGT, useMessages } from "gt-react";
import { TicketIcon } from "lucide-react";
import { type ReactNode, use, useId } from "react";

import {
  AccountChip,
  SegmentPopoverContext,
  type SegmentPayload,
} from "../components/usage/UsageLimitsPooled";
import {
  PaceIcon,
  ResetCreditDialog,
  usePaceMark,
  useResetCredit,
} from "../components/usage/UsageLimits";
import { Badge } from "../components/ui/badge";
import { PopoverTrigger } from "../components/ui/popover";
import { useT, useUiLocale } from "../hooks/useT";
import { cn } from "../lib/utils";
import {
  accountRowsUsageSummary,
  usageSectionCollapseKey,
} from "@t3tools/client-runtime/fork/usageCollapse/collapse";
import { PlanBadge } from "./PlanBadge";
import { QuotaRing } from "./QuotaRing";
import { EarlyExhaustionCallout, useUsageForecastText } from "./UsageForecastNote";
import { toggleUsageCollapsed, useUsageCollapsed } from "./usageCollapseStore";
import {
  useUsageLimitsDisplayStyle,
  type UsageLimitsDisplayStyle,
} from "./usageLimitsDisplayStore";
import { FoldChevron, FoldSummary } from "./UsageFold";
import {
  ProbeFailureNote,
  RefreshAccountButton,
  RefreshAllAccountsButton,
  useAccountUsageRefresh,
  type AccountUsageRefresh,
} from "./RefreshAccountUsage";

function barToneColor(remaining: number, color: string): string {
  if (remaining < 5) return "var(--destructive)";
  if (remaining < 20) return "var(--warning)";
  return color;
}

function cellTone(remaining: number): "ok" | "warning" | "danger" {
  if (remaining < 5) return "danger";
  if (remaining < 20) return "warning";
  return "ok";
}

function CellBar({
  remaining,
  showUsed,
  color,
  refillPercent,
  paceLeft,
}: {
  readonly remaining: number;
  readonly showUsed: boolean;
  readonly color: string;
  readonly refillPercent: number;
  /** Where an even pace would stand; null draws no tick. */
  readonly paceLeft: number | null;
}) {
  const [barRef, paceMark] = usePaceMark(
    paceLeft === null ? null : usageLimitDisplayPercent(paceLeft, showUsed),
  );
  const fill = barToneColor(remaining, color);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  return (
    <div
      ref={barRef}
      aria-hidden
      className="relative h-1 min-w-12 flex-1 rounded-full bg-foreground/10"
    >
      <div className="absolute inset-0 overflow-hidden rounded-full" style={paceMark?.gap}>
        {displayed > 0 ? (
          <div
            className="absolute inset-y-0 left-0 min-w-1 rounded-full"
            style={{
              width: `${displayed}%`,
              backgroundColor: fill,
            }}
          />
        ) : null}
        {remaining < 100 && refillPercent > 0 ? (
          <div
            className="absolute inset-y-0 opacity-60"
            style={{
              right: `${showUsed ? remaining : 0}%`,
              width: `${Math.min(100 - remaining, refillPercent)}%`,
              backgroundImage: `repeating-linear-gradient(135deg, ${fill} 0 1px, transparent 1px 3px)`,
            }}
          />
        ) : null}
      </div>
      {paceMark ? (
        <span
          className="absolute -inset-y-0.5 w-px -translate-x-1/2 rounded-full bg-foreground/75"
          style={paceMark.tick}
        />
      ) : null}
    </div>
  );
}

function AccountCell({
  row,
  member,
  reset,
  label,
  name,
  color,
  now,
  redeem,
  style,
  alignResetColumn = false,
}: {
  readonly row: AccountUsageRow;
  readonly member: LimitPoolMember;
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  /** The window's full label, for assistive technology. */
  readonly label: string;
  readonly name: string;
  readonly color: string;
  readonly now: number;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly style: UsageLimitsDisplayStyle;
  readonly alignResetColumn?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const popover = use(SegmentPopoverContext) ?? undefined;
  const { account } = row;
  const { window } = member;
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = row.paceMeaningful ? paceRemainingPercent(window, now) : null;
  const pacePercent = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed);
  const pace = row.paceMeaningful ? paceOf(window, now) : null;
  const forecast = forecastWindowUsage(window, now, account.limits.checkedAt);
  const forecastText = useUsageForecastText(forecast, now);
  const resetsIn = formatResetsIn(window, now, m);
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const payload: SegmentPayload = {
    account,
    window,
    reset,
    redeem,
    readAgoMs: row.readAgoMs,
    paceMeaningful: row.paceMeaningful,
  };
  const ariaLabel = [
    showUsed
      ? gt`${{ name: `${account.email ?? account.driver} ${label}` }}: ${{ used: displayed }}% used`
      : gt`${{ name: `${account.email ?? account.driver} ${label}` }}: ${{ remaining }}% left`,
    resetsIn,
    timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
    credits
      ? gt`${plural({ count: credits }, { one: part`${{ count: credits }} reset credit banked`, other: part`${{ count: credits }} reset credits banked` })}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  const tone = cellTone(remaining);
  const valueTone =
    tone === "danger"
      ? "text-destructive-foreground"
      : tone === "warning"
        ? "text-warning-foreground"
        : "text-foreground";

  if (style === "ring") {
    return (
      <PopoverTrigger
        handle={popover}
        payload={payload}
        openOnHover
        render={
          <button
            type="button"
            aria-label={ariaLabel}
            className="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border/45 bg-muted/20 px-2 py-1.5 text-start transition-colors outline-none hover:border-border hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[popup-open]:bg-muted/50"
          />
        }
      >
        <QuotaRing
          percent={displayed}
          color={color}
          tone={tone}
          size="sm"
          pacePercent={pacePercent}
          innerSurfaceClassName="bg-card"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-1">
            <span className="truncate text-2xs font-medium text-foreground">{name}</span>
            {pace ? <PaceIcon pace={pace} /> : null}
            {credits ? (
              <span
                aria-hidden
                className="ms-auto inline-flex shrink-0 items-center gap-0.5 text-3xs font-semibold text-foreground"
              >
                <TicketIcon className="size-2.5" aria-hidden />
                {credits}
              </span>
            ) : null}
          </div>
          {resetsIn ? (
            <span className="truncate text-3xs text-muted-foreground tabular-nums">{resetsIn}</span>
          ) : null}
          {forecastText.dailyBudget ? (
            <span
              className={cn(
                "truncate text-3xs tabular-nums",
                forecast?.willRunOutEarly
                  ? cn(
                      "font-medium",
                      forecast.severity === "danger"
                        ? "text-destructive-foreground"
                        : "text-warning-foreground",
                    )
                  : "text-muted-foreground",
              )}
            >
              {forecastText.dailyBudget}
            </span>
          ) : null}
        </div>
      </PopoverTrigger>
    );
  }

  const resetOrIdle = resetsIn ?? (window.usedPercent === 0 ? gt`Not used yet` : null);
  const metaText =
    resetOrIdle && forecastText.dailyBudget && !forecast?.willRunOutEarly
      ? `${resetOrIdle} · ${forecastText.dailyBudget}`
      : (resetOrIdle ?? forecastText.dailyBudget);
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="w-12 shrink-0 truncate text-2xs text-muted-foreground">{name}</span>
        <PopoverTrigger
          handle={popover}
          payload={payload}
          openOnHover
          render={
            <button
              type="button"
              aria-label={ariaLabel}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm py-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[popup-open]:bg-muted/60"
            />
          }
        >
          <CellBar
            remaining={remaining}
            showUsed={showUsed}
            color={color}
            refillPercent={window.resetsAt ? member.refillPercent : 0}
            paceLeft={timeLeft}
          />
          <span
            className={cn("w-8 shrink-0 text-end text-xs font-semibold tabular-nums", valueTone)}
          >
            {displayed}%
          </span>
        </PopoverTrigger>
        {alignResetColumn || metaText || pace ? (
          <span
            className={cn(
              "flex shrink-0 items-center justify-end gap-1.5 text-2xs text-muted-foreground tabular-nums",
              alignResetColumn && "w-44",
            )}
          >
            {metaText ? <span className="truncate">{metaText}</span> : null}
            {pace ? <PaceIcon pace={pace} /> : null}
          </span>
        ) : null}
        {credits ? (
          <span
            aria-hidden
            className="inline-flex shrink-0 items-center gap-0.5 text-2xs font-semibold text-foreground"
          >
            <TicketIcon className="size-3" aria-hidden />
            {credits}
          </span>
        ) : null}
      </div>
      {forecast?.willRunOutEarly ? (
        <EarlyExhaustionCallout
          forecast={forecast}
          now={now}
          compact
          showDailyBudget
          className="ps-14 pb-0.5"
        />
      ) : null}
    </div>
  );
}

/** Owns the confirm dialog and progress line that a redeemable account's cells share. */
function RedeemableCell({
  redeemAt,
  ...props
}: Omit<Parameters<typeof AccountCell>[0], "redeem"> & {
  readonly redeemAt: NonNullable<LimitAccount["redeem"]>;
}) {
  const redeem = useResetCredit(redeemAt.environmentId);
  const gt = useGT();
  return (
    <>
      <AccountCell redeem={redeem} {...props} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {redeem.busy || redeem.status ? (
        <span role="status" className="text-2xs text-muted-foreground">
          {redeem.busy ? gt`Using reset credit…` : redeem.status}
        </span>
      ) : null}
    </>
  );
}

function FamilyGroup({
  family,
  muted,
  children,
}: {
  readonly family: string | null;
  /** This family's quota is spent while the account's other quota is not. */
  readonly muted?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={family ?? undefined}
      className={cn("flex min-w-0 flex-col gap-1.5", muted && "opacity-50")}
    >
      {family ? (
        <span className="truncate text-2xs font-medium text-muted-foreground">{family}</span>
      ) : null}
      {children}
    </div>
  );
}

const GROUPS_GRID = "grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-2";

function PooledRow({
  windows,
  groups,
  accounts,
  color,
  refresh,
  style,
}: {
  readonly windows: ReadonlyArray<LimitPoolWindow>;
  readonly groups: ReadonlyArray<AccountUsageGroup>;
  readonly accounts: ReadonlyArray<LimitAccount>;
  readonly color: string;
  readonly refresh: AccountUsageRefresh;
  readonly style: UsageLimitsDisplayStyle;
}) {
  const gt = useGT();
  const t = useT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const count = accounts.length;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border/50 bg-muted/35 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            {gt({ context: "usage pooled over every saved account" })`All accounts`}
          </span>
          <span className="text-2xs text-muted-foreground tabular-nums">
            {gt`${plural({ count }, { one: part`${{ count }} account`, other: part`${{ count }} accounts` })}`}
          </span>
        </div>
        <span className="shrink-0">
          <RefreshAllAccountsButton accounts={accounts} controller={refresh} />
        </span>
      </div>
      {refresh.failed ? (
        <span role="status" className="text-2xs text-destructive">
          {t("Could not start the refresh. Try again.")}
        </span>
      ) : null}
      <div className={GROUPS_GRID}>
        {groups.map((group) => (
          <FamilyGroup key={group.family ?? ""} family={group.family}>
            <div
              className={
                style === "ring" ? "grid grid-cols-2 gap-1.5" : "flex min-w-0 flex-col gap-1.5"
              }
            >
              {group.windows.map(({ index, name }) => {
                const window = windows[index];
                if (!window) return null;
                const nextRefill = window.resets.find((reset) => reset.restoresPercent > 0);
                const displayed = usageLimitDisplayPercent(window.remainingPercent, showUsed);
                if (style === "ring") {
                  return (
                    <div
                      key={index}
                      className="flex min-w-0 items-center gap-2 rounded-lg border border-border/40 bg-background/55 px-2 py-1.5"
                    >
                      <QuotaRing
                        percent={displayed}
                        color={color}
                        tone={cellTone(window.remainingPercent)}
                        size="sm"
                        innerSurfaceClassName="bg-card"
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex items-center gap-1">
                          <span className="truncate text-2xs font-medium text-foreground">
                            {name}
                          </span>
                          {window.pace ? <PaceIcon pace={window.pace} /> : null}
                        </div>
                        {nextRefill ? (
                          <span className="truncate text-3xs font-medium text-muted-foreground tabular-nums">
                            ↻ +{nextRefill.restoresPercent}%
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={index} className="flex min-w-0 items-center gap-2">
                    <span className="w-11 shrink-0 truncate text-2xs text-muted-foreground">
                      {name}
                    </span>
                    <CellBar
                      remaining={window.remainingPercent}
                      showUsed={showUsed}
                      color={color}
                      refillPercent={0}
                      paceLeft={null}
                    />
                    <span className="w-9 shrink-0 text-end text-xs font-semibold text-foreground tabular-nums">
                      {displayed}%
                    </span>
                    {window.pace ? <PaceIcon pace={window.pace} /> : null}
                    {nextRefill ? (
                      <span className="shrink-0 text-2xs font-medium text-foreground tabular-nums">
                        ↻ +{nextRefill.restoresPercent}%
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </FamilyGroup>
        ))}
      </div>
    </li>
  );
}

function AccountUsageRowItem({
  row,
  groups,
  columns,
  windows,
  color,
  now,
  refresh,
  style,
}: {
  readonly row: AccountUsageRow;
  readonly groups: ReadonlyArray<AccountUsageGroup>;
  readonly columns: ReadonlyArray<AccountUsageColumn>;
  readonly windows: ReadonlyArray<LimitPoolWindow>;
  readonly color: string;
  readonly now: number;
  readonly refresh: AccountUsageRefresh;
  readonly style: UsageLimitsDisplayStyle;
}) {
  const gt = useGT();
  const t = useT();
  const m = useMessages();
  const locale = useUiLocale();
  const { account } = row;
  const name = account.email ?? t("Account {number}", { number: row.position });
  const spent = row.exhaustedUntil !== null;
  const dimmed = spent || row.readAgoMs !== null;
  const note = row.unread
    ? gt`No reading yet`
    : row.readAgoMs === null
      ? null
      : formatReadAgo(row.readAgoMs, m);
  const accent = normalizeProviderAccentColor(account.accentColor) ?? color;
  const refreshTarget = accountRefreshTarget(account);
  const hasAnyResetMeta = row.cells.some(
    (cell) => cell !== null && (Boolean(cell.window.resetsAt) || cell.window.usedPercent === 0),
  );
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col gap-2.5 rounded-lg border border-border/50 bg-background/65 p-3",
        spent && "bg-muted/25",
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-1.5">
          {account.email ? <AccountChip email={account.email} /> : null}
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-xs font-medium",
              spent ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {name}
          </span>
          {refreshTarget === null ? null : (
            <span className="shrink-0">
              <RefreshAccountButton
                target={refreshTarget}
                controller={refresh}
                label={t("Refresh this account")}
              />
            </span>
          )}
        </div>
        {row.current || account.tier || note ? (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {row.current ? (
              <Badge size="sm" variant="secondary">
                {gt({ context: "the account in use" })`Current`}
              </Badge>
            ) : null}
            <PlanBadge plan={account.tier} />
            {note ? (
              <span className="text-2xs text-muted-foreground tabular-nums">{note}</span>
            ) : null}
          </div>
        ) : null}
        {row.exhausted.map(({ group, until }) => {
          const time = formatAntigravityReset(until, locale);
          return (
            <span key={group ?? ""} className="text-2xs text-muted-foreground tabular-nums">
              {group === null
                ? t("Out of quota until {time}", { time })
                : t("{group} out of quota until {time}", {
                    group: antigravityQuotaGroupLabel(group, m),
                    time,
                  })}
            </span>
          );
        })}
        <ProbeFailureNote account={account} />
      </div>
      <div className={cn("flex flex-col gap-2", dimmed && "opacity-75", row.unread && "hidden")}>
        {groups.map((group) => {
          const ringWarnings =
            style === "ring"
              ? group.windows
                  .map(({ index, name: windowName }) => {
                    const member = row.cells[index];
                    if (!member) return null;
                    const forecast = forecastWindowUsage(
                      member.window,
                      now,
                      account.limits.checkedAt,
                    );
                    if (!forecast?.willRunOutEarly) return null;
                    return {
                      key: index,
                      forecast,
                      prefix: group.windows.length > 1 ? windowName : null,
                    };
                  })
                  .filter((item): item is NonNullable<typeof item> => item !== null)
              : [];
          return (
            <FamilyGroup
              key={group.family ?? ""}
              family={group.family}
              muted={accountUsageFamilySpent(row, columns, group)}
            >
              <div
                className={
                  style === "ring" ? "grid grid-cols-2 gap-1.5" : "flex min-w-0 flex-col gap-1"
                }
              >
                {group.windows.map(({ index, name: windowName }) => {
                  const member = row.cells[index];
                  if (!member) return null;
                  const props = {
                    row,
                    member,
                    reset: windows[index]?.resets.find(
                      (entry) => entry.member.account.key === account.key,
                    ),
                    label: columns[index]?.label ?? windowName,
                    name: windowName,
                    color: accent,
                    now,
                    style,
                    alignResetColumn: hasAnyResetMeta,
                  };
                  return account.redeem ? (
                    <RedeemableCell key={index} redeemAt={account.redeem} {...props} />
                  ) : (
                    <AccountCell key={index} redeem={null} {...props} />
                  );
                })}
              </div>
              {ringWarnings.length > 0 ? (
                <div className="flex flex-col gap-1 pt-0.5">
                  {ringWarnings.map((item) => (
                    <EarlyExhaustionCallout
                      key={item.key}
                      forecast={item.forecast}
                      now={now}
                      compact
                      prefix={item.prefix}
                    />
                  ))}
                </div>
              ) : null}
            </FamilyGroup>
          );
        })}
      </div>
    </li>
  );
}

/** Names the machine, or machines, whose accounts follow; the same accounts as one flat grid otherwise. */
function MachineSection({
  section,
  driver,
  children,
}: {
  readonly section: AccountUsageSection;
  readonly driver: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const t = useT();
  const headingId = useId();
  const listId = useId();
  const collapseKey = usageSectionCollapseKey(driver, section.key);
  const collapsed = useUsageCollapsed(collapseKey);
  const count = section.rows.length;
  return (
    <li className="flex flex-col gap-2">
      <section aria-labelledby={headingId} className="flex flex-col gap-2">
        <h4 id={headingId} className="text-xs font-medium text-foreground">
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls={listId}
            onClick={() => toggleUsageCollapsed(collapseKey)}
            className="flex w-full min-w-0 cursor-pointer items-baseline gap-2 rounded-lg bg-muted/50 px-3 py-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span className="self-center">
              <FoldChevron open={!collapsed} />
            </span>
            <span className="min-w-0 truncate">{section.label}</span>
            <span className="shrink-0 text-2xs font-normal text-muted-foreground tabular-nums">
              {section.shared
                ? t("On {count} machines", { count: section.machineCount })
                : gt`${plural({ count }, { one: part`${{ count }} account`, other: part`${{ count }} accounts` })}`}
            </span>
            {collapsed ? <FoldSummary summary={accountRowsUsageSummary(section.rows)} /> : null}
          </button>
        </h4>
        <ul
          id={listId}
          className={cn("grid grid-cols-1 gap-2.5 md:grid-cols-2", collapsed && "hidden")}
        >
          {collapsed ? null : children}
        </ul>
      </section>
    </li>
  );
}

export function AccountUsageList({
  pool,
  color,
  now,
}: {
  readonly pool: LimitPool;
  readonly color: string;
  readonly now: number;
}) {
  const { columns: sent, windows, sections } = accountUsageRows(pool, now);
  const m = useMessages();
  const style = useUsageLimitsDisplayStyle();
  // The family headings, window names and screen reader labels all come from these.
  const columns = sent.map((column) => ({ ...column, label: usageWindowLabel(column.label, m) }));
  const groups = accountUsageGroups(columns);
  const refresh = useAccountUsageRefresh();
  const hasMachineSections = sections.some((section) => section.label !== null);
  return (
    <ul className="@container/accounts flex flex-col gap-2.5">
      <PooledRow
        windows={windows}
        groups={groups}
        accounts={pool.accounts}
        color={color}
        refresh={refresh}
        style={style}
      />
      {hasMachineSections ? (
        sections.map((section) => {
          const items = section.rows.map((row) => (
            <AccountUsageRowItem
              key={row.account.key}
              row={row}
              groups={groups}
              columns={columns}
              windows={windows}
              color={color}
              now={now}
              refresh={refresh}
              style={style}
            />
          ));
          return section.label === null ? (
            <li key={section.key}>
              <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2">{items}</ul>
            </li>
          ) : (
            <MachineSection key={section.key} section={section} driver={pool.driver}>
              {items}
            </MachineSection>
          );
        })
      ) : (
        <li>
          <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {sections.flatMap((section) =>
              section.rows.map((row) => (
                <AccountUsageRowItem
                  key={row.account.key}
                  row={row}
                  groups={groups}
                  columns={columns}
                  windows={windows}
                  color={color}
                  now={now}
                  refresh={refresh}
                  style={style}
                />
              )),
            )}
          </ul>
        </li>
      )}
    </ul>
  );
}
