import { PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import type { ComponentProps } from "react";

import { useT } from "../hooks/useT";
import type { TranslatedDndContext } from "./TranslatedDndContext";

/**
 * What the tab strip and the tiled view share to drag a tab: a press only becomes a drag after
 * the pointer has travelled, so clicks keep working, and no keyboard sensor, since space and
 * enter already click the tab's own button. `titleOf` reads the label that is on screen already,
 * whatever thread shell it comes from.
 */
export function useChatTabDrag(titleOf: (id: string | number) => string) {
  const t = useT();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const accessibility = {
    announcements: {
      onDragStart: ({ active }) => t("Picked up tab {title}.", { title: titleOf(active.id) }),
      onDragOver: () => "",
      onDragEnd: ({ active }) => t("Dropped tab {title}.", { title: titleOf(active.id) }),
      onDragCancel: ({ active }) =>
        t("Cancelled moving tab {title}.", { title: titleOf(active.id) }),
    },
  } satisfies ComponentProps<typeof TranslatedDndContext>["accessibility"];
  return { sensors, accessibility };
}
