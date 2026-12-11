import { useGT } from "gt-react";
import { Minimize2Icon, XIcon } from "lucide-react";
import { use, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { ChatTabsPaneContext } from "./chatTabsPane";

/** The right end of a tiled pane's header: the chat's panel toggles (current pane only), restore and close. */
export function ChatTilePaneControls(props: { readonly children: ReactNode }) {
  const gt = useGT();
  const pane = use(ChatTabsPaneContext);
  if (pane === null) return null;
  return (
    <div
      className="ml-auto flex shrink-0 items-center gap-1 pl-2 [-webkit-app-region:no-drag]"
      data-chat-tile-controls
    >
      {pane.active ? props.children : null}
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
