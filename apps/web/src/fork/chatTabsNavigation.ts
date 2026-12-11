import type { AnyRouter } from "@tanstack/react-router";

import { buildDraftThreadRouteParams, buildThreadRouteParams } from "../threadRoutes";
import type { ThreadRouteTarget } from "../threadRoutes";

/** Moves the route to a tab's conversation; `newTab` asks the tab list to open it as a new tab. */
export function navigateToTabTarget(
  router: AnyRouter,
  target: ThreadRouteTarget,
  options?: { readonly newTab?: boolean; readonly replace?: boolean },
) {
  const state = options?.newTab ? { chatTabNew: true } : undefined;
  const replace = options?.replace ?? false;
  return target.kind === "server"
    ? router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(target.threadRef),
        replace,
        ...(state ? { state } : {}),
      })
    : router.navigate({
        to: "/draft/$draftId",
        params: buildDraftThreadRouteParams(target.draftId),
        replace,
        ...(state ? { state } : {}),
      });
}
