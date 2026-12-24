import { useAtomValue } from "@effect/atom-react";
import { HEADLESS_ENGINE_BRANDS } from "@t3tools/client-runtime/fork/runtime/summary";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  type EnvironmentId,
  type ForkRuntimeHeadlessBrowserEntry,
  type ForkRuntimeHeadlessEngine,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  AppWindowIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  LockIcon,
  PlugIcon,
  SquareIcon,
} from "lucide-react";
import { type MouseEvent, useState } from "react";

import { resolveExternalServerUrl } from "../browser/browserTargetResolver";
import { openDiscoveredPort } from "../components/preview/openDiscoveredPort";
import { Button } from "../components/ui/button";
import { PopoverClose } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Spinner } from "../components/ui/spinner";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useT } from "../hooks/useT";
import { formatBytes } from "../lib/formatBytes";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { useAllQuietThreadShells } from "../state/entities";
import { previewEnvironment } from "../state/preview";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { FooterChip, FooterPanelHeader } from "./FooterChip";
import { type FooterChipSize, type FooterDensity, footerChipSize } from "./footerDensity.logic";
import { type FooterPortRow, footerPortsLabels, selectProjectServers } from "./footerPorts.logic";
import {
  forkRuntimeCommands,
  refreshForkRuntimeEnvironment,
  useEnvironmentRuntimeSnapshot,
} from "./runtime/runtimeStore";
import { useHeldValue } from "./useHeldValue";
import { useWindowVisible } from "./useWindowVisible";

const NO_ROWS: readonly FooterPortRow[] = [];

function browserEngineLabel(engine: ForkRuntimeHeadlessEngine, t: ReturnType<typeof useT>): string {
  return engine === "t3-preview" ? t("T3 Preview") : HEADLESS_ENGINE_BRANDS[engine];
}

/**
 * Servers that threads of the shown projects started. Like the resource chip it rides the slow
 * background rate, drops the subscription while the window is hidden, and asks for the live rate
 * only while its panel is open.
 */
export function useFooterPorts(input: {
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: readonly ScopedProjectRef[];
  readonly panelOpen: boolean;
}): readonly FooterPortRow[] {
  const visible = useWindowVisible();
  const canRead = useEnvironmentScope(input.environmentId, AuthOrchestrationReadScope);
  const environmentId = input.environmentId !== null && canRead ? input.environmentId : null;
  const subscribed = environmentId !== null && visible;
  const background = useEnvironmentQuery(
    subscribed && !input.panelOpen
      ? previewEnvironment.discoveredServers({ environmentId, input: { cadence: "background" } })
      : null,
  );
  const live = useEnvironmentQuery(
    subscribed && input.panelOpen
      ? previewEnvironment.discoveredServers({ environmentId, input: {} })
      : null,
  );
  const servers = (live.data ?? background.data)?.servers ?? null;
  const threads = useAllQuietThreadShells();
  const rows = useHeldValue(
    environmentId,
    environmentId === null || servers === null
      ? null
      : selectProjectServers({ servers, threads, environmentId, projectRefs: input.projectRefs }),
  );
  return environmentId === null ? NO_ROWS : (rows ?? NO_ROWS);
}

export function footerPortsSize(
  rows: readonly FooterPortRow[],
  orphanBrowserCount = 0,
): FooterChipSize {
  if (rows.length === 0 && orphanBrowserCount > 0) {
    return footerChipSize({
      full: String(orphanBrowserCount),
      compact: String(orphanBrowserCount),
    });
  }
  return footerChipSize(footerPortsLabels(rows));
}

function PortsPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly rows: readonly FooterPortRow[];
  readonly headlessBrowsers: readonly ForkRuntimeHeadlessBrowserEntry[];
  readonly machineLabel: string | null;
}) {
  const t = useT();
  const navigate = useNavigate();
  const canOpen = useEnvironmentScope(props.environmentId, AuthPreviewOperateScope);
  const canStopServer = useAtomValue(
    previewEnvironment.stopLocalServer.permissionAtom(props.environmentId),
  );
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const stopServer = useAtomCommand(previewEnvironment.stopLocalServer, { reportFailure: false });
  const killBrowser = useAtomCommand(forkRuntimeCommands.killHeadlessBrowser, {
    reportFailure: false,
  });
  const cleanOrphans = useAtomCommand(forkRuntimeCommands.cleanOrphanBrowsers, {
    reportFailure: false,
  });
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const orphanBrowsers = props.headlessBrowsers.filter((browser) => browser.status === "orphan");
  const orphanRamBytes = orphanBrowsers.reduce((sum, browser) => sum + browser.rssBytes, 0);

  const reportFailure = (title: string, error: unknown) =>
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: error instanceof Error ? error.message : String(error),
      }),
    );

  const open = async (row: FooterPortRow, event: MouseEvent<HTMLElement>) => {
    // Like links: a modified click goes to the system browser.
    if (event.metaKey || event.ctrlKey) {
      await readLocalApi()
        ?.shell.openExternal(resolveExternalServerUrl(props.environmentId, row.server.url))
        .catch((error: unknown) => reportFailure(t("Unable to open in browser"), error));
      return;
    }
    const result = await openDiscoveredPort({
      threadRef: scopeThreadRef(row.threadRef.environmentId, row.threadRef.threadId),
      port: row.server,
      openPreview,
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(t("Unable to open preview"), squashAtomCommandFailure(result));
    }
  };

  const stop = async (row: FooterPortRow) => {
    if (row.server.pid === null || busyKey !== null) return;
    setBusyKey(`port:${row.port}`);
    const result = await stopServer({
      environmentId: props.environmentId,
      input: { pid: row.server.pid, port: row.port },
    });
    setBusyKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(t("Could not stop server"), squashAtomCommandFailure(result));
    }
  };

  const stopBrowser = async (browser: ForkRuntimeHeadlessBrowserEntry) => {
    if (busyKey !== null) return;
    setBusyKey(`browser:${browser.pid}`);
    const result = await killBrowser({
      environmentId: props.environmentId,
      input: { pid: browser.pid, force: false },
    });
    setBusyKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(t("Could not stop headless browser"), squashAtomCommandFailure(result));
      return;
    }
    refreshForkRuntimeEnvironment(props.environmentId);
  };

  const handleCleanOrphans = async () => {
    if (busyKey !== null || orphanBrowsers.length === 0) return;
    setBusyKey("clean-orphans");
    const result = await cleanOrphans({ environmentId: props.environmentId, input: {} });
    setBusyKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(t("Could not stop headless browser"), squashAtomCommandFailure(result));
      return;
    }
    refreshForkRuntimeEnvironment(props.environmentId);
  };

  return (
    <div className="flex flex-col">
      <FooterPanelHeader title={t("Servers")} machineLabel={props.machineLabel} />

      {props.rows.length > 0 ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {props.rows.map((row) => {
            const stoppable = canStopServer && row.server.pid !== null;
            const stopping = busyKey === `port:${row.port}`;
            return (
              <li key={row.port} className="group flex items-center gap-0.5">
                <PopoverClose
                  render={
                    <Button
                      size="sm-multiline"
                      variant="ghost"
                      className="min-w-0 flex-1 justify-start"
                      disabled={!canOpen}
                      aria-label={t("Open in preview")}
                      onClick={(event) => void open(row, event)}
                    />
                  }
                >
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left">
                    <span className="max-w-full truncate text-xs font-medium">
                      localhost:{row.port}
                      {row.processName ? (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          · {row.processName}
                        </span>
                      ) : null}
                    </span>
                    <span className="max-w-full truncate text-2xs font-normal text-muted-foreground">
                      {row.threadTitle}
                      {" · "}
                      {row.worktree ?? t("Main checkout")}
                    </span>
                  </span>
                  <AppWindowIcon aria-hidden className="shrink-0 text-muted-foreground" />
                </PopoverClose>
                <div className="flex shrink-0 items-center">
                  <PopoverClose
                    onClick={() =>
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(row.threadRef),
                      })
                    }
                    render={
                      <Button size="icon-xs" variant="ghost-muted" aria-label={t("Open thread")} />
                    }
                  >
                    <ArrowUpRightIcon className="size-3.5" />
                  </PopoverClose>
                  {stoppable ? (
                    <SharedTooltipTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-destructive"
                          aria-label={t("Stop server")}
                          disabled={busyKey !== null}
                          onClick={() => void stop(row)}
                        >
                          {stopping ? (
                            <Spinner size="xs" />
                          ) : (
                            <SquareIcon className="size-3 fill-current" />
                          )}
                        </Button>
                      }
                      label={t("Stop server")}
                    />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {props.headlessBrowsers.length > 0 ? (
        <div className="mt-1 border-t border-border/50 pt-1">
          <div className="flex items-center justify-between gap-2 px-2 py-1 text-3xs text-muted-foreground">
            <span className="font-medium">
              {t("Headless browsers")} · {props.headlessBrowsers.length}
            </span>
            {orphanBrowsers.length > 0 ? (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleCleanOrphans()}
                className="cursor-pointer font-medium text-destructive transition-opacity hover:opacity-80 disabled:opacity-50"
              >
                {busyKey === "clean-orphans"
                  ? t("Cleaning…")
                  : t("Clean orphans {size}", { size: formatBytes(orphanRamBytes) })}
              </button>
            ) : null}
          </div>
          <ul className="m-0 flex list-none flex-col p-0">
            {props.headlessBrowsers.slice(0, 3).map((browser) => {
              const isTest = browser.status === "active-test";
              const isOrphan = browser.status === "orphan";
              const stopping = busyKey === `browser:${browser.pid}`;
              return (
                <li
                  key={browser.pid}
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1 hover:bg-muted/35"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-2xs">
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        isOrphan ? "bg-warning" : isTest ? "bg-info" : "bg-muted-foreground/55",
                      )}
                      aria-hidden
                    />
                    <span className="truncate font-medium text-foreground">
                      {browserEngineLabel(browser.engine, t)}
                    </span>
                    <span className="text-muted-foreground/45" aria-hidden>
                      ·
                    </span>
                    <span
                      className={cn(
                        "shrink-0",
                        isOrphan
                          ? "text-warning-foreground"
                          : isTest
                            ? "text-info-foreground"
                            : "text-muted-foreground",
                      )}
                    >
                      {isOrphan ? t("Orphan") : isTest ? t("Testing") : t("Idle")}
                    </span>
                    <span className="text-muted-foreground/45" aria-hidden>
                      ·
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                      {formatBytes(browser.rssBytes)}
                    </span>
                  </span>
                  {isTest ? (
                    <LockIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  ) : (
                    <Button
                      size="icon-micro"
                      variant="ghost-destructive"
                      aria-label={t("Stop headless browser")}
                      disabled={busyKey !== null}
                      onClick={() => void stopBrowser(browser)}
                    >
                      {stopping ? (
                        <Spinner size="xs" />
                      ) : (
                        <SquareIcon className="size-2.5 fill-current" />
                      )}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="mt-1 border-t border-border/50 pt-1">
        <PopoverClose
          onClick={() =>
            void navigate({
              to: "/runtime",
              search: {
                tab: props.rows.length > 0 ? "ports" : "browsers",
                env: props.environmentId,
              },
            })
          }
          render={
            <button
              type="button"
              className="flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1 text-3xs text-muted-foreground transition-colors outline-none hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          <span>{t("Manage worktrees, branches & processes")}</span>
          <ChevronRightIcon className="size-3 shrink-0" aria-hidden />
        </PopoverClose>
      </div>
    </div>
  );
}

export function FooterPorts(props: {
  readonly environmentId: EnvironmentId;
  readonly rows: readonly FooterPortRow[];
  readonly density: FooterDensity;
  readonly machineLabel: string | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const runtimeSnapshot = useEnvironmentRuntimeSnapshot(props.environmentId, true);
  const headlessBrowsers = runtimeSnapshot?.headlessBrowsers ?? [];
  const orphanCount = headlessBrowsers.filter((b) => b.status === "orphan").length;
  const labels =
    props.rows.length > 0
      ? footerPortsLabels(props.rows)
      : { full: String(orphanCount), compact: String(orphanCount) };

  return (
    <FooterChip
      icon={<PlugIcon />}
      density={props.density}
      tone={orphanCount > 0 ? "warning" : "ok"}
      ariaLabel={t("Servers")}
      fullLabel={labels.full}
      compactLabel={labels.compact}
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <PortsPanel
        environmentId={props.environmentId}
        rows={props.rows}
        headlessBrowsers={headlessBrowsers}
        machineLabel={props.machineLabel}
      />
    </FooterChip>
  );
}
