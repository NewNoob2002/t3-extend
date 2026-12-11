import { createContext } from "react";

/** True inside a tiled pane, whose tabs are drawn once above all panes instead of in each chat. */
export const ChatTabsPaneContext = createContext(false);
