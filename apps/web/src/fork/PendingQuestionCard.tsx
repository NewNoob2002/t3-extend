// fork: a compact card that answers a waiting question outside its own thread's composer.
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  seedUserInputDraftAnswers,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useT } from "../hooks/useT";

const hasDescription = (option: ThreadPendingUserInput["questions"][number]["options"][number]) =>
  Boolean(option.description) && option.description !== option.label;

export function PendingQuestionCard({
  userInput,
  canRespond,
  isResponding,
  onSubmit,
}: {
  readonly userInput: ThreadPendingUserInput;
  readonly canRespond: boolean;
  readonly isResponding: boolean;
  readonly onSubmit: (answers: Record<string, PendingUserInputAnswer>) => Promise<void>;
}) {
  const t = useT();
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>(() =>
    seedUserInputDraftAnswers(userInput.questions, {}),
  );

  const seededDrafts = seedUserInputDraftAnswers(userInput.questions, drafts);
  const resolvedAnswers = buildPendingUserInputAnswers(userInput.questions, seededDrafts);
  const canSubmit = canRespond && !isResponding && resolvedAnswers !== null;

  const handleSubmit = () => {
    if (!canSubmit || resolvedAnswers === null) return;
    void onSubmit(resolvedAnswers);
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-md border border-border/70 bg-background/90 p-2.5 text-xs">
      {userInput.questions.map((question) => {
        const draft = seededDrafts[question.id];
        return (
          <div key={question.id} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <p className="font-medium text-foreground">{question.question}</p>
              {question.required === false ? (
                <span className="text-3xs text-muted-foreground">({t("Optional")})</span>
              ) : null}
              {question.multiSelect ? (
                <span className="text-3xs text-muted-foreground">· {t("Select one or more")}</span>
              ) : null}
            </div>
            {question.options.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {question.options.map((option) => {
                  const optionValue = option.value ?? option.label;
                  const selected = isPendingUserInputOptionSelected(question, draft, optionValue);
                  return (
                    <Button
                      key={optionValue}
                      size="xs"
                      variant={selected ? "default" : "outline"}
                      disabled={!canRespond || isResponding}
                      onClick={() =>
                        setDrafts((current) => ({
                          ...current,
                          [question.id]: togglePendingUserInputOptionSelection(
                            question,
                            seedUserInputDraftAnswers(userInput.questions, current)[question.id],
                            optionValue,
                          ),
                        }))
                      }
                    >
                      {option.label}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            {question.options.some(hasDescription) ? (
              <ul className="flex flex-col gap-0.5 text-muted-foreground">
                {question.options.filter(hasDescription).map((option) => (
                  <li key={option.value ?? option.label}>
                    <span className="font-medium">{option.label}</span>: {option.description}
                  </li>
                ))}
              </ul>
            ) : null}
            {question.allowCustomAnswer !== false ? (
              <Input
                size="sm"
                value={draft?.customAnswer ?? ""}
                disabled={!canRespond || isResponding}
                placeholder={t("Type your answer…")}
                onChange={(event) => {
                  const nextText = event.target.value;
                  setDrafts((current) => ({
                    ...current,
                    [question.id]: setPendingUserInputCustomAnswer(
                      question,
                      seedUserInputDraftAnswers(userInput.questions, current)[question.id],
                      nextText,
                    ),
                  }));
                }}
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
