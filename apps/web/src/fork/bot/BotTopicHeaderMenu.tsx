// fork: compact action menu for the currently active Master Bot topic (rename, archive, delete).
import { ArchiveIcon, MoreHorizontalIcon, PencilIcon, Trash2Icon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { useT } from "../../hooks/useT";
import type { BotTopicItem } from "./botTopics.logic";

export function BotTopicHeaderMenu({
  topic,
  size,
  disabled,
  onStartRename,
  onArchive,
  onDelete,
}: {
  readonly topic: BotTopicItem;
  readonly size: "icon-xs" | "icon-sm";
  readonly disabled: boolean;
  readonly onStartRename: () => void;
  readonly onArchive: () => void;
  readonly onDelete: () => void;
}) {
  const t = useT();
  const iconClass = size === "icon-xs" ? "size-3.5" : "size-4";

  return (
    <Menu>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <Button
                aria-label={t("Topic actions")}
                size={size}
                variant="ghost"
                disabled={disabled}
              />
            }
          />
        }
        label={t("Topic actions")}
      >
        <MoreHorizontalIcon className={iconClass} />
      </SharedTooltipTrigger>

      <MenuPopup align="end" side="bottom" sideOffset={6}>
        <MenuItem onClick={onStartRename}>
          <PencilIcon />
          <span>{t("Rename topic")}</span>
        </MenuItem>
        <MenuItem disabled={!topic.canArchive} onClick={onArchive}>
          <ArchiveIcon />
          <span>{t("Archive topic")}</span>
        </MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={onDelete}>
          <Trash2Icon />
          <span>{t("Delete topic")}</span>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
