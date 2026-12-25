// fork: the composer and the request cards above it, bounded to the room the keyboard leaves.
import { useKeyboardInset, View } from "nitro-ui-renderer";
import type { ComponentProps } from "react";

import { useSafeArea } from "../ui/safeArea.ts";
import { useScreenSize } from "../features/thread/embedWidth.ts";

const HEADER_GAP = 8;

/**
 * The keyboard lifts this column without laying it out again, so its height comes off here; the
 * cards shrink to fit. Its own component so keyboard frames do not re-render the composer.
 */
export function ComposerColumn({
  layout,
  ...props
}: Omit<ComponentProps<typeof View>, "layout"> & {
  readonly layout: NonNullable<ComponentProps<typeof View>["layout"]> & { readonly bottom: number };
}) {
  const { height } = useScreenSize();
  const { top } = useSafeArea("top");
  const maxHeight = height - top - layout.bottom - useKeyboardInset() - HEADER_GAP;
  return <View {...props} layout={{ ...layout, maxHeight }} />;
}
