// fork: answers a subagent's question from its parent chat, beside ChildThreadApprovals.
import { useAtomValue } from "@effect/atom-react";
import type { ChildThreadQuestion } from "@t3tools/client-runtime/fork/childThreadQuestions";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";

import { PendingUserInputCard } from "../features/thread/RequestCards.tsx";
import { useMessages } from "../i18n/messages.ts";
import { useEnvironmentScope } from "../state/server.ts";
import { childThreadQuestionsAtom } from "../state/threads.ts";
import { useTheme } from "../ui/theme.ts";

function ChildQuestion(props: { readonly entry: ChildThreadQuestion }) {
  const theme = useTheme();
  const m = useMessages();
  const { entry } = props;
  const canOperate = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  return (
    <View layout={{ gap: 6 }}>
      <Text fontSize={13} fontWeight="bold" color={theme.foreground} layout={{ paddingLeft: 4 }}>
        {m(msg`Question from ${{ title: entry.title }}`)}
      </Text>
      <PendingUserInputCard
        threadRef={entry.thread}
        request={entry.request}
        canOperate={canOperate}
        onStop={null}
        composerShowsStop={false}
      />
    </View>
  );
}

export function ChildThreadQuestions(props: { readonly threadRef: ScopedThreadRef }) {
  const questions = useAtomValue(childThreadQuestionsAtom(props.threadRef));
  if (questions.length === 0) return null;
  if (questions.length === 1) return <ChildQuestion entry={questions[0]!} />;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      isNestedScrollingEnabled
      layout={{ maxHeight: 360 }}
    >
      <ScrollViewContent layout={{ gap: 10 }}>
        {questions.map((entry) => (
          <ChildQuestion
            key={`${entry.thread.environmentId}:${entry.thread.threadId}:${entry.request.requestId}`}
            entry={entry}
          />
        ))}
      </ScrollViewContent>
    </ScrollView>
  );
}
