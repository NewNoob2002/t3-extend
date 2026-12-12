import { createContext, type PointerEvent } from "react";

export interface ChatTabsPane {
  /** The pane holding the current conversation; only it answers shortcuts and shows the panel controls. */
  readonly active: boolean;
  /** The pane touches the top-left or top-right corner of the window's content, where the window's own controls sit. */
  readonly corner: { readonly start: boolean; readonly end: boolean };
  readonly restore: () => void;
  readonly close: () => void;
  /** Press on the pane's title row: moves the pane once the pointer has travelled far enough. */
  readonly startDrag: (event: PointerEvent) => void;
}

/** Set inside a tiled pane, whose tabs are drawn once above all panes instead of in each chat. */
export const ChatTabsPaneContext = createContext<ChatTabsPane | null>(null);

const POINTER_ACTIVATION_MS = 400;
let pointerActivatedAt = Number.NEGATIVE_INFINITY;

/** A click made a pane current. The click already placed focus, so the pane must not move it. */
export function markPanePointerActivation() {
  pointerActivatedAt = performance.now();
}

export function panePointerActivationRecent(): boolean {
  return performance.now() - pointerActivatedAt < POINTER_ACTIVATION_MS;
}
