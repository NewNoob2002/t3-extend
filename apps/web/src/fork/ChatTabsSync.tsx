import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { useComposerDraftStore } from "../composerDraftStore";
import { environmentCatalog } from "../connection/catalog";
import { getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useQuietThreadShells } from "../state/entities";
import { environmentShell } from "../state/shell";
import { retireChatTabs } from "./chatTabsActions";
import { registerChatTabCommands } from "./chatTabsShortcuts";
import { planRetirement, targetKey, type TabVerdict } from "./chatTabs.logic";
import { isChatTabBusy } from "./chatTabsBusy";
import { registerChatTabProbes } from "./chatTabsProbes";
import { useChatTabsStore } from "./chatTabsStore";
import type { ThreadRouteTarget } from "../threadRoutes";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The navigation opens its conversation in a new chat tab instead of replacing the current one. */
    chatTabNew?: boolean;
  }
}

/**
 * Keeps chat tabs in step with the route and with what exists: the route target becomes the current
 * tab, a draft that was promoted keeps its tab, and conversations that are deleted, archived or on
 * an environment that is gone leave the tab list. Renders nothing; mounted once by the chat layout.
 */
export function ChatTabsSync() {
  const router = useRouter();
  const routeTarget = useThreadRouteTarget();
  const newTab = useLocation({ select: (location) => location.state.chatTabNew === true });
  const routeKey = routeTarget === null ? null : targetKey(routeTarget);
  const synced = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the chat tab keyboard shortcuts with the global dispatcher
  useEffect(() => registerChatTabCommands(router), [router]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives the tab store the busy check and the open-in setting without importing them
  useEffect(
    () =>
      registerChatTabProbes({
        isBusy: isChatTabBusy,
        openMode: () => getClientSettings().chatTabOpenMode,
        requestNewTab: () => {
          const store = useChatTabsStore.getState();
          const current = store.tabs.find((tab) => tab.id === store.activeId);
          store.requestNewTab(current ? targetKey(current.target) : null);
        },
        cancelNewTabRequest: () => useChatTabsStore.getState().cancelNewTabRequest(),
      }),
    [],
  );

  // Keyed by the route's text, not its object, so a re-render alone never counts as a navigation.
  const followRoute = useEffectEvent(() => {
    if (routeTarget === null) return;
    // The first route after a reload joins the restored tabs instead of replacing one of them.
    useChatTabsStore.getState().follow(routeTarget, newTab || !synced.current);
    synced.current = true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the route's conversation in the persisted tab list
  useEffect(
    () => followRoute(),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs when the route or the new-tab flag changes; the effect event reads the rest
    [routeKey, newTab],
  );

  const tabs = useChatTabsStore((state) => state.tabs);
  const shells = useQuietThreadShells();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  // Per tab, in tab order: whether its draft is still live, or the thread it was promoted to.
  const draftStates = useComposerDraftStore(
    useShallow((store) =>
      tabs.map((tab) => {
        if (tab.target.kind !== "draft") return "";
        const { draftId } = tab.target;
        if (store.getDraftSession(draftId) !== null) return "live";
        const redirect = store.getPromotedDraftRedirect(draftId);
        return redirect ? scopedThreadKey(redirect) : "gone";
      }),
    ),
  );
  const seen = useRef(new Set<string>());
  // When each tab that looks gone first did, so a gap that closes by itself retires nothing.
  const doubtSince = useRef(new Map<string, number>());
  const [recheck, setRecheck] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops tabs whose conversation no longer exists and follows promoted drafts
  useEffect(() => {
    const store = useChatTabsStore.getState();
    const byKey = new Map(
      shells.map((shell) => [
        scopedThreadKey({ environmentId: shell.environmentId, threadId: shell.id }),
        shell,
      ]),
    );
    const verdicts = new Map<string, TabVerdict>();
    const targets = new Map<string, ThreadRouteTarget>();
    const judge = (target: ThreadRouteTarget, verdict: TabVerdict) => {
      const key = targetKey(target);
      verdicts.set(key, verdict);
      targets.set(key, target);
    };
    tabs.forEach((tab, index) => {
      if (tab.target.kind === "draft") {
        const state = draftStates[index] ?? "gone";
        if (state === "live") return;
        const redirect = state === "gone" ? null : parseScopedThreadKey(state);
        if (redirect) store.retargetTab(tab.id, { kind: "server", threadRef: redirect });
        else judge(tab.target, "gone");
        return;
      }
      const { threadRef } = tab.target;
      // The environment can drop out of the catalog for a moment while the client reconciles the
      // machine's own backend, so a missing one is doubtful until it stays missing. An empty catalog
      // has found nothing yet (its backend has not answered), which says nothing about any tab.
      if (
        catalog.isReady &&
        catalog.entries.size > 0 &&
        !catalog.entries.has(threadRef.environmentId)
      ) {
        judge(tab.target, "doubtful");
        return;
      }
      const key = scopedThreadKey(threadRef);
      const shell = byKey.get(key);
      if (shell) {
        seen.current.add(key);
        if (shell.deletedAt != null || shell.archivedAt != null) judge(tab.target, "gone");
      } else if (
        seen.current.has(key) &&
        appAtomRegistry.get(environmentShell.stateValueAtom(threadRef.environmentId)).status ===
          "live"
      ) {
        // The shell listed it before and, with the environment live, no longer does: a live list
        // can also be rebuilt in pieces after a reconnect, so this waits too.
        judge(tab.target, "doubtful");
      }
    });
    const plan = planRetirement(doubtSince.current, verdicts, Date.now());
    doubtSince.current = new Map(plan.since);
    if (plan.retire.length > 0) {
      const gone = plan.retire.flatMap((key) => {
        const target = targets.get(key);
        return target ? [target] : [];
      });
      retireChatTabs(router, gone);
    }
    if (plan.recheckIn === null) return;
    const timer = setTimeout(() => setRecheck((n) => n + 1), plan.recheckIn);
    return () => clearTimeout(timer);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `recheck` only re-runs the effect when a doubtful tab's grace is due
  }, [shells, catalog, draftStates, tabs, router, recheck]);

  return null;
}
