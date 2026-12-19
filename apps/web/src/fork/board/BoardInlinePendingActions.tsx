// fork: inline approval and user-input response panel mounted only while a task detail drawer is open.
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useState } from "react";

import { ApprovalText } from "../../components/chat/ApprovalText";
import { ComposerPendingApprovalActions } from "../../components/chat/ComposerPendingApprovalActions";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import {
  derivePendingApprovals,
  derivePendingUserInputs,
  type PendingUserInput,
} from "../../session-logic";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

interface BoardInlinePendingActionsProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly hostLabel: string;
}

export function BoardInlinePendingActions({
  environmentId,
  threadId,
  hostLabel,
}: BoardInlinePendingActionsProps) {
  const t = useT();
  const canRespond = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const threadState = useEnvironmentThread(environmentId, threadId);
  const respondApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });

  const [respondingIds, setRespondingIds] = useState<ReadonlyArray<RuntimeRequestId>>([]);
  const [error, setError] = useState<string | null>(null);

  const projection = Option.getOrNull(threadState.data);
  if (projection === null) {
    return (
      <div className="rounded-lg border border-warning/25 bg-warning/5 px-3 py-2.5 text-xs text-muted-foreground">
        {t("Loading thread details…")}
      </div>
    );
  }

  const pendingRequests = derivePendingThreadRequests(projection);
  const pendingApprovals = derivePendingApprovals(pendingRequests.approvals);
  const pendingUserInputs = derivePendingUserInputs(pendingRequests.userInputs);

  if (pendingApprovals.length === 0 && pendingUserInputs.length === 0) {
    return null;
  }

  const handleApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => {
    if (!canRespond || respondingIds.includes(requestId)) return;
    setError(null);
    setRespondingIds((existing) => [...existing, requestId]);
    const result = await respondApproval({
      environmentId,
      input: { threadId, requestId, decision },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : String(failure));
    } else if (result._tag === "Success") {
      toastManager.add({ type: "success", title: t("Approval submitted") });
    }
    setRespondingIds((existing) => existing.filter((id) => id !== requestId));
    return result;
  };

  const handleUserInputSubmit = async (
    requestId: RuntimeRequestId,
    answers: Record<string, unknown>,
  ) => {
    if (!canRespond || respondingIds.includes(requestId)) return;
    setError(null);
    setRespondingIds((existing) => [...existing, requestId]);
    const result = await respondUserInput({
      environmentId,
      input: { threadId, requestId, answers },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : String(failure));
    } else if (result._tag === "Success") {
      toastManager.add({ type: "success", title: t("Answer submitted") });
    }
    setRespondingIds((existing) => existing.filter((id) => id !== requestId));
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-warning/30 bg-warning/5 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-warning">
          <span className="size-1.5 rounded-full bg-warning" />
          {t("Pending human action")}
        </span>
        <span className="font-mono text-2xs text-muted-foreground">{hostLabel}</span>
      </div>
      <p className="text-2xs text-muted-foreground">
        {t("Respond directly here without leaving the board.")}
      </p>

      {pendingApprovals.map((approval) => (
        <div
          key={approval.requestId}
          className="flex flex-col gap-2 rounded-md border border-border/70 bg-background/90 p-2.5 text-xs"
        >
          <ApprovalText text={approval.detail || approval.requestKind} />
          {approval.reason ? (
            <p className="text-2xs text-muted-foreground">{approval.reason}</p>
          ) : null}
          {approval.responseCapability !== "live" ? (
            <p className="text-2xs text-warning">
              {t("Provider process is no longer live. Open the thread to continue.")}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            <ComposerPendingApprovalActions
              requestId={approval.requestId}
              isResponding={respondingIds.includes(approval.requestId)}
              canRespond={approval.responseCapability === "live"}
              disabled={!canRespond}
              options={approval.options}
              onRespondToApproval={handleApproval}
            />
          </div>
        </div>
      ))}

      {pendingUserInputs.map((userInput) => (
        <InlineUserInputCard
          key={userInput.requestId}
          userInput={userInput}
          canRespond={canRespond && userInput.responseCapability !== "not_resumable"}
          isResponding={respondingIds.includes(userInput.requestId)}
          onSubmit={(answers) => handleUserInputSubmit(userInput.requestId, answers)}
        />
      ))}

      {error !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function InlineUserInputCard({
  userInput,
  canRespond,
  isResponding,
  onSubmit,
}: {
  readonly userInput: PendingUserInput;
  readonly canRespond: boolean;
  readonly isResponding: boolean;
  readonly onSubmit: (answers: Record<string, unknown>) => Promise<void>;
}) {
  const t = useT();
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const updateAnswer = (questionId: string, value: string) => {
    setDrafts((current) => ({ ...current, [questionId]: value }));
  };

  const canSubmit =
    canRespond &&
    !isResponding &&
    userInput.questions.every((question) => (drafts[question.id] ?? "").trim().length > 0);

  const handleSubmit = () => {
    if (!canSubmit) return;
    const answers: Record<string, unknown> = {};
    for (const question of userInput.questions) {
      answers[question.id] = (drafts[question.id] ?? "").trim();
    }
    void onSubmit(answers);
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-md border border-border/70 bg-background/90 p-2.5 text-xs">
      {userInput.questions.map((question) => {
        const currentValue = drafts[question.id] ?? "";
        return (
          <div key={question.id} className="flex flex-col gap-1.5">
            <p className="font-medium text-foreground">{question.question}</p>
            {question.options.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {question.options.map((option) => {
                  const selected = currentValue === option.label;
                  return (
                    <Button
                      key={option.label}
                      size="xs"
                      variant={selected ? "default" : "outline"}
                      disabled={!canRespond || isResponding}
                      onClick={() => updateAnswer(question.id, option.label)}
                    >
                      {option.label}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            {question.allowCustomAnswer !== false ? (
              <Input
                size="sm"
                value={currentValue}
                disabled={!canRespond || isResponding}
                placeholder={t("Type your answer…")}
                onChange={(event) => updateAnswer(question.id, event.target.value)}
              />
            ) : null}
          </div>
        );
      })}
      <div className="flex justify-end">
        <Button size="xs" disabled={!canSubmit} onClick={handleSubmit}>
          {t("Submit answer")}
        </Button>
      </div>
    </div>
  );
}
