// fork: answers a subagent's question from its parent chat, beside ChildThreadApprovals.
import { useAtomValue } from "@effect/atom-react";
import type { ChildThreadQuestion } from "@t3tools/client-runtime/fork/childThreadQuestions";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { useEnvironmentScope } from "../state/session";
import { childThreadQuestionsAtom, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { PendingQuestionCard } from "./PendingQuestionCard";

function ChildQuestion({ entry }: { entry: ChildThreadQuestion }) {
  const gt = useGT();
  const { request, thread } = entry;
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resumable = request.responseCapability !== "not_resumable";

  const send = async (run: () => ReturnType<typeof respond> | ReturnType<typeof dismiss>) => {
    if (!canOperate || responding) return;
    setResponding(true);
    setError(null);
    const result = await run();
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt`Failed to submit the answer.`);
    }
    setResponding(false);
  };
  const target = { threadId: thread.threadId, requestId: request.requestId };

  return (
    <section
      aria-label={gt`Question from ${{ title: entry.title }}`}
      className="rounded-lg border border-border bg-background p-3 text-xs"
    >
      <p className="mb-2 font-medium">
        <T>
          Question from <Var>{entry.title}</Var>
        </T>
      </p>
      <PendingQuestionCard
        userInput={request}
        canRespond={canOperate && resumable}
        isResponding={responding}
        onSubmit={(answers) =>
          send(() =>
            respond({ environmentId: thread.environmentId, input: { ...target, answers } }),
          )
        }
      />
      {resumable ? null : (
        <p className="mt-2 text-warning">
          <T>Provider process is gone. Interrupt or restart the child thread to respond.</T>
        </p>
      )}
      {request.dismissible ? (
        <div className="mt-2 flex justify-end">
          <Button
            size="xs"
            variant="ghost"
            disabled={!canOperate || responding}
            onClick={() =>
              void send(() => dismiss({ environmentId: thread.environmentId, input: target }))
            }
          >
            <T>Dismiss without answering</T>
          </Button>
        </div>
      ) : null}
      {error !== null ? (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

export function ChildThreadQuestions({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const questions = useAtomValue(childThreadQuestionsAtom(threadRef));
  if (questions.length === 0) return null;
  return (
    <div className="mb-2 flex max-h-80 flex-col gap-2 overflow-auto">
      {questions.map((entry) => (
        <ChildQuestion
          key={JSON.stringify([
            entry.thread.environmentId,
            entry.thread.threadId,
            entry.request.requestId,
          ])}
          entry={entry}
        />
      ))}
    </div>
  );
}
