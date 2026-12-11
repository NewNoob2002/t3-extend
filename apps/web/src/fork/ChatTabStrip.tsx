import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LayoutGridIcon, Minimize2Icon, PlusIcon, XIcon } from "lucide-react";
import { use, type MouseEvent } from "react";

import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { composerDraftHasUserContent, useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { isElectron } from "../env";
import { cn } from "../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { useQuietThreadShell } from "../state/entities";
import { navigateToTabTarget } from "./chatTabsNavigation";
import { ChatTabsPaneContext } from "./chatTabsPane";
import { useChatTabsStore } from "./chatTabsStore";
import { targetKey, type ChatTab } from "./chatTabs.logic";

function useTabTitle(tab: ChatTab): string {
  const gt = useGT();
  const threadRef = tab.target.kind === "server" ? tab.target.threadRef : null;
  const shell = useQuietThreadShell(threadRef);
  if (shell !== null) return shell.title;
  return threadRef === null ? gt`New thread` : gt`Thread`;
}

function ChatTabItem(props: {
  readonly tab: ChatTab;
  readonly active: boolean;
  /** The tab is drawn as a pane, so it reads brighter than one folded away. */
  readonly shown: boolean;
}) {
  const { tab, active, shown } = props;
  const gt = useGT();
  const router = useRouter();
  const title = useTabTitle(tab);

  const open = () => {
    const target = useChatTabsStore.getState().select(tab.id);
    if (target !== null) void navigateToTabTarget(router, target);
  };
  const close = () => {
    const next = useChatTabsStore.getState().close([tab.id]);
    if (next !== null) void navigateToTabTarget(router, next);
  };
  const onAuxClick = (event: MouseEvent) => {
    if (event.button !== 1) return;
    event.preventDefault();
    close();
  };

  return (
    <div
      role="tab"
      aria-selected={active}
      data-chat-tab={tab.id}
      className={cn(
        "group/tab relative flex h-7 min-w-0 max-w-48 shrink-0 items-center rounded-md border border-transparent text-xs",
        active
          ? "bg-accent text-foreground"
          : shown
            ? "text-foreground/80 hover:bg-accent/50 hover:text-foreground"
            : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
    >
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            className="min-w-0 flex-1 cursor-pointer truncate rounded-md py-0 pl-2.5 pr-6 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={open}
            onAuxClick={onAuxClick}
          />
        }
        label={title}
        side="bottom"
      >
        {title}
      </SharedTooltipTrigger>
      <span
        className={cn(
          "absolute right-1 flex group-focus-within/tab:opacity-100 group-hover/tab:opacity-100",
          active ? "opacity-100" : "opacity-0",
        )}
      >
        <Button variant="ghost-muted" size="icon-tiny" aria-label={gt`Close tab`} onClick={close}>
          <XIcon />
        </Button>
      </span>
    </div>
  );
}

const COMPOSER_INPUT = '[data-workspace-area="composer"] [contenteditable="true"]';

/** Puts the cursor in the current conversation's message box, in its pane when tiled. */
function focusCurrentComposer() {
  const input =
    document.querySelector<HTMLElement>(`[data-chat-tile][data-active="true"] ${COMPOSER_INPUT}`) ??
    document.querySelector<HTMLElement>(COMPOSER_INPUT);
  input?.focus();
}

function ChatTabStripBar(props: {
  readonly tiled: boolean;
  readonly shownIds: ReadonlySet<string> | undefined;
}) {
  const gt = useGT();
  const tabs = useChatTabsStore((state) => state.tabs);
  const activeId = useChatTabsStore((state) => state.activeId);
  const tiled = useChatTabsStore((state) => state.tiled);
  const { activeThread, activeDraftThread, defaultProjectRef, handleNewThread, routeDraftId } =
    useHandleNewThread();

  const projectRef = activeThread
    ? scopeProjectRef(activeThread.environmentId, activeThread.projectId)
    : activeDraftThread
      ? scopeProjectRef(activeDraftThread.environmentId, activeDraftThread.projectId)
      : defaultProjectRef;
  const newTab = () => {
    if (projectRef === null) return;
    // An empty draft is already the current tab, so there is nothing new to open: show where it is.
    if (
      routeDraftId !== null &&
      !composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(routeDraftId))
    ) {
      focusCurrentComposer();
      return;
    }
    const store = useChatTabsStore.getState();
    const current = store.tabs.find((tab) => tab.id === store.activeId);
    store.requestNewTab(current ? targetKey(current.target) : null);
    // The new conversation can open without the router changing anything for a moment, so the
    // request outlives the call by a couple of frames and is then dropped.
    void handleNewThread(projectRef).finally(() => {
      requestAnimationFrame(() => requestAnimationFrame(store.cancelNewTabRequest));
    });
  };
  const toggleTiled = () => useChatTabsStore.getState().setTiled(!tiled);
  const toggleLabel = tiled ? gt`Restore to tabs` : gt`Tile`;

  return (
    <div
      role="tablist"
      data-chat-tab-strip
      className={cn(
        "flex shrink-0 items-center gap-1 border-b border-border/60",
        props.tiled
          ? cn(
              "h-[var(--workspace-topbar-height)] pr-3 wco:pr-(--workspace-native-controls-inset) pl-3",
              COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
              isElectron && "drag-region",
            )
          : "h-9 pl-(--workspace-gutter-start) pr-(--workspace-gutter-end)",
      )}
    >
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto [-webkit-app-region:no-drag] [scrollbar-width:none]">
        {tabs.map((tab) => (
          <ChatTabItem
            key={tab.id}
            tab={tab}
            active={tab.id === activeId}
            shown={props.shownIds?.has(tab.id) ?? false}
          />
        ))}
      </div>
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
            className="[-webkit-app-region:no-drag]"
            aria-label={gt`New tab`}
            disabled={projectRef === null}
            onClick={newTab}
          />
        }
        label={gt`New thread in a new tab`}
        side="bottom"
      >
        <PlusIcon />
      </SharedTooltipTrigger>
      <Button
        variant="ghost-muted"
        size="xs"
        className="ml-auto [-webkit-app-region:no-drag]"
        aria-pressed={tiled}
        onClick={toggleTiled}
      >
        {tiled ? <Minimize2Icon /> : <LayoutGridIcon />}
        {toggleLabel}
      </Button>
    </div>
  );
}

/**
 * The open conversations as tabs. In the single view it sits under the chat header and a lone
 * conversation shows no strip, so the chat looks as it always did. `tiled` draws it once at the
 * top of the pane grid, where `shownIds` are the tabs that have a pane.
 */
export function ChatTabStrip(props: {
  readonly tiled?: boolean;
  readonly shownIds?: ReadonlySet<string>;
}) {
  const inPane = use(ChatTabsPaneContext);
  const tabCount = useChatTabsStore((state) => state.tabs.length);
  if (inPane !== null || tabCount < 2) return null;
  return <ChatTabStripBar tiled={props.tiled ?? false} shownIds={props.shownIds} />;
}
