import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { restrictToHorizontalAxis, restrictToParentElement } from "@dnd-kit/modifiers";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { LayoutGridIcon, MessageSquareIcon, PlusIcon, XIcon } from "lucide-react";
import {
  use,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from "react";
import { useShallow } from "zustand/react/shallow";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { titleRegenerationToast } from "../components/threadTitleRegenerationToast";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { composerDraftHasUserContent, useComposerDraftStore } from "../composerDraftStore";
import { contextMenuSourceOf } from "../contextMenuSource";
import { isElectron } from "../env";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useClientSettings } from "../hooks/useSettings";
import { shortcutLabelForCommand } from "../keybindings";
import { useOwnerWindow } from "../lib/ownerWindow";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  readEnvironmentServerConfigLoaded,
  readThreadShell,
  useProject,
  useProjects,
  useQuietThreadShell,
} from "../state/entities";
import { useProjectIconFallbacks } from "../state/projects";
import { primaryServerKeybindingsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import type { ThreadRouteTarget } from "../threadRoutes";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import {
  buildChatTabContextMenuItems,
  buildChatTabStripContextMenuItems,
} from "./chatTabContextMenu.logic";
import { closeChatTabs, reopenChatTab } from "./chatTabsActions";
import { useChatTabDrag } from "./chatTabsDrag";
import { navigateToTabTarget } from "./chatTabsNavigation";
import { openInNewChatTab } from "./chatTabsNewThread";
import { ChatTabsPaneContext } from "./chatTabsPane";
import { useChatTabsStore } from "./chatTabsStore";
import {
  closableTabIds,
  hasReopenableClosedTab,
  tabStripShouldShow,
  type ChatTab,
} from "./chatTabs.logic";
import { ChatTabStatus, ChatTabStatusDot } from "./ChatTileStatus";
import { TranslatedDndContext } from "./TranslatedDndContext";

export function useTabTitle(tab: ChatTab, threadRef: ScopedThreadRef | null): string {
  const gt = useGT();
  const shell = useQuietThreadShell(threadRef);
  if (shell !== null) return shell.title;
  return threadRef === null ? gt`New thread` : gt`Thread`;
}

/** Shows the project's configured icon/logo for a tab, falling back while still loading. */
function ChatTabProjectLogo(props: {
  readonly target: ThreadRouteTarget;
  readonly className?: string;
  readonly iconClassName?: string;
  readonly showTooltip?: boolean;
}) {
  const { target, className, iconClassName = "size-4", showTooltip = false } = props;
  const gt = useGT();
  const serverRef = target.kind === "server" ? target.threadRef : null;
  const draftId = target.kind === "draft" ? target.draftId : null;
  const shell = useQuietThreadShell(serverRef);
  const draftProject = useComposerDraftStore(
    useShallow((store) => {
      if (draftId === null) return null;
      const draft = store.draftThreadsByThreadKey[draftId];
      return draft ? { environmentId: draft.environmentId, projectId: draft.projectId } : null;
    }),
  );
  const projectRef = shell
    ? scopeProjectRef(shell.environmentId, shell.projectId)
    : draftProject
      ? scopeProjectRef(draftProject.environmentId, draftProject.projectId)
      : null;
  const project = useProject(projectRef);
  const projects = useProjects();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const iconFallbacks = useProjectIconFallbacks(project, projectGroupingSettings);

  if (project === null) {
    return (
      <span
        data-chat-tab-logo=""
        className={cn("inline-flex shrink-0 items-center justify-center", className)}
      >
        <MessageSquareIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </span>
    );
  }

  const projectName = showTooltip
    ? project.isScratch
      ? gt`No project`
      : resolveProjectDisplayTitle(project, projects, projectGroupingSettings)
    : null;
  const icon = (
    <ProjectFavicon project={project} fallbackProjects={iconFallbacks} className={iconClassName} />
  );

  if (projectName !== null) {
    return (
      <span
        data-chat-tab-logo=""
        className={cn("inline-flex shrink-0 cursor-pointer items-center justify-center", className)}
      >
        <SharedTooltipTrigger
          render={<span className="inline-flex shrink-0 items-center justify-center" />}
          label={projectName}
          side="bottom"
        >
          {icon}
        </SharedTooltipTrigger>
      </span>
    );
  }

  return (
    <span
      data-chat-tab-logo=""
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
    >
      {icon}
    </span>
  );
}

/** Inline title input mounted only while a tab is being renamed so each edit starts uncommitted. */
function ChatTabRenameInput(props: {
  readonly initialTitle: string;
  readonly onCommit: (title: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(props.initialTitle);
  const settledRef = useRef(false);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      settledRef.current = true;
      props.onCommit(event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      settledRef.current = true;
      props.onCancel();
    }
  };

  return (
    <input
      autoFocus
      value={draft}
      dir="auto"
      aria-label={gt`Thread title`}
      data-chat-tab-rename-input=""
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        if (settledRef.current) return;
        settledRef.current = true;
        props.onCommit(event.currentTarget.value);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onAuxClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      className="h-5 min-w-0 flex-1 rounded-sm bg-background px-1.5 text-xs text-foreground outline-none ring-1 ring-inset ring-ring"
    />
  );
}

function ChatTabItem(props: {
  readonly tab: ChatTab;
  readonly active: boolean;
  readonly renaming: boolean;
  readonly showProjectIcon: boolean;
  readonly onContextMenu: (event: MouseEvent, tab: ChatTab) => void;
  readonly onCommitRename: (
    threadRef: ScopedThreadRef,
    originalTitle: string,
    title: string,
  ) => void;
  readonly onCancelRename: () => void;
}) {
  const { tab, active, renaming, showProjectIcon } = props;
  const gt = useGT();
  const router = useRouter();
  const threadRef = tab.target.kind === "server" ? tab.target.threadRef : null;
  const title = useTabTitle(tab, threadRef);
  const element = useRef<HTMLDivElement | null>(null);
  // Only the pointer starts a drag: Space and Enter already click the tab's own button.
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id: tab.id,
    disabled: renaming,
  });
  const setRefs = (node: HTMLDivElement | null) => {
    element.current = node;
    setNodeRef(node);
  };

  // The tab list scrolls sideways when the tabs do not fit; the open or renaming tab must stay visible.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the tab list, which is outside React
  useEffect(() => {
    if (active || renaming)
      element.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, renaming]);

  const open = () => {
    if (renaming) return;
    const target = useChatTabsStore.getState().select(tab.id);
    if (target !== null) void navigateToTabTarget(router, target);
  };
  const close = (event?: MouseEvent) => {
    // The tab opens on any click inside it, so a close must not also open it.
    event?.stopPropagation();
    closeChatTabs(router, [tab.id]);
  };
  const onAuxClick = (event: MouseEvent) => {
    if (event.button !== 1) return;
    event.preventDefault();
    if (tab.pinned) return;
    close();
  };
  const onContextMenu = (event: MouseEvent) => {
    if (renaming) return;
    props.onContextMenu(event, tab);
  };

  const compactPinned = tab.pinned && !renaming;

  return (
    <div
      ref={setRefs}
      role="tab"
      aria-selected={active}
      data-chat-tab={tab.id}
      data-chat-tab-pinned={tab.pinned ? "" : undefined}
      data-chat-tab-dragging={isDragging ? "" : undefined}
      onClick={open}
      onAuxClick={onAuxClick}
      onContextMenu={onContextMenu}
      {...(renaming ? {} : listeners)}
      style={tabDragStyle(transform, transition)}
      className={cn(
        "group/tab relative flex h-7 shrink-0 items-center rounded-md border border-transparent text-xs",
        compactPinned
          ? "w-7 justify-center"
          : renaming
            ? "w-44 max-w-48 gap-1.5 px-1.5"
            : "min-w-0 max-w-48",
        isDragging && "z-10 cursor-grabbing opacity-80 shadow-md",
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
    >
      {renaming && threadRef !== null ? (
        <>
          {tab.pinned || showProjectIcon ? (
            <ChatTabProjectLogo
              target={tab.target}
              iconClassName={tab.pinned ? "size-4" : "size-3.5"}
            />
          ) : null}
          <ChatTabRenameInput
            initialTitle={title}
            onCommit={(nextTitle) => props.onCommitRename(threadRef, title, nextTitle)}
            onCancel={props.onCancelRename}
          />
        </>
      ) : compactPinned ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-chat-tab-title=""
              aria-label={title}
              className="relative flex size-full cursor-pointer items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
          label={title}
          side="bottom"
        >
          <ChatTabProjectLogo target={tab.target} />
          {threadRef === null ? null : <ChatTabStatusDot threadRef={threadRef} />}
        </SharedTooltipTrigger>
      ) : (
        <>
          {showProjectIcon ? (
            <ChatTabProjectLogo
              target={tab.target}
              showTooltip
              className="pl-2"
              iconClassName="size-3.5"
            />
          ) : null}
          {threadRef === null ? null : <ChatTabStatus threadRef={threadRef} />}
          <SharedTooltipTrigger
            render={
              <button
                type="button"
                data-chat-tab-title=""
                className={cn(
                  "min-w-0 flex-1 cursor-pointer truncate rounded-md py-0 pr-6 text-left outline-none group-has-[[data-chat-tab-status]]/tab:pl-1 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  showProjectIcon ? "pl-1.5" : "pl-2.5",
                )}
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
            <Button
              variant="ghost-muted"
              size="icon-tiny"
              aria-label={gt`Close tab`}
              onClick={close}
            >
              <XIcon />
            </Button>
          </span>
        </>
      )}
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
  const messages = useMessages();
  const router = useRouter();
  const tabs = useChatTabsStore((state) => state.tabs);
  const activeId = useChatTabsStore((state) => state.activeId);
  const showProjectIcons = useChatTabsStore((state) => state.showProjectIcons);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const regenerateThreadTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const { sensors, accessibility } = useChatTabDrag((id) => {
    const node = document.querySelector(
      `[data-chat-tab="${CSS.escape(String(id))}"] [data-chat-tab-title]`,
    );
    return node?.textContent?.trim() || node?.getAttribute("aria-label") || "";
  });
  const { activeThread, activeDraftThread, defaultProjectRef, handleNewThread, routeDraftId } =
    useHandleNewThread();

  const effectiveRenamingTabId = tabs.some(
    (tab) => tab.id === renamingTabId && tab.target.kind === "server",
  )
    ? renamingTabId
    : null;

  const pinnedTabs = tabs.filter((tab) => tab.pinned);
  const unpinnedTabs = tabs.filter((tab) => !tab.pinned);
  const pinnedIds = pinnedTabs.map((tab) => tab.id);
  const unpinnedIds = unpinnedTabs.map((tab) => tab.id);

  const onPinnedDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || over.id === active.id) return;
    const to = pinnedIds.indexOf(String(over.id));
    if (to !== -1) useChatTabsStore.getState().moveTab(String(active.id), to);
  };

  const onUnpinnedDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || over.id === active.id) return;
    const to = unpinnedIds.indexOf(String(over.id));
    if (to !== -1) useChatTabsStore.getState().moveTab(String(active.id), pinnedTabs.length + to);
  };

  const commitRename = (threadRef: ScopedThreadRef, originalTitle: string, nextTitle: string) => {
    setRenamingTabId(null);
    if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) return;
    const trimmed = nextTitle.trim();
    if (trimmed.length === 0) {
      toastManager.add({ type: "warning", title: gt`Thread title cannot be empty` });
      return;
    }
    if (trimmed === originalTitle) return;
    void updateThreadMetadata({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, title: trimmed },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to rename thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    });
  };

  const runRegenerateTitle = (threadRef: ScopedThreadRef) => {
    const shell = readThreadShell(threadRef);
    if (
      shell === null ||
      shell.titleRegeneration != null ||
      !readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    void regenerateThreadTitle({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }).then((result) => {
      const toast = titleRegenerationToast([result], messages);
      if (toast) toastManager.add(toast);
    });
  };

  const handleTabContextMenu = (event: MouseEvent, tab: ChatTab) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const store = useChatTabsStore.getState();
    const currentTabs = store.tabs;
    const liveTab = currentTabs.find((candidate) => candidate.id === tab.id);
    if (!liveTab) return;

    const threadRef = liveTab.target.kind === "server" ? liveTab.target.threadRef : null;
    const shell = threadRef ? readThreadShell(threadRef) : null;
    const canOperate =
      threadRef !== null &&
      readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
    const supportsTitleRegeneration =
      threadRef !== null && readEnvironmentServerConfigLoaded(threadRef.environmentId);
    const keybindings = appAtomRegistry.get(primaryServerKeybindingsAtom);
    const canCloseWithShortcut =
      liveTab.id === store.activeId && !liveTab.pinned && currentTabs.length >= 2;
    const canReopenClosed = hasReopenableClosedTab(store);

    const items = buildChatTabContextMenuItems(
      {
        isServerThread: threadRef !== null,
        canOperate,
        supportsTitleRegeneration,
        isRegeneratingTitle: shell?.titleRegeneration != null,
        isPinned: liveTab.pinned,
        canReopenClosed,
        canClose: true,
        canCloseOthers: closableTabIds(currentTabs, liveTab.id, "others").length > 0,
        canCloseToLeft: closableTabIds(currentTabs, liveTab.id, "left").length > 0,
        canCloseToRight: closableTabIds(currentTabs, liveTab.id, "right").length > 0,
        canCloseAll: closableTabIds(currentTabs, liveTab.id, "all").length > 0,
        shortcutLabel: {
          reopenClosed: shortcutLabelForCommand(keybindings, "view.reopenClosed"),
          close: canCloseWithShortcut
            ? shortcutLabelForCommand(keybindings, "chatTab.close")
            : null,
        },
      },
      messages,
    );

    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);

    void (async () => {
      const clicked = await settlePromise(() => api.contextMenu.show(items, position, source));
      if (clicked._tag === "Failure" || clicked.value === null) return;
      const latestTabs = useChatTabsStore.getState().tabs;
      switch (clicked.value) {
        case "rename":
          if (
            threadRef !== null &&
            readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope) &&
            latestTabs.some((candidate) => candidate.id === liveTab.id)
          ) {
            setRenamingTabId(liveTab.id);
          }
          break;
        case "regenerate-title":
          if (threadRef !== null) runRegenerateTitle(threadRef);
          break;
        case "pin":
          useChatTabsStore.getState().setPinned(liveTab.id, true);
          break;
        case "unpin":
          useChatTabsStore.getState().setPinned(liveTab.id, false);
          break;
        case "reopen-closed":
          reopenChatTab(router);
          break;
        case "close":
          closeChatTabs(router, closableTabIds(latestTabs, liveTab.id, "one"));
          break;
        case "close-others":
          closeChatTabs(router, closableTabIds(latestTabs, liveTab.id, "others"), {
            preferActive: liveTab.id,
          });
          break;
        case "close-to-left":
          closeChatTabs(router, closableTabIds(latestTabs, liveTab.id, "left"), {
            preferActive: liveTab.id,
          });
          break;
        case "close-to-right":
          closeChatTabs(router, closableTabIds(latestTabs, liveTab.id, "right"), {
            preferActive: liveTab.id,
          });
          break;
        case "close-all":
          closeChatTabs(router, closableTabIds(latestTabs, liveTab.id, "all"));
          break;
      }
    })();
  };

  const handleStripContextMenu = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest("[data-chat-tab], button, input")) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const items = buildChatTabStripContextMenuItems(
      { showProjectIcons: useChatTabsStore.getState().showProjectIcons },
      messages,
    );
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);

    void (async () => {
      const clicked = await settlePromise(() => api.contextMenu.show(items, position, source));
      if (clicked._tag === "Failure" || clicked.value === null) return;
      if (clicked.value === "toggle-project-icons") {
        const current = useChatTabsStore.getState().showProjectIcons;
        useChatTabsStore.getState().setShowProjectIcons(!current);
      }
    })();
  };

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

  const renderTab = (tab: ChatTab) => (
    <ChatTabItem
      key={tab.id}
      tab={tab}
      active={tab.id === activeId}
      renaming={tab.id === effectiveRenamingTabId}
      showProjectIcon={showProjectIcons}
      onContextMenu={handleTabContextMenu}
      onCommitRename={commitRename}
      onCancelRename={() => setRenamingTabId(null)}
    />
  );

  return (
    <div
      role="tablist"
      data-chat-tab-strip
      onContextMenu={handleStripContextMenu}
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
        {pinnedTabs.length > 0 ? (
          <div data-chat-tab-pinned-group="" className="flex shrink-0 items-center gap-1">
            <TranslatedDndContext
              accessibility={accessibility}
              sensors={sensors}
              collisionDetection={closestCenter}
              autoScroll={false}
              modifiers={[restrictToHorizontalAxis, restrictToParentElement]}
              onDragEnd={onPinnedDragEnd}
            >
              <SortableContext items={pinnedIds} strategy={horizontalListSortingStrategy}>
                {pinnedTabs.map(renderTab)}
              </SortableContext>
            </TranslatedDndContext>
          </div>
        ) : null}
        {pinnedTabs.length > 0 && unpinnedTabs.length > 0 ? (
          <span
            aria-hidden="true"
            data-chat-tab-separator=""
            className="mx-0.5 h-3.5 w-px shrink-0 bg-border/70"
          />
        ) : null}
        {unpinnedTabs.length > 0 ? (
          <div data-chat-tab-unpinned-group="" className="flex shrink-0 items-center gap-1">
            <TranslatedDndContext
              accessibility={accessibility}
              sensors={sensors}
              collisionDetection={closestCenter}
              // Off: the tab being dragged is held inside the list, so at an edge the list would scroll
              // by itself and the drop would land on a tab the pointer never passed. Scroll first, then drag.
              autoScroll={false}
              modifiers={[restrictToHorizontalAxis, restrictToParentElement]}
              onDragEnd={onUnpinnedDragEnd}
            >
              <SortableContext items={unpinnedIds} strategy={horizontalListSortingStrategy}>
                {unpinnedTabs.map(renderTab)}
              </SortableContext>
            </TranslatedDndContext>
          </div>
        ) : null}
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
        disabled={tabs.length < 2}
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
  const hasTabs = useChatTabsStore((state) => tabStripShouldShow(state.tabs));
  return useOwnerWindow() === window && inPane === null && hasTabs;
}

/**
 * The open conversations as tabs, above the chat header like a browser's tab strip, so the header
 * below it shows the details of the current tab. A lone unpinned conversation shows no strip, so
 * the chat looks as it always did, and a tiled view has none: each pane has its own header.
 */
export function ChatTabStrip(props: ChatTabStripProps) {
  const shown = useChatTabStripShown();
  if (!shown) return null;
  return <ChatTabStripBar {...props} />;
}
