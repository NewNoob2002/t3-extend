import {
  EnvironmentId,
  RuntimeRequestId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { threadKey } from "../state/entities.ts";
import { presentThreadShell } from "../state/models.ts";
import { v2ThreadShell } from "../state/orchestrationV2TestFixtures.ts";
import type { PendingThreadRequests } from "../state/threadRequests.ts";
import { createChildThreadQuestionsAtom } from "./childThreadQuestions.ts";

it("loads only waiting children and keeps each question's own thread", () => {
  const environmentId = EnvironmentId.make("remote");
  const child = (id: string, hasPendingUserInput: boolean) => ({
    ...presentThreadShell(environmentId, v2ThreadShell),
    id: ThreadId.make(id),
    title: id,
    hasPendingUserInput,
  });
  // "sign-in" waits on the user without asking a question.
  const children = Atom.make([child("asks", true), child("sign-in", true), child("busy", false)]);
  const readDetails = vi.fn((ref: ScopedThreadRef) => details(threadKey(ref)));
  const details = Atom.family((key: string) =>
    Atom.make<PendingThreadRequests | null>({
      approvals: [],
      userInputs: key.includes("asks")
        ? [
            {
              requestId: RuntimeRequestId.make("question"),
              createdAt: "2026-12-24T00:00:00Z",
              responseCapability: "live",
              dismissible: false,
              questions: [],
            },
          ]
        : [],
    }),
  );
  const questionsAtom = createChildThreadQuestionsAtom({
    childThreadInputsAtom: () => children,
    pendingRequestsAtom: readDetails,
  })({ environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("parent") });
  const registry = AtomRegistry.make();
  const unmount = registry.mount(questionsAtom);

  expect(registry.get(questionsAtom).map((entry) => entry.thread)).toEqual([
    { environmentId, threadId: ThreadId.make("asks") },
  ]);
  expect(readDetails.mock.calls.map(([ref]) => ref.threadId)).not.toContain("busy");
  unmount();
  registry.dispose();
});
