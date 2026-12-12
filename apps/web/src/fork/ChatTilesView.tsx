import {
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDndContext,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { snapCenterToCursor } from "@dnd-kit/modifiers";
import { useGT } from "gt-react";

import "./chatTiles.css";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type PointerEvent,
  type Ref,
} from "react";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { SidebarInset } from "../components/ui/sidebar";
import { useT } from "../hooks/useT";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { TranslatedDndContext } from "./TranslatedDndContext";
import { useTabTitle } from "./ChatTabStrip";
import { RightPanelSplitDivider } from "./RightPanelSplitDivider";
import {
  DEFAULT_EDGES,
  TILE_MIN_HEIGHT,
  TILE_MIN_WIDTH,
  planTiles,
  rowsAreAdjustable,
  tileColumnVariable,
  tileEdgeVariables,
  tileGridColumns,
  tileGridRows,
  tileLimits,
  tileRowVariable,
  visibleTileIds,
  type ChatTab,
  type TileEdges,
} from "./chatTabs.logic";
import { navigateToTabTarget } from "./chatTabsNavigation";
import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import { ComposerHandleContext, useComposerHandleContext } from "../composerHandleContext";
import { ChatTabsPaneContext, markPanePointerActivation } from "./chatTabsPane";
import { useChatTabsStore } from "./chatTabsStore";

/** A pane's own header is a thin row, not the window's title bar. */
const PANE_HEADER_HEIGHT = "1.75rem";

/** Makes a pane the current conversation, as a click on it does. */
function activatePane(router: AnyRouter, tabId: string) {
  markPanePointerActivation();
  const target = useChatTabsStore.getState().select(tabId);
  if (target !== null) void navigateToTabTarget(router, target);
}

interface TileDragHandle {
  readonly start: (event: PointerEvent) => void;
}

/**
 * Makes a pane something to drag and drop on. It is its own component so the drag's per-move
 * updates re-render this empty overlay and not the chat inside the pane. The pane's title row
 * starts the drag through `handle`.
 */
function TileDragLayer(props: { readonly id: string; readonly handle: Ref<TileDragHandle> }) {
  const { id } = props;
  const { setNodeRef: setDragRef, listeners, isDragging } = useDraggable({ id });
  const { setNodeRef: setDropRef, isOver, active } = useDroppable({ id });
  useImperativeHandle(
    props.handle,
    () => ({ start: (event) => listeners?.onPointerDown?.(event) }),
    [listeners],
  );
  const setRefs = (node: HTMLDivElement | null) => {
    setDragRef(node);
    setDropRef(node);
  };
  const target = isOver && active !== null && active.id !== id;
  return (
    <div
      ref={setRefs}
      aria-hidden
      data-chat-tile-drag-layer=""
      data-chat-tile-drop-target={target ? "" : undefined}
      className={cn(
        "pointer-events-none absolute inset-0 z-20",
        isDragging && "bg-background/60",
        target && "bg-primary/10 ring-2 ring-inset ring-primary/60",
      )}
    />
  );
}

/** What follows the pointer while a pane is dragged: its title, like a tab. */
function TileDragChip(props: { readonly tabs: ReadonlyMap<string, ChatTab> }) {
  const { active } = useDndContext();
  const tab = active === null ? undefined : props.tabs.get(String(active.id));
  return tab === undefined ? null : <TileDragChipTitle tab={tab} />;
}

function TileDragChipTitle(props: { readonly tab: ChatTab }) {
  const { tab } = props;
  const title = useTabTitle(tab, tab.target.kind === "server" ? tab.target.threadRef : null);
  return (
    <div
      data-chat-tile-drag-chip=""
      className="flex h-6 max-w-48 items-center rounded-md bg-accent px-2 text-xs text-foreground shadow-md ring-1 ring-border"
    >
      <span className="truncate">{title}</span>
    </div>
  );
}

