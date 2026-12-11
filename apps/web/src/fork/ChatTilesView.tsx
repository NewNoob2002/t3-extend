import { useGT } from "gt-react";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { SidebarInset } from "../components/ui/sidebar";
import { observeResize } from "../lib/observeResize";
import { ChatTabStrip } from "./ChatTabStrip";
import { RightPanelSplitDivider } from "./RightPanelSplitDivider";
import {
  DEFAULT_EDGES,
  TILE_EDGE_VARIABLES,
  TILE_MIN_HEIGHT,
  TILE_MIN_WIDTH,
  fitTileCount,
  planTiles,
  tileGridColumns,
  tileGridRows,
  visibleTileIds,
  type ChatTab,
} from "./chatTabs.logic";
import { navigateToTabTarget } from "./chatTabsNavigation";
import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import { ComposerHandleContext, useComposerHandleContext } from "../composerHandleContext";
import { ChatTabsPaneContext, markPanePointerActivation } from "./chatTabsPane";
import { useChatTabsStore } from "./chatTabsStore";

/** Makes a pane the current conversation, as a click on it does. */
function activatePane(router: AnyRouter, tabId: string) {
  markPanePointerActivation();
  const target = useChatTabsStore.getState().select(tabId);
  if (target !== null) void navigateToTabTarget(router, target);
}

function TilePane(props: {
  readonly tab: ChatTab;
  readonly active: boolean;
  readonly style: CSSProperties;
  readonly background: boolean;
  readonly peeking: boolean;
}) {
  const { tab, active } = props;
  const router = useRouter();
  // The command palette hands every chat one shared composer handle, which the last composer to
  // mount would own. Only the current pane uses it; the others keep a handle of their own.
  const sharedComposer = useComposerHandleContext();
  const ownComposer = useRef<ChatComposerHandle | null>(null);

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
      data-active={active}
      className="relative flex min-h-0 min-w-0 overflow-hidden"
      style={props.style}
      onPointerDownCapture={activate}
    >
      <ChatTabsPaneContext value={{ active, restore, close }}>
        <ComposerHandleContext value={active ? sharedComposer : ownComposer}>
          <ThreadRouteView
            target={tab.target}
            background={props.background}
            peeking={props.peeking}
            pane={{ active }}
          />
        </ComposerHandleContext>
      </ChatTabsPaneContext>
      {active ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 z-10 ring-1 ring-inset ring-primary/40"
        />
      ) : null}
    </div>
  );
}

/**
 * Every open chat as a pane of one grid, in place of the single chat the route would show. The
 * route still names the current conversation: the pane the user clicks becomes it.
 */
