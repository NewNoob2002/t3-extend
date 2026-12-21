// fork: background top-right toast notifier for newly detected todos when the user is away from the source thread and board.
import type { EnvironmentId } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { ListTodoIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { toastManager } from "../../components/ui/toast";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { useT } from "../../hooks/useT";
import {
  isThreadPoppedOut,
  isThreadPopoutFocused,
  revealThreadPopout,
} from "../../threadPopoutStore";
import { chatTabPickNav } from "../chatTabsOpenMode";
import { useConnectedBoardSuggestionSnapshots, type ScopedBoardSuggestion } from "./boardStore";
import { useForkBoardSuggestionActions } from "./useForkBoardSuggestionActions";

type ToastId = ReturnType<typeof toastManager.add>;
type ToastOptions = Parameters<typeof toastManager.add>[0];

function suggestionEntryKey(entry: ScopedBoardSuggestion): string {
  return `${entry.hostEnvironmentId}:${entry.suggestion.id}`;
}

function sourceThreadKey(entry: ScopedBoardSuggestion): string {
  return `${entry.suggestion.sourceEnvironmentId}:${entry.suggestion.sourceThreadId}`;
}

export function ForkBoardSuggestionNotifier() {
  const t = useT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { shownTarget } = useShownThreadRouteTarget();
  const hostSnapshots = useConnectedBoardSuggestionSnapshots();
  const { canOperate, acceptMany, dismissMany } = useForkBoardSuggestionActions();

  const initializedHostsRef = useRef<Set<EnvironmentId>>(new Set());
  const seenSuggestionKeysRef = useRef<Set<string>>(new Set());
  const openToastByThreadRef = useRef<Map<string, { toastId: ToastId; signature: string }>>(
    new Map(),
  );
  const latestRef = useRef({ acceptMany, dismissMany, navigate, t });

  const activeThreadRef = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const activeThreadKey =
    activeThreadRef !== null
      ? `${activeThreadRef.environmentId}:${activeThreadRef.threadId}`
      : null;
  const onBoardPage = pathname === "/board" || pathname === "/board/";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives imperative toastManager notifications when background todo suggestions arrive, update, or clear
  useEffect(() => {
    latestRef.current = { acceptMany, dismissMany, navigate, t };

    const closeThreadToast = (key: string) => {
      const existing = openToastByThreadRef.current.get(key);
      if (!existing) return;
      toastManager.close(existing.toastId);
      openToastByThreadRef.current.delete(key);
    };

    if (onBoardPage) {
      for (const key of openToastByThreadRef.current.keys()) {
        closeThreadToast(key);
      }
    } else if (activeThreadKey !== null) {
      closeThreadToast(activeThreadKey);
    }

    const pendingByThread = new Map<string, Array<ScopedBoardSuggestion>>();
    const threadsWithNewSuggestions = new Set<string>();
    const connectedIds = new Set(hostSnapshots.map((host) => host.environmentId));

    for (const hostId of initializedHostsRef.current) {
      if (!connectedIds.has(hostId)) {
        initializedHostsRef.current.delete(hostId);
      }
    }

    for (const host of hostSnapshots) {
      if (!host.loaded) continue;

      for (const entry of host.pendingSuggestions) {
        const tKey = sourceThreadKey(entry);
        const list = pendingByThread.get(tKey);
        if (list) list.push(entry);
        else pendingByThread.set(tKey, [entry]);
      }

      if (!initializedHostsRef.current.has(host.environmentId)) {
        initializedHostsRef.current.add(host.environmentId);
        for (const entry of host.pendingSuggestions) {
          seenSuggestionKeysRef.current.add(suggestionEntryKey(entry));
        }
        continue;
      }

      for (const entry of host.pendingSuggestions) {
        const key = suggestionEntryKey(entry);
        if (seenSuggestionKeysRef.current.has(key)) continue;
        seenSuggestionKeysRef.current.add(key);
        threadsWithNewSuggestions.add(sourceThreadKey(entry));
      }
    }

    const buildToastOptions = (
      tKey: string,
      entries: ReadonlyArray<ScopedBoardSuggestion>,
      resolveToastId: () => ToastId | null,
    ): ToastOptions => {
      const translate = latestRef.current.t;
      const first = entries[0]!;
      const isSingle = entries.length === 1;
      const threadRef = {
        environmentId: first.suggestion.sourceEnvironmentId,
        threadId: first.suggestion.sourceThreadId,
      };
      const description = first.suggestion.sourceThreadTitle
        ? `${first.suggestion.sourceThreadTitle} · ${first.suggestion.title}`
        : first.suggestion.title;

      const closeSelf = () => {
        const toastId = resolveToastId();
        if (toastId !== null) toastManager.close(toastId);
      };

      return {
        type: "warning",
        timeout: 12_000,
        title: isSingle
          ? translate("Detected 1 todo")
          : translate("Detected {count} todos", { count: entries.length }),
        description,
        onRemove: () => {
          const current = openToastByThreadRef.current.get(tKey);
          const toastId = resolveToastId();
          if (current && (toastId === null || current.toastId === toastId)) {
            openToastByThreadRef.current.delete(tKey);
          }
        },
        data: {
          hideCopyButton: true,
          leadingIcon: <ListTodoIcon aria-hidden className="size-4 text-warning-foreground" />,
          actionLayout: "stacked-end",
          expandableDescriptionTrigger: entries.length > 1 || Boolean(first.suggestion.description),
          expandableLabels: {
            expand: translate("View details"),
            collapse: translate("Hide", undefined, "board"),
          },
          expandableContent: (
            <ul className="flex flex-col gap-1.5 text-xs">
              {entries.map((entry) => (
                <li
                  key={suggestionEntryKey(entry)}
                  className="rounded-md bg-muted/40 px-2 py-1.5 text-left"
                >
                  <div className="font-medium text-foreground">{entry.suggestion.title}</div>
                  {entry.suggestion.description ? (
                    <div className="mt-0.5 line-clamp-2 text-2xs text-muted-foreground">
                      {entry.suggestion.description}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ),
          additionalActions: [
            {
              id: "open-thread",
              props: {
                children: translate("Open thread"),
                onClick: () => {
                  closeSelf();
                  if (revealThreadPopout(threadRef)) return;
                  void latestRef.current.navigate({
                    to: "/$environmentId/$threadId",
                    params: {
                      environmentId: threadRef.environmentId,
                      threadId: threadRef.threadId,
                    },
                    ...chatTabPickNav(),
                  });
                },
              },
            },
          ],
          ...(canOperate
            ? {
                secondaryActionProps: {
                  children: isSingle ? translate("Dismiss") : translate("Dismiss all"),
                  onClick: () => {
                    closeSelf();
                    void latestRef.current.dismissMany(entries);
                  },
                },
              }
            : {}),
        },
        ...(canOperate
          ? {
              actionProps: {
                children: isSingle ? translate("Add to Todo") : translate("Add all"),
                onClick: () => {
                  closeSelf();
                  void latestRef.current.acceptMany(entries);
                },
              },
            }
          : {}),
      };
    };

    // Update or close any already-open toasts as suggestions change on other surfaces.
    for (const [tKey, tracked] of openToastByThreadRef.current) {
      const entries = pendingByThread.get(tKey);
      if (!entries || entries.length === 0) {
        closeThreadToast(tKey);
        continue;
      }
      const signature = entries.map(suggestionEntryKey).join("|");
      if (signature !== tracked.signature) {
        tracked.signature = signature;
        toastManager.update(
          tracked.toastId,
          buildToastOptions(tKey, entries, () => tracked.toastId),
        );
      }
    }

    if (threadsWithNewSuggestions.size === 0) return;
    if (document.visibilityState !== "visible") return;

    for (const tKey of threadsWithNewSuggestions) {
      const entries = pendingByThread.get(tKey);
      const first = entries?.[0];
      if (!entries || !first) continue;

      const threadRef = {
        environmentId: first.suggestion.sourceEnvironmentId,
        threadId: first.suggestion.sourceThreadId,
      };
      // Suppress when the user is already viewing the source thread (in-chat banner handles it) or /board.
      if (onBoardPage) continue;
      if (isThreadPopoutFocused(threadRef)) continue;
      if (activeThreadKey === tKey && !isThreadPoppedOut(threadRef)) continue;

      const signature = entries.map(suggestionEntryKey).join("|");
      const existing = openToastByThreadRef.current.get(tKey);
      if (existing) {
        existing.signature = signature;
        toastManager.update(
          existing.toastId,
          buildToastOptions(tKey, entries, () => existing.toastId),
        );
        continue;
      }

      let createdToastId: ToastId | null = null;
      createdToastId = toastManager.add(buildToastOptions(tKey, entries, () => createdToastId));
      openToastByThreadRef.current.set(tKey, { toastId: createdToastId, signature });
    }
  }, [
    acceptMany,
    activeThreadKey,
    canOperate,
    dismissMany,
    hostSnapshots,
    navigate,
    onBoardPage,
    t,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes imperative toastManager notifications owned by this notifier on unmount
  useEffect(() => {
    const openMap = openToastByThreadRef.current;
    return () => {
      for (const { toastId } of openMap.values()) {
        toastManager.close(toastId);
      }
      openMap.clear();
    };
  }, []);

  return null;
}
