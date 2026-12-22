import type { ContextMenuItem } from "@t3tools/contracts";
import { mSource, msg } from "gt-react";

import { joinMenuGroups } from "../components/threadActionMenu.logic";
import type { MessageResolver } from "../i18n/messages";

export type ChatTabContextMenuAction =
  | "rename"
  | "regenerate-title"
  | "pin"
  | "unpin"
  | "reopen-closed"
  | "close"
  | "close-others"
  | "close-to-left"
  | "close-to-right"
  | "close-all";

export interface ChatTabContextMenuState {
  readonly isServerThread: boolean;
  readonly canOperate: boolean;
  readonly supportsTitleRegeneration: boolean;
  readonly isRegeneratingTitle: boolean;
  readonly isPinned: boolean;
  readonly canReopenClosed: boolean;
  readonly canClose: boolean;
  readonly canCloseOthers: boolean;
  readonly canCloseToLeft: boolean;
  readonly canCloseToRight: boolean;
  readonly canCloseAll: boolean;
  readonly shortcutLabel?: {
    readonly reopenClosed?: string | null;
    readonly close?: string | null;
  };
}

/**
 * Context menu for a tab in the chat tab strip: thread title actions (server threads only),
 * pin/unpin and reopen, then the full set of single and bulk close actions.
 */
export function buildChatTabContextMenuItems(
  state: ChatTabContextMenuState,
  resolve: MessageResolver = mSource,
): ReadonlyArray<ContextMenuItem<ChatTabContextMenuAction>> {
  const titleGroup: ReadonlyArray<ContextMenuItem<ChatTabContextMenuAction>> = state.isServerThread
    ? [
        {
          id: "rename",
          label: resolve(msg("Rename")),
          disabled: !state.canOperate,
        },
        ...(state.supportsTitleRegeneration
          ? [
              {
                id: "regenerate-title" as const,
                label: state.isRegeneratingTitle
                  ? resolve(msg("Regenerating…"))
                  : resolve(msg("Regenerate title")),
                disabled: !state.canOperate || state.isRegeneratingTitle,
              },
            ]
          : []),
      ]
    : [];

  const tabGroup: ReadonlyArray<ContextMenuItem<ChatTabContextMenuAction>> = [
    state.isPinned
      ? { id: "unpin", label: resolve(msg("Unpin tab")) }
      : { id: "pin", label: resolve(msg("Pin tab")) },
    {
      id: "reopen-closed",
      label: resolve(msg("Reopen closed tab")),
      disabled: !state.canReopenClosed,
      ...(state.canReopenClosed && state.shortcutLabel?.reopenClosed
        ? { detail: state.shortcutLabel.reopenClosed }
        : {}),
    },
  ];

  const closeGroup: ReadonlyArray<ContextMenuItem<ChatTabContextMenuAction>> = [
    {
      id: "close",
      label: resolve(msg("Close")),
      disabled: !state.canClose,
      ...(state.canClose && state.shortcutLabel?.close
        ? { detail: state.shortcutLabel.close }
        : {}),
    },
    {
      id: "close-others",
      label: resolve(msg("Close others")),
      disabled: !state.canCloseOthers,
    },
    {
      id: "close-to-left",
      label: resolve(msg("Close to the left")),
      disabled: !state.canCloseToLeft,
    },
    {
      id: "close-to-right",
      label: resolve(msg("Close to the right")),
      disabled: !state.canCloseToRight,
    },
    {
      id: "close-all",
      label: resolve(msg("Close all")),
      disabled: !state.canCloseAll,
    },
  ];

  return joinMenuGroups([titleGroup, tabGroup, closeGroup]);
}

export type ChatTabStripContextMenuAction = "toggle-project-icons";

export interface ChatTabStripContextMenuState {
  readonly showProjectIcons: boolean;
}

/** Context menu for empty space in the chat tab strip. */
export function buildChatTabStripContextMenuItems(
  state: ChatTabStripContextMenuState,
  resolve: MessageResolver = mSource,
): ReadonlyArray<ContextMenuItem<ChatTabStripContextMenuAction>> {
  return [
    {
      id: "toggle-project-icons",
      label: resolve(msg("Show project icons")),
      checked: state.showProjectIcons,
    },
  ];
}