export function ChatTilesView(props: { readonly background: boolean; readonly peeking: boolean }) {
  const gt = useGT();
  const tabs = useChatTabsStore((state) => state.tabs);
  const activeId = useChatTabsStore((state) => state.activeId);
  const edges = useChatTabsStore((state) => state.edges);
  const areaRef = useRef<HTMLDivElement | null>(null);
  // Zero until measured, so the first paint shows only the current pane.
  const [count, setCount] = useState(0);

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

  const tabCount = tabs.length;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the pane area so the grid can drop panes that would be too small
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (area === null) return;
    // Only the pane count is kept, so dragging the sidebar edge does not re-render the grid per frame.
    const read = () =>
      setCount(fitTileCount(tabCount, { width: area.clientWidth, height: area.clientHeight }));
    read();
    return observeResize(area, read);
  }, [tabCount]);

  const visible = visibleTileIds(tabs, activeId, count);
  const plan = planTiles(visible.length);
  const shown = new Set(visible);
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));

  const variables = {
    [TILE_EDGE_VARIABLES.two]: edges.two,
    [TILE_EDGE_VARIABLES.a]: edges.three[0],
    [TILE_EDGE_VARIABLES.b]: edges.three[1],
    [TILE_EDGE_VARIABLES.row]: edges.row,
  } as CSSProperties;
  const setEdges = (next: Partial<typeof edges>) =>
    useChatTabsStore.getState().setEdges({ ...edges, ...next });

  const dividerRows =
    plan.rows >= 2
      ? [
          { id: "top", top: "0", height: "calc(var(--tile-row) * 100%)" },
          {
            id: "bottom",
            top: "calc(var(--tile-row) * 100%)",
            height: "calc((1 - var(--tile-row)) * 100%)",
          },
        ]
      : [{ id: "only", top: "0", height: "100%" }];
  // The first line cuts a cell only where one starts at its column, so a wide last cell stays whole.
  const startsAt = (row: number, column: number) =>
    plan.cells.some((cell) => cell.row === row && cell.column === column);

  const columnLabel = gt`Resize panes`;
  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={props.background && !props.peeking}
    >
      <ChatTabStrip tiled shownIds={shown} />
      <div ref={areaRef} className="relative min-h-0 flex-1" style={variables} data-chat-tiles>
        <div
          className="absolute inset-0 grid"
          style={{
            gridTemplateColumns: tileGridColumns(plan.columns),
            gridTemplateRows: tileGridRows(plan.rows),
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
                style={{
                  gridRow: cell.row + 1,
                  gridColumn: `${cell.column + 1} / span ${cell.span}`,
                }}
              />
            );
          })}
        </div>
        {plan.columns >= 2
          ? dividerRows.flatMap(({ id, ...band }, row) => {
              const dividers = [];
              const container = () => areaRef.current;
              if (plan.columns === 2 && startsAt(row, 1)) {
                dividers.push(
                  <RightPanelSplitDivider
                    key={`two-${id}`}
                    orientation="vertical"
                    container={container}
                    ratioVariable={TILE_EDGE_VARIABLES.two}
                    ratio={edges.two}
                    minSide={TILE_MIN_WIDTH}
                    label={columnLabel}
                    style={{ left: "calc(var(--tile-two) * 100%)", ...band }}
                    onCommit={(two) => setEdges({ two })}
                  />,
                );
              }
              if (plan.columns >= 3) {
                if (startsAt(row, 1)) {
                  dividers.push(
                    <RightPanelSplitDivider
                      key={`a-${id}`}
                      orientation="vertical"
                      container={container}
                      ratioVariable={TILE_EDGE_VARIABLES.a}
                      ratio={edges.three[0]}
                      neighbors={[0, edges.three[1]]}
                      minSide={TILE_MIN_WIDTH}
                      label={columnLabel}
                      style={{ left: "calc(var(--tile-a) * 100%)", ...band }}
                      onCommit={(a) => setEdges({ three: [a, edges.three[1]] })}
                      onReset={() => setEdges({ three: DEFAULT_EDGES.three })}
                    />,
                  );
                }
                if (startsAt(row, 2)) {
                  dividers.push(
                    <RightPanelSplitDivider
                      key={`b-${id}`}
                      orientation="vertical"
                      container={container}
                      ratioVariable={TILE_EDGE_VARIABLES.b}
                      ratio={edges.three[1]}
                      neighbors={[edges.three[0], 1]}
                      minSide={TILE_MIN_WIDTH}
                      label={columnLabel}
                      style={{ left: "calc(var(--tile-b) * 100%)", ...band }}
                      onCommit={(b) => setEdges({ three: [edges.three[0], b] })}
                      onReset={() => setEdges({ three: DEFAULT_EDGES.three })}
                    />,
                  );
                }
              }
              return dividers;
            })
          : null}
        {plan.rows >= 2 ? (
          <RightPanelSplitDivider
            orientation="horizontal"
            container={() => areaRef.current}
            ratioVariable={TILE_EDGE_VARIABLES.row}
            ratio={edges.row}
            minSide={TILE_MIN_HEIGHT}
            label={gt`Resize panes`}
            style={{ top: "calc(var(--tile-row) * 100%)", left: "0", width: "100%" }}
            onCommit={(row) => setEdges({ row })}
          />
        ) : null}
      </div>
    </SidebarInset>
  );
}
