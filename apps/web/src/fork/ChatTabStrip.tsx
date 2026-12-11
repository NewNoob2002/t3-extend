import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { use, type MouseEvent } from "react";

import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { cn } from "../lib/utils";
import { useQuietThreadShell } from "../state/entities";
import { navigateToTabTarget } from "./chatTabsNavigation";
import { ChatTabsPaneContext } from "./chatTabsPane";
import { useChatTabsStore } from "./chatTabsStore";
import type { ChatTab } from "./chatTabs.logic";

function useTabTitle(tab: ChatTab): string {
  const gt = useGT();
  const threadRef = tab.target.kind === "server" ? tab.target.threadRef : null;
  const shell = useQuietThreadShell(threadRef);
  if (shell !== null) return shell.title;
  return threadRef === null ? gt`New thread` : gt`Thread`;
}

function ChatTabItem(props: { readonly tab: ChatTab; readonly active: boolean }) {
  const { tab, active } = props;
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

/**
 * The open conversations as tabs, drawn under the chat header. A single conversation shows no
 * strip, so the chat looks as it always did.
 */
export function ChatTabStrip() {
  const gt = useGT();
  const inPane = use(ChatTabsPaneContext);
  const tabs = useChatTabsStore((state) => state.tabs);
  const activeId = useChatTabsStore((state) => state.activeId);
  const { activeThread, activeDraftThread, defaultProjectRef, handleNewThread } =
    useHandleNewThread();
  if (inPane || tabs.length < 2) return null;

  const projectRef = activeThread
    ? scopeProjectRef(activeThread.environmentId, activeThread.projectId)
    : activeDraftThread
      ? scopeProjectRef(activeDraftThread.environmentId, activeDraftThread.projectId)
      : defaultProjectRef;
  const newTab = () => {
    if (projectRef === null) return;
    useChatTabsStore.getState().requestNewTab();
    void handleNewThread(projectRef);
  };

  return (
    <div
      role="tablist"
      data-chat-tab-strip
      className="flex h-9 shrink-0 items-center gap-1 border-b border-border/60 pl-(--workspace-gutter-start) pr-(--workspace-gutter-end)"
    >
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((tab) => (
          <ChatTabItem key={tab.id} tab={tab} active={tab.id === activeId} />
        ))}
      </div>
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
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
    </div>
  );
}
