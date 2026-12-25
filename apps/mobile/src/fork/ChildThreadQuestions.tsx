// fork: answers a subagent's question from its parent chat, beside ChildThreadApprovals.
import { useAtomValue } from "@effect/atom-react";
import type { ChildThreadQuestion } from "@t3tools/client-runtime/fork/childThreadQuestions";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { seedUserInputDraftAnswers } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { useAnimatedStyle, type DerivedValue } from "react-native-reanimated";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListSection } from "../components/ui/ListSection";
import { useEnvironmentScope } from "../state/session";
import {
  childThreadApprovalsAtom,
  childThreadQuestionsAtom,
  threadEnvironment,
} from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";

function questionKey(entry: ChildThreadQuestion): string {
  return JSON.stringify([
    entry.thread.environmentId,
    entry.thread.threadId,
    entry.request.requestId,
  ]);
}

function ChildQuestion({
  entry,
  active,
  position,
  count,
  onNext,
}: {
  entry: ChildThreadQuestion;
  active: boolean;
  position: number;
  count: number;
  onNext: () => void;
}) {
  const gt = useGT();
  const { request, thread } = entry;
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const [edits, setEdits] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resumable = request.responseCapability !== "not_resumable";
  const disabled = !canOperate || !resumable || responding;
  const drafts = seedUserInputDraftAnswers(request.questions, edits);
  const answers = buildPendingUserInputAnswers(request.questions, drafts);
  const target = { threadId: thread.threadId, requestId: request.requestId };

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

  // Stays mounted while another question shows, so switching keeps a half-written answer.
  if (!active) return null;
  return (
    <View className="mx-3.5 my-2 shrink gap-2">
      <View className="shrink gap-3 rounded-[20px] border border-border bg-card-alt p-4">
        <View className="flex-row items-center gap-2">
          <AppText numberOfLines={1} className="flex-1 font-t3-bold text-sm text-foreground">
            <T>
              Question from <Var>{entry.title}</Var>
            </T>
          </AppText>
          {count > 1 ? (
            <>
              <AppText className="font-sans text-sm text-foreground-muted">
                {`${position}/${count}`}
              </AppText>
              <Button label={gt`Next`} tone="text" onPress={onNext} />
            </>
          ) : null}
        </View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          style={{ flexGrow: 0, flexShrink: 1 }}
          contentContainerStyle={{ gap: 12 }}
        >
          {request.questions.map((question) => {
            const draft = drafts[question.id];
            return (
              <View key={question.id} className="gap-2">
                <AppText className="font-t3-medium text-base text-foreground">
                  {question.question}
                </AppText>
                {question.multiSelect ? (
                  <AppText className="font-sans text-xs text-foreground-muted">
                    <T>Select all that apply</T>
                  </AppText>
                ) : null}
                {question.options.length > 0 ? (
                  <ListSection>
                    {question.options.map((option, index) => {
                      const value = option.value ?? option.label.trim();
                      const selected = isPendingUserInputOptionSelected(question, draft, value);
                      return (
                        <Pressable
                          key={value}
                          accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                          accessibilityState={{ checked: selected, disabled }}
                          disabled={disabled}
                          className={
                            index === 0
                              ? "min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-subtle"
                              : "min-h-14 flex-row items-center gap-3 border-t border-border-subtle px-4 py-3 active:bg-subtle"
                          }
                          onPress={() =>
                            setEdits((current) => ({
                              ...current,
                              [question.id]: togglePendingUserInputOptionSelection(
                                question,
                                seedUserInputDraftAnswers(request.questions, current)[question.id],
                                value,
                              ),
                            }))
                          }
                        >
                          <View className="min-w-0 flex-1">
                            <AppText className="font-sans text-base text-foreground">
                              {option.label}
                            </AppText>
                            {option.description && option.description !== option.label ? (
                              <AppText className="font-sans text-sm text-foreground-muted">
                                {option.description}
                              </AppText>
                            ) : null}
                          </View>
                          {selected ? (
                            <SymbolView
                              name="checkmark"
                              size={18}
                              tintColorClassName="accent-primary-text"
                            />
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </ListSection>
                ) : null}
                {question.allowCustomAnswer === false ? null : (
                  <AppTextInput
                    accessibilityLabel={question.question}
                    value={draft?.customAnswer ?? ""}
                    editable={!disabled}
                    multiline
                    placeholder={gt`Or type a custom answer`}
                    onChangeText={(text) =>
                      setEdits((current) => ({
                        ...current,
                        [question.id]: setPendingUserInputCustomAnswer(
                          question,
                          seedUserInputDraftAnswers(request.questions, current)[question.id],
                          text,
                        ),
                      }))
                    }
                  />
                )}
              </View>
            );
          })}
        </ScrollView>
        {resumable ? null : (
          <AppText className="font-sans text-sm text-foreground-muted">
            <T>
              The provider process for this request is no longer available. Interrupt or restart the
              run to continue.
            </T>
          </AppText>
        )}
        <Button
          label={gt`Submit answers`}
          fullWidth
          tone={answers ? "primary" : "secondary"}
          disabled={disabled || answers === null}
          onPress={() => {
            if (answers === null) return;
            void send(() =>
              respond({ environmentId: thread.environmentId, input: { ...target, answers } }),
            );
          }}
        />
        {request.dismissible ? (
          <Button
            label={gt`Dismiss without answering`}
            tone="text"
            disabled={!canOperate || responding}
            onPress={() =>
              void send(() => dismiss({ environmentId: thread.environmentId, input: target }))
            }
          />
        ) : null}
      </View>
      {error !== null ? (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="font-sans text-sm text-danger-foreground"
        >
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

export function ChildThreadQuestions({
  threadRef,
  maxHeight,
  keyboardOpen,
}: {
  threadRef: ScopedThreadRef | null;
  maxHeight: DerivedValue<number>;
  keyboardOpen: DerivedValue<boolean>;
}) {
  const questions = useAtomValue(childThreadQuestionsAtom(threadRef));
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // ChildThreadApprovals hides itself while the keyboard is open, leaving all the room here.
  const besideApproval = useAtomValue(childThreadApprovalsAtom(threadRef)).length > 0;
  const heightStyle = useAnimatedStyle(() => ({
    maxHeight:
      besideApproval && !keyboardOpen.value ? maxHeight.value / 2 : Math.min(420, maxHeight.value),
  }));
  if (questions.length === 0) return null;
  const activeIndex = Math.max(
    0,
    questions.findIndex((entry) => questionKey(entry) === selectedKey),
  );
  const next = questions[(activeIndex + 1) % questions.length]!;
  return (
    <Animated.View style={heightStyle} className="overflow-hidden">
      {questions.map((entry, index) => (
        <ChildQuestion
          key={questionKey(entry)}
          entry={entry}
          active={index === activeIndex}
          position={index + 1}
          count={questions.length}
          onNext={() => setSelectedKey(questionKey(next))}
        />
      ))}
    </Animated.View>
  );
}
