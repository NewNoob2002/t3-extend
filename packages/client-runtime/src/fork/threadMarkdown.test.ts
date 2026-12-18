// fork: guard the boundary between private runtime data and a file shared outside the app.
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  EnvironmentRequestInvalidError,
  MessageId,
  type OrchestrationV2ThreadTranscript,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import { translatorFor } from "../i18n/index.ts";
import { v2MessageRow, v2Now, v2ThreadId } from "../state/orchestrationV2TestFixtures.ts";
import { exportThreadMarkdown, threadMarkdown } from "./threadMarkdown.ts";

const t = translatorFor("en");
const first = v2MessageRow("Earlier message\n~~~ts\nconst x = 1;", 1);
function row(ordinal: number) {
  const entry = v2MessageRow("item-" + ordinal, ordinal);
  if (entry.item.type !== "user_message") throw new Error("Expected a message fixture");
  return { ...entry, position: ordinal - 1, item: entry.item };
}
const work = row(2);
const tool = row(3);
const reasoning = row(4);
const reply = row(5);
const transcript: OrchestrationV2ThreadTranscript = {
  threadId: v2ThreadId,
  title: "../CON\n?token=private-title " + "会".repeat(100),
  updatedAt: v2Now,
  items: [
    { ...first, visibility: "inherited" },
    {
      ...work,
      item: {
        ...work.item,
        type: "command_execution",
        input: "echo test\r\n````\r\nAPI_KEY='private key'\n--token private-token",
        output: "private output",
      },
    },
    {
      ...tool,
      item: {
        ...tool.item,
        type: "dynamic_tool",
        toolName: "read_file",
        input: { path: "private input" },
        output: { body: "private result" },
      },
    },
    {
      ...reasoning,
      item: { ...reasoning.item, type: "reasoning", text: "private reasoning", streaming: false },
    },
    {
      ...reply,
      item: {
        ...reply.item,
        type: "assistant_message",
        messageId: MessageId.make("last"),
        text: "Final answer\nAuthorization: Bearer private-value\n[report](/api/assets/private-token/report.pdf)",
        streaming: false,
      },
    },
  ],
};

it("keeps inherited messages and closes an unfinished fence before the next role, with work opt-in", () => {
  const file = threadMarkdown(transcript, false, t)!;
  expect(file.name).toMatch(/^thread-CON-token-redacted-会+\.md$/);
  expect(new TextEncoder().encode(file.name).length).toBeLessThan(255);
  expect(file.contents).toContain("Earlier message\n~~~ts\nconst x = 1;\n~~~\n\n## Agent");
  expect(file.contents).toContain("Final answer");
  expect(file.contents).not.toMatch(/private|echo test|Work log|read_file/);

  const log = threadMarkdown(transcript, true, t)!.contents;
  expect(log).toContain("`````\necho test\n````\nAPI_KEY=[redacted]\n--token [redacted]\n`````");
  expect(log.indexOf("read_file")).toBeGreaterThan(log.indexOf("Earlier message"));
  expect(log.indexOf("read_file")).toBeLessThan(log.indexOf("Final answer"));
  expect(log).not.toContain("private");
});

it("never hands a cancelled or oversized transcript to the platform", async () => {
  const controller = new AbortController();
  const options = {
    thread: { environmentId: EnvironmentId.make("remote"), threadId: v2ThreadId },
    signal: controller.signal,
    includeWork: false,
    t,
    save: async () => {
      throw new Error("unexpected save");
    },
  };
  const error = new EnvironmentRequestInvalidError({
    code: "invalid_request",
    reason: "thread_transcript_too_large",
    traceId: "trace",
  });
  const tooLarge = await exportThreadMarkdown({
    ...options,
    load: async () => AsyncResult.failure(Cause.fail(error)),
  });
  expect(tooLarge).toContain("size limit");

  const cancelled = await exportThreadMarkdown({
    ...options,
    load: async () => {
      controller.abort();
      return AsyncResult.success(transcript);
    },
  });
  expect(cancelled).toBeNull();
});