function TilePane(props: {
  readonly tab: ChatTab;
  readonly active: boolean;
  readonly style: CSSProperties;
  readonly background: boolean;
  readonly peeking: boolean;
  readonly corner: { readonly start: boolean; readonly end: boolean };
}) {
  const { tab, active, corner } = props;
  const router = useRouter();
  // The command palette hands every chat one shared composer handle, which the last composer to
  // mount would own. Only the current pane uses it; the others keep a handle of their own.
  const sharedComposer = useComposerHandleContext();
  const ownComposer = useRef<ChatComposerHandle | null>(null);
  const dragHandle = useRef<TileDragHandle | null>(null);
  const startDrag = (event: PointerEvent) => dragHandle.current?.start(event);

  // Only a click makes a pane current. Focus moves for other reasons (a composer taking it after
  // a send, a dialog giving it back) and must not change which conversation is current.
  const activate = (event: PointerEvent) => {
    if (active) return;
    // The close button of a pane that is not current closes it without making it current.
    if (event.target instanceof Element && event.target.closest("[data-chat-tile-close]")) return;
    activatePane(router, tab.id);
  };
  const restore = () => useChatTabsStore.getState().setTiled(false);
  const close = () => {
    const next = useChatTabsStore.getState().close([tab.id]);
    if (next !== null) void navigateToTabTarget(router, next);
  };

  return (
    <div
      data-chat-tile={tab.id}
      data-chat-tile-active={active}
      className="relative flex min-h-0 min-w-0 overflow-hidden"
      style={{ ...props.style, ["--workspace-topbar-height" as string]: PANE_HEADER_HEIGHT }}
      onPointerDownCapture={activate}
    >
      <ChatTabsPaneContext value={{ active, corner, restore, close, startDrag }}>
        <ComposerHandleContext value={active ? sharedComposer : ownComposer}>
          <ThreadRouteView
            target={tab.target}
            background={props.background}
            peeking={props.peeking}
            pane={{ active }}
          />
        </ComposerHandleContext>
      </ChatTabsPaneContext>
      <TileDragLayer id={tab.id} handle={dragHandle} />
      {active ? (
        <span
          aria-hidden
          data-chat-tile-ring=""
          className="pointer-events-none absolute inset-0 z-10 ring-1 ring-inset ring-primary/40"
        />
      ) : null}
    </div>
  );
}

/**
 * Every open chat as a pane of one grid, in place of the single chat the route would show. The
 * route still names the current conversation: the pane the user clicks becomes it. Each pane has
 * its own header, so the tab strip is not drawn here.
 */
