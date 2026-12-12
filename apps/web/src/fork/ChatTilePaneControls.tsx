import { useGT } from "gt-react";
import { EllipsisIcon, Minimize2Icon, XIcon } from "lucide-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { use, type ReactNode } from "react";

import type { PanelLayoutControlsProps } from "../components/chat/PanelLayoutControls";
import { Button } from "../components/ui/button";
import { ThreadOutputsList } from "../components/chat/outputs/ThreadOutputsButton";
import {
  Menu,
  MenuCheckboxItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../components/ui/menu";
import { useT } from "../hooks/useT";
import { useThreadOutputs } from "../state/outputs";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { isElectron } from "../env";
import { cn } from "../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { ChatTabStrip } from "./ChatTabStrip";
import { ChatTabsPaneContext, type ChatTabsPane } from "./chatTabsPane";

export interface ChatTileOutputs {
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot: string | undefined;
}

/** The conversation's outputs, as a submenu; nothing until a run has produced some. */
function ChatTileOutputsMenu(props: ChatTileOutputs) {
  const t = useT();
  const outputs = useThreadOutputs(props.threadRef, props.workspaceRoot);
  const count = outputs.filesTotal + outputs.linksTotal;
  if (count === 0) return null;
  return (
    <>
      <MenuSeparator />
      <MenuSub>
        <MenuSubTrigger>
          {t("Outputs")} ({count})
        </MenuSubTrigger>
        <MenuSubPopup className="w-80">
          <ThreadOutputsList threadRef={props.threadRef} workspaceRoot={props.workspaceRoot} />
        </MenuSubPopup>
      </MenuSub>
    </>
  );
}

/** The terminal and right panel toggles and the outputs of the current pane, folded into one menu to keep the title readable. */
function ChatTilePanelMenu(props: {
  readonly toggles: PanelLayoutControlsProps;
  readonly outputs: ChatTileOutputs | null;
}) {
  const gt = useGT();
  const { toggles } = props;
  return (
    <Menu>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-micro"
                aria-label={gt`Panels`}
                data-chat-tile-menu
              />
            }
          />
        }
        label={gt`Panels`}
        side="bottom"
      >
        <EllipsisIcon />
      </SharedTooltipTrigger>
      <MenuPopup align="end">
        <MenuCheckboxItem
          checked={toggles.terminalOpen}
          closeOnClick
          disabled={!toggles.terminalAvailable}
          onCheckedChange={toggles.onToggleTerminal}
        >
          {gt`Terminal drawer`}
        </MenuCheckboxItem>
        <MenuCheckboxItem
          checked={toggles.rightPanelOpen}
          closeOnClick
          disabled={!toggles.rightPanelAvailable}
          onCheckedChange={toggles.onToggleRightPanel}
        >
          {gt`Right panel`}
        </MenuCheckboxItem>
        {props.outputs === null ? null : <ChatTileOutputsMenu {...props.outputs} />}
      </MenuPopup>
    </Menu>
  );
}

export function chatTileHeaderClass(pane: ChatTabsPane) {
  return cn(
    "gap-1.5 border-b px-1.5",
    pane.corner.start && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
    pane.corner.end && "wco:pr-(--workspace-native-controls-inset)",
    pane.active ? "border-primary/25 bg-primary/10" : "border-border/60 bg-muted/30",
  );
}

/** A thread in its own window has no ChatView here to host the other tabs or pane controls. */
export function ChatPlaceholderHeader({ title }: { readonly title: string | undefined }) {
  const pane = use(ChatTabsPaneContext);
  const gt = useGT();
  if (pane === null) {
    return <ChatTabStrip clearPanelControls={false} reserveControlInset={isElectron} />;
  }
  return (
    <header
      data-chat-header
      onPointerDown={pane.startDrag}
      className={cn(
        "flex h-[var(--workspace-topbar-height)] shrink-0 items-center",
        chatTileHeaderClass(pane),
      )}
    >
      <h2 className="min-w-0 truncate text-xs font-medium">{title || gt`Thread`}</h2>
      <TileActions pane={pane} />
    </header>
  );
}

/**
 * The right end of a tiled pane's header: the current pane's thread details toggle and panel
 * menu (panels and outputs), then restore and close. Renders nothing outside a pane.
 */
export function ChatTilePaneControls(props: {
  readonly toggles: PanelLayoutControlsProps;
  readonly threadDetails: ReactNode;
  readonly outputs: ChatTileOutputs | null;
}) {
  const pane = use(ChatTabsPaneContext);
  if (pane === null) return null;
  return (
    <TileActions pane={pane}>
      {props.threadDetails}
      <ChatTilePanelMenu toggles={props.toggles} outputs={props.outputs} />
    </TileActions>
  );
}

function TileActions({
  pane,
  children,
}: {
  readonly pane: ChatTabsPane;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  return (
    <div className="ml-auto flex shrink-0 items-center gap-0.5" data-chat-tile-controls>
      {pane.active ? children : null}
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label={gt`Restore to tabs`}
            onClick={pane.restore}
          />
        }
        label={gt`Restore to tabs`}
        side="bottom"
      >
        <Minimize2Icon />
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label={gt`Close tab`}
            data-chat-tile-close
            onClick={pane.close}
          />
        }
        label={gt`Close tab`}
        side="bottom"
      >
        <XIcon />
      </SharedTooltipTrigger>
    </div>
  );
}
