import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LayoutGridIcon, PlusIcon, XIcon } from "lucide-react";
import { use, useEffect, useRef, type MouseEvent } from "react";

import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { composerDraftHasUserContent, useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { isElectron } from "../env";
import { cn } from "../lib/utils";
import { useQuietThreadShell } from "../state/entities";
import { navigateToTabTarget } from "./chatTabsNavigation";
import { ChatTabsPaneContext } from "./chatTabsPane";
import { ChatTabStatus } from "./ChatTileStatus";
import { useChatTabsStore } from "./chatTabsStore";
import { targetKey, type ChatTab } from "./chatTabs.logic";

function useTabTitle(tab: ChatTab, threadRef: ScopedThreadRef | null): string {
  const gt = useGT();
  const shell = useQuietThreadShell(threadRef);
  if (shell !== null) return shell.title;
  return threadRef === null ? gt`New thread` : gt`Thread`;
}

function ChatTabItem(props: { readonly tab: ChatTab; readonly active: boolean }) {
  const { tab, active } = props;
  const gt = useGT();
  const router = useRouter();
  const threadRef = tab.target.kind === "server" ? tab.target.threadRef : null;
  const title = useTabTitle(tab, threadRef);
  const element = useRef<HTMLDivElement | null>(null);

  // The tab list scrolls sideways when the tabs do not fit; the open tab must not end up outside it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the tab list, which is outside React
  useEffect(() => {
    if (active) element.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  const open = () => {
    const target = useChatTabsStore.getState().select(tab.id);
    if (target !== null) void navigateToTabTarget(router, target);
  };
  const close = (event?: MouseEvent) => {
    // The tab opens on any click inside it, so a close must not also open it.
    event?.stopPropagation();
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
      ref={element}
      role="tab"
      aria-selected={active}
      data-chat-tab={tab.id}
      onClick={open}
      className={cn(
        "group/tab relative flex h-7 min-w-0 max-w-48 shrink-0 items-center rounded-md border border-transparent text-xs",
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
    >
      {threadRef === null ? null : <ChatTabStatus threadRef={threadRef} />}
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            data-chat-tab-title=""
            className="min-w-0 flex-1 cursor-pointer truncate rounded-md py-0 pl-2.5 pr-6 text-left outline-none group-has-[[data-chat-tab-status]]/tab:pl-1 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
    document.querySelector<HTMLElement>(
      `[data-chat-tile][data-chat-tile-active="true"] ${COMPOSER_INPUT}`,
    ) ?? document.querySelector<HTMLElement>(COMPOSER_INPUT);
  input?.focus();
}

function ChatTabStripBar() {
  const gt = useGT();
  const tabs = useChatTabsStore((state) => state.tabs);
  const activeId = useChatTabsStore((state) => state.activeId);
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
  const toggleTiled = () => useChatTabsStore.getState().setTiled(true);

  return (
    <div
      role="tablist"
      data-chat-tab-strip
      className={cn(
        "flex h-9 shrink-0 items-center gap-1 border-b border-border/60 pl-(--workspace-gutter-start) pr-(--workspace-gutter-end)",
        // The window's title bar is the chat header above; the strip's empty space drags it too.
        isElectron && "drag-region",
      )}
    >
      <div
        // The strip drags the window by its empty space; the tabs themselves do not.
        data-chat-tab-list=""
        data-drag-region-clipped-no-drag=""
        className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
      >
        {tabs.map((tab) => (
          <ChatTabItem key={tab.id} tab={tab} active={tab.id === activeId} />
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
        onClick={toggleTiled}
      >
        <LayoutGridIcon />
        {gt`Tile`}
      </Button>
    </div>
  );
}

/**
 * The open conversations as tabs, under the chat header. A lone conversation shows no strip, so
 * the chat looks as it always did, and a tiled view has none: each pane has its own header.
 */
export function ChatTabStrip() {
  const inPane = use(ChatTabsPaneContext);
  const tabCount = useChatTabsStore((state) => state.tabs.length);
  if (inPane !== null || tabCount < 2) return null;
  return <ChatTabStripBar />;
}
