import { useGT } from "gt-react";
import { EllipsisIcon, Minimize2Icon, XIcon } from "lucide-react";
import { use, type ReactNode } from "react";

import type { PanelLayoutControlsProps } from "../components/chat/PanelLayoutControls";
import { Button } from "../components/ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { ChatTabsPaneContext } from "./chatTabsPane";

/** The terminal and right panel toggles of the current pane, folded into one menu to keep the title readable. */
function ChatTilePanelMenu(props: { readonly toggles: PanelLayoutControlsProps }) {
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
                size="icon-xs"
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
      </MenuPopup>
    </Menu>
  );
}

/**
 * The right end of a tiled pane's header: the current pane's thread details toggle and panel
 * menu, then restore and close. Renders nothing outside a pane.
 */
export function ChatTilePaneControls(props: {
  readonly toggles: PanelLayoutControlsProps;
  readonly threadDetails: ReactNode;
}) {
  const gt = useGT();
  const pane = use(ChatTabsPaneContext);
  if (pane === null) return null;
  return (
    <div
      className="ml-auto flex shrink-0 items-center gap-0.5 pl-1 [-webkit-app-region:no-drag]"
      data-chat-tile-controls
    >
      {pane.active ? (
        <>
          {props.threadDetails}
          <ChatTilePanelMenu toggles={props.toggles} />
        </>
      ) : null}
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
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
            size="icon-xs"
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
