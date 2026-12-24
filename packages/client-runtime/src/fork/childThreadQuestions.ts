// fork: questions subagents are waiting on, so their parent chat can answer them.
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { parseThreadKey, threadKey } from "../state/entities.ts";
import type { EnvironmentThreadShell } from "../state/models.ts";
import type { PendingThreadRequests, ThreadPendingUserInput } from "../state/threadRequests.ts";

export interface ChildThreadQuestion {
  readonly thread: ScopedThreadRef;
  readonly title: string;
  readonly request: ThreadPendingUserInput;
}

export function createChildThreadQuestionsAtom(input: {
  readonly childThreadInputsAtom: (
    ref: ScopedThreadRef,
  ) => Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly pendingRequestsAtom: (ref: ScopedThreadRef) => Atom.Atom<PendingThreadRequests | null>;
}) {
  const family = Atom.family((key: string) => {
    let previous: ReadonlyArray<ChildThreadQuestion> = [];
    return Atom.make((get) => {
      const next = get(input.childThreadInputsAtom(parseThreadKey(key))).flatMap((child) => {
        // Only a waiting child needs a detail subscription. A wait the user ends elsewhere, such as
        // a sign-in, also sets this flag but carries no question.
        if (!child.hasPendingUserInput) return [];
        const thread = { environmentId: child.environmentId, threadId: child.id };
        return (get(input.pendingRequestsAtom(thread))?.userInputs ?? []).map((request) => ({
          thread,
          title: child.title,
          request,
        }));
      });
      if (
        next.length === previous.length &&
        next.every((entry, index) => {
          const old = previous[index]!;
          return (
            old.request === entry.request &&
            old.title === entry.title &&
            threadKey(old.thread) === threadKey(entry.thread)
          );
        })
      )
        return previous;
      previous = next;
      return next;
    });
  });
  const empty = Atom.make<ReadonlyArray<ChildThreadQuestion>>([]);
  return (ref: ScopedThreadRef | null) => (ref === null ? empty : family(threadKey(ref)));
}
