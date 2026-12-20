import type { ScopedThreadRef } from "@t3tools/contracts";
import { previewRuntimeTabId } from "../../browser/previewRuntimeTabId";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { RightPanelSplitHost, type RightPanelSplitHostProps } from "../../fork/RightPanelSplitHost"; // fork: split panel cells
import { useThreadPreviewState } from "../../previewStateStore";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";

type ChatRightPanelProps = Omit<
  RightPanelTabsProps,
  | "mode"
  | "inlineSize"
  | "maximized"
  | "previewSessions"
  | "desktopByTabId"
  | "previewRuntimeTabId"
  | "widthStorageKey"
> & {
  /** fork: when set, the inline panel is hosted as one cell or a split of up to four. */
  readonly split?: Pick<
    RightPanelSplitHostProps,
    "threadRef" | "layout" | "contents" | "closeSurfaces"
  >;
  readonly threadRef: ScopedThreadRef;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string | undefined;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
};

/**
 * The right panel, inline beside the chat column or as a sheet on narrow
 * layouts. Resize drag width and browser preview session state live here rather
 * than in ChatView so frequent updates stay localized to the panel.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const {
    threadRef,
    sheet,
    workspaceLayoutElement,
    widthStorageKey,
    sheetAnimationDurationMs,
    onCloseSheet,
    maximized,
    layoutControls,
    split,
    ...tabs
  } = props;
  const inlineSize = usePreviewPanelInlineSize({
    container: workspaceLayoutElement,
    widthStorageKey,
  });
  const previewState = useThreadPreviewState(threadRef);
  const resolvePreviewRuntimeTabId = (tabId: string) =>
    previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId);
  if (!sheet) {
    const previewTabProps = {
      previewSessions: previewState.sessions,
      desktopByTabId: previewState.desktopByTabId,
      previewRuntimeTabId: resolvePreviewRuntimeTabId,
    };
    if (split) {
      const { children: _unused, ...hosted } = tabs; // fork: contents come from `split.contents`
      return (
        <RightPanelSplitHost
          {...split}
          tabs={{ ...hosted, ...previewTabProps }}
          maximized={maximized}
          inlineSize={inlineSize}
        />
      );
    }
    return (
      <RightPanelTabs
        {...tabs}
        {...previewTabProps}
        mode="inline"
        maximized={maximized}
        inlineSize={inlineSize}
      />
    );
  }
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={tabs.open === true}
      onClose={onCloseSheet}
    >
      <RightPanelTabs
        {...tabs}
        mode="sheet"
        inlineSize={inlineSize}
        layoutControls={layoutControls}
        previewSessions={previewState.sessions}
        desktopByTabId={previewState.desktopByTabId}
        previewRuntimeTabId={resolvePreviewRuntimeTabId}
      />
    </RightPanelSheet>
  );
}
