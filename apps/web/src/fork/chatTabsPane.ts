import { createContext } from "react";

export interface ChatTabsPane {
  /** The pane holding the current conversation; only it answers shortcuts and shows the panel controls. */
  readonly active: boolean;
  readonly restore: () => void;
  readonly close: () => void;
}

/** Set inside a tiled pane, whose tabs are drawn once above all panes instead of in each chat. */
export const ChatTabsPaneContext = createContext<ChatTabsPane | null>(null);