export function ChatTilesView(props: { readonly background: boolean; readonly peeking: boolean }) {
  const gt = useGT();
  const t = useT();
  const tabs = useChatTabsStore((state) => state.tabs);
  const activeId = useChatTabsStore((state) => state.activeId);
  const edges = useChatTabsStore((state) => state.edges);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  // How many columns and rows fit; wide until measured, so the first paint is not a single column.
  const [limits, setLimits] = useState({ columns: 4, rows: 3 });

  // A click on a title row is not a drag: the pointer has to travel before a pane starts moving.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  // The pane's own title is on screen already, whatever thread shell it comes from.
  const titleOf = (id: string | number) =>
    document
      .querySelector(`[data-chat-tile="${CSS.escape(String(id))}"] [data-chat-header] h2`)
      ?.textContent?.trim() ?? "";
  const accessibility = {
    announcements: {
      onDragStart: ({ active }) => t("Picked up tab {title}.", { title: titleOf(active.id) }),
      onDragOver: () => "",
      onDragEnd: ({ active }) => t("Dropped tab {title}.", { title: titleOf(active.id) }),
      onDragCancel: ({ active }) =>
        t("Cancelled moving tab {title}.", { title: titleOf(active.id) }),
    },
  } satisfies ComponentProps<typeof TranslatedDndContext>["accessibility"];
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || over.id === active.id) return;
    useChatTabsStore.getState().swapTabs(String(active.id), String(over.id));
  };

  const router = useRouter();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the right panel's sheet covers every pane, so a press on its backdrop is passed to the pane underneath
  useEffect(() => {
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const { target } = event;
      if (!(target instanceof Element) || target.closest('[data-slot="sheet-popup"]')) return;
      if (target.closest('[data-slot="sheet-viewport"]') === null) return;
      if (
        document.querySelector('[data-slot="sheet-popup"] [data-preview-panel-mode="sheet"]') ===
        null
      ) {
        return;
      }
      const pane = document
        .elementsFromPoint(event.clientX, event.clientY)
        .find(
          (element) => element instanceof HTMLElement && element.dataset.chatTile !== undefined,
        );
      const id = pane instanceof HTMLElement ? pane.dataset.chatTile : undefined;
      if (id !== undefined && id !== useChatTabsStore.getState().activeId) activatePane(router, id);
    };
    // Capture: the sheet closes itself on this same press and takes its panel with it.
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [router]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the pane area so the grid can drop columns that would be too narrow
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (area === null) return;
    // Only the limits are kept, so dragging the sidebar edge does not re-render the grid per frame.
    const read = () => {
      const next = tileLimits({ width: area.clientWidth, height: area.clientHeight });
      setLimits((previous) =>
        previous.columns === next.columns && previous.rows === next.rows ? previous : next,
      );
    };
    read();
    return observeResize(area, read);
  }, []);

  const visible = visibleTileIds(tabs, activeId);
  const plan = planTiles(visible.length, limits.columns);
  const adjustable = rowsAreAdjustable(plan.rows, limits.rows);
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));

  const variables = tileEdgeVariables(edges, plan.columns, plan.rows) as CSSProperties;
  const columnKey = Math.min(4, plan.columns) as 2 | 3 | 4;
  const rowKey = Math.min(3, plan.rows) as 2 | 3;
  const commitColumns = (columns: readonly number[]) =>
    useChatTabsStore
      .getState()
      .setEdges({ ...edges, columns: { ...edges.columns, [columnKey]: columns } } as TileEdges);
  const commitRows = (rows: readonly number[]) =>
    useChatTabsStore
      .getState()
      .setEdges({ ...edges, rows: { ...edges.rows, [rowKey]: rows } } as TileEdges);
  const columnEdges = plan.columns >= 2 ? edges.columns[columnKey] : [];
  const rowEdges = plan.rows >= 2 && adjustable ? edges.rows[rowKey] : [];

  // The vertical line at the top and bottom of each row, so a column divider only cuts its own row.
  const bandOf = (row: number) => {
    if (!adjustable) {
      return { top: `calc(${row} * 100% / ${plan.rows})`, height: `calc(100% / ${plan.rows})` };
    }
    const start = row === 0 ? "0" : `var(${tileRowVariable(row)})`;
    const end = row === plan.rows - 1 ? "1" : `var(${tileRowVariable(row + 1)})`;
    return { top: `calc(${start} * 100%)`, height: `calc((${end} - ${start}) * 100%)` };
  };
  // A line cuts a cell only where one starts at its column, so a wide last cell stays whole.
  const startsAt = (row: number, column: number) =>
    plan.cells.some((cell) => cell.row === row && cell.column === column);

  const columnLabel = gt`Resize panes`;
  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={props.background && !props.peeking}
    >
      <TranslatedDndContext
        accessibility={accessibility}
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragEnd={onDragEnd}
      >
        <div
          ref={areaRef}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
          data-chat-tiles
        >
          <div
            ref={gridRef}
            className="relative h-full"
            style={{
              ...variables,
              minHeight: adjustable ? undefined : plan.rows * TILE_MIN_HEIGHT,
            }}
            data-chat-tiles-grid
          >
            <div
              className="absolute inset-0 grid"
              style={{
                gridTemplateColumns: tileGridColumns(plan.columns),
                gridTemplateRows: tileGridRows(plan.rows, adjustable),
              }}
            >
              {visible.map((id, index) => {
                const tab = byId.get(id);
                const cell = plan.cells[index];
                if (!tab || !cell) return null;
                return (
                  <TilePane
                    key={id}
                    tab={tab}
                    active={id === activeId}
                    background={props.background}
                    peeking={props.peeking}
                    corner={{
                      start: cell.row === 0 && cell.column === 0,
                      end: cell.row === 0 && cell.column + cell.span === plan.columns,
                    }}
                    style={{
                      gridRow: cell.row + 1,
                      gridColumn: `${cell.column + 1} / span ${cell.span}`,
                    }}
                  />
                );
              })}
            </div>
            {Array.from({ length: plan.rows }, (_, row) =>
              columnEdges.map((ratio, i) =>
                startsAt(row, i + 1) ? (
                  <RightPanelSplitDivider
                    key={`${tileColumnVariable(i + 1)}${tileRowVariable(row)}`}
                    orientation="vertical"
                    container={() => gridRef.current}
                    ratioVariable={tileColumnVariable(i + 1)}
                    ratio={ratio}
                    neighbors={[columnEdges[i - 1] ?? 0, columnEdges[i + 1] ?? 1]}
                    minSide={TILE_MIN_WIDTH}
                    label={columnLabel}
                    style={{
                      left: `calc(var(${tileColumnVariable(i + 1)}) * 100%)`,
                      ...bandOf(row),
                    }}
                    onCommit={(next) =>
                      commitColumns(columnEdges.map((edge, j) => (j === i ? next : edge)))
                    }
                    onReset={() => commitColumns(DEFAULT_EDGES.columns[columnKey])}
                  />
                ) : null,
              ),
            )}
            {rowEdges.map((ratio, i) => (
              <RightPanelSplitDivider
                key={tileRowVariable(i + 1)}
                orientation="horizontal"
                container={() => gridRef.current}
                ratioVariable={tileRowVariable(i + 1)}
                ratio={ratio}
                neighbors={[rowEdges[i - 1] ?? 0, rowEdges[i + 1] ?? 1]}
                minSide={TILE_MIN_HEIGHT}
                label={columnLabel}
                style={{
                  top: `calc(var(${tileRowVariable(i + 1)}) * 100%)`,
                  left: "0",
                  width: "100%",
                }}
                onCommit={(next) => commitRows(rowEdges.map((edge, j) => (j === i ? next : edge)))}
                onReset={() => commitRows(DEFAULT_EDGES.rows[rowKey])}
              />
            ))}
          </div>
        </div>
        <DragOverlay dropAnimation={null} modifiers={[snapCenterToCursor]}>
          <TileDragChip tabs={byId} />
        </DragOverlay>
      </TranslatedDndContext>
    </SidebarInset>
  );
}
