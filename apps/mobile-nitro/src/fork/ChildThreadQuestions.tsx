// fork: answers a subagent's question from its parent chat, beside ChildThreadApprovals.
import { useAtomValue } from "@effect/atom-react";
import type { ChildThreadQuestion } from "@t3tools/client-runtime/fork/childThreadQuestions";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { PendingUserInputCard } from "../features/thread/RequestCards.tsx";
import { useMessages } from "../i18n/messages.ts";
import { useEnvironmentScope } from "../state/server.ts";
import { childThreadQuestionsAtom } from "../state/threads.ts";
import { Button } from "../ui/Button.tsx";
import { useTheme } from "../ui/theme.ts";

function questionKey(entry: ChildThreadQuestion): string {
  return `${entry.thread.environmentId}:${entry.thread.threadId}:${entry.request.requestId}`;
}

function ChildQuestion(props: {
  readonly entry: ChildThreadQuestion;
  readonly position: number;
  readonly count: number;
  readonly onNext: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { entry } = props;
  const canOperate = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  return (
    <PendingUserInputCard
      threadRef={entry.thread}
      request={entry.request}
      canOperate={canOperate}
      onStop={null}
      composerShowsStop={false}
      heading={
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            fontSize={13}
            fontWeight="bold"
            color={theme.foreground}
            numberOfLines={1}
            layout={{ flex: 1 }}
          >
            {m(msg`Question from ${{ title: entry.title }}`)}
          </Text>
          {props.count > 1 ? (
            <>
              <Text fontSize={13} color={theme.muted}>
                {`${props.position}/${props.count}`}
              </Text>
              <Button label={m(msg("Next"))} tone="text" onPress={props.onNext} />
            </>
          ) : null}
        </View>
      }
    />
  );
}

/** One question at a time; drafts live in an atom, so switching keeps a half-written answer. */
export function ChildThreadQuestions(props: { readonly threadRef: ScopedThreadRef }) {
  const questions = useAtomValue(childThreadQuestionsAtom(props.threadRef));
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const index = Math.max(
    0,
    questions.findIndex((entry) => questionKey(entry) === selectedKey),
  );
  const active = questions[index];
  if (active === undefined) return null;
  return (
    <ChildQuestion
      key={questionKey(active)}
      entry={active}
      position={index + 1}
      count={questions.length}
      onNext={() => setSelectedKey(questionKey(questions[(index + 1) % questions.length]!))}
    />
  );
}
