import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { restrictToHorizontalAxis, restrictToParentElement } from "@dnd-kit/modifiers";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { LayoutGridIcon, PlusIcon, XIcon } from "lucide-react";
import { use, useEffect, useRef, type CSSProperties, type MouseEvent } from "react";

import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { composerDraftHasUserContent, useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { isElectron } from "../env";
import { useOwnerWindow } from "../lib/ownerWindow";
import { cn } from "../lib/utils";
import { useQuietThreadShell } from "../state/entities";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { navigateToTabTarget } from "./chatTabsNavigation";
import { openInNewChatTab } from "./chatTabsNewThread";
import { ChatTabsPaneContext } from "./chatTabsPane";
import { useChatTabDrag } from "./chatTabsDrag";
import { TranslatedDndContext } from "./TranslatedDndContext";
import { ChatTabStatus } from "./ChatTileStatus";
import { useChatTabsStore } from "./chatTabsStore";
import type { ChatTab } from "./chatTabs.logic";

export function useTabTitle(tab: ChatTab, threadRef: ScopedThreadRef | null): string {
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
  // Only the pointer starts a drag: Space and Enter already click the tab's own button.
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({ id: tab.id });
  const setRefs = (node: HTMLDivElement | null) => {
    element.current = node;
    setNodeRef(node);
  };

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
      ref={setRefs}
      role="tab"
      aria-selected={active}
      data-chat-tab={tab.id}
      data-chat-tab-dragging={isDragging ? "" : undefined}
      onClick={open}
      onAuxClick={onAuxClick}
      {...listeners}
      style={tabDragStyle(transform, transition)}
      className={cn(
        "group/tab relative flex h-7 min-w-0 max-w-48 shrink-0 items-center rounded-md border border-transparent text-xs",
        isDragging && "z-10 cursor-grabbing opacity-80 shadow-md",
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

/** The sorting transform, as a plain translate: tabs never scale or tilt while they move aside. */
function tabDragStyle(
  transform: { readonly x: number; readonly y: number } | null,
  transition: string | undefined,
): CSSProperties | undefined {
  if (transform === null) return undefined;
  return { transform: `translate3d(${Math.round(transform.x)}px, 0, 0)`, transition };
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

/**
 * The 6rem the floating panel toggles take at the window's top-right. Whatever shares their row
 * keeps clear of it: the strip's last button as a margin, the chat header as padding. Written out
 * in full so Tailwind finds the classes; change both together.
 */
export const PANEL_TOGGLES_CLEARANCE = { margin: "mr-24", padding: "pr-24" } as const;

/** What the strip leaves clear at the window's top-right, which the chat header used to. */
export interface ChatTabStripProps {
  /**
   * The panel toggles float at the window's top-right and used to sit in the header's row; the
   * header kept clear of them with right padding, and the strip does now. False while the right
   * panel is open inline, which is where they sit then.
   */
  readonly clearPanelControls: boolean;
  /** Windows draws its window controls over the top-right of the content; the strip keeps clear of them. */
  readonly reserveControlInset: boolean;
}

function ChatTabStripBar(props: ChatTabStripProps) {
  const gt = useGT();
  const tabs = useChatTabsStore((state) => state.tabs);
  const activeId = useChatTabsStore((state) => state.activeId);
  const ids = tabs.map((tab) => tab.id);
  const { sensors, accessibility } = useChatTabDrag(
    (id) =>
      document.querySelector(`[data-chat-tab="${CSS.escape(String(id))}"] [data-chat-tab-title]`)
        ?.textContent ?? "",
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || over.id === active.id) return;
    const to = ids.indexOf(String(over.id));
    if (to !== -1) useChatTabsStore.getState().moveTab(String(active.id), to);
  };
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
    void openInNewChatTab(() => handleNewThread(projectRef));
  };
  const toggleTiled = () => useChatTabsStore.getState().setTiled(true);

  return (
    <div
      role="tablist"
      data-chat-tab-strip
      className={cn(
        "flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 border-b border-border/60 pl-(--workspace-gutter-start) pr-(--workspace-gutter-end)",
        // The same padding animation as the header below, so both follow the sidebar together.
        "[[data-panel-animations=true]_&]:motion-safe:transition-[padding-left] [[data-panel-animations=true]_&]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:motion-safe:ease-out",
        // The strip is the top row, so it clears the sidebar trigger and the macOS traffic lights.
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        // fork: it is also the window's title bar: its empty space drags the window.
        isElectron && "drag-region",
        props.reserveControlInset && "wco:pr-(--workspace-native-controls-inset)",
      )}
    >
      <div
        // The strip drags the window by its empty space; the tabs themselves do not.
        data-chat-tab-list=""
        data-drag-region-clipped-no-drag=""
        className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
      >
        <TranslatedDndContext
          accessibility={accessibility}
          sensors={sensors}
          collisionDetection={closestCenter}
          // Off: the tab being dragged is held inside the list, so at an edge the list would scroll
          // by itself and the drop would land on a tab the pointer never passed. Scroll first, then drag.
          autoScroll={false}
          modifiers={[restrictToHorizontalAxis, restrictToParentElement]}
          onDragEnd={onDragEnd}
        >
          <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
            {tabs.map((tab) => (
              <ChatTabItem key={tab.id} tab={tab} active={tab.id === activeId} />
            ))}
          </SortableContext>
        </TranslatedDndContext>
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
        className={cn(
          "ml-auto [-webkit-app-region:no-drag]",
          props.clearPanelControls && PANEL_TOGGLES_CLEARANCE.margin,
        )}
        onClick={toggleTiled}
      >
        <LayoutGridIcon />
        {gt`Tile`}
      </Button>
    </div>
  );
}

/** A pop-out stays pinned to one thread, and each tiled pane has its own header. */
export function useChatTabStripShown(): boolean {
  const inPane = use(ChatTabsPaneContext);
  const tabCount = useChatTabsStore((state) => state.tabs.length);
  return useOwnerWindow() === window && inPane === null && tabCount >= 2;
}

/**
 * The open conversations as tabs, above the chat header like a browser's tab strip, so the header
 * below it shows the details of the current tab. A lone conversation shows no strip, so the chat
 * looks as it always did, and a tiled view has none: each pane has its own header.
 */
export function ChatTabStrip(props: ChatTabStripProps) {
  const shown = useChatTabStripShown();
  if (!shown) return null;
  return <ChatTabStripBar {...props} />;
}
