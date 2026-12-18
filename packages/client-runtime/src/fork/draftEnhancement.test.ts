// fork: a late result, a second tap or a pending native keystroke must never overwrite a draft.
import { expect, it, vi } from "vite-plus/test";
import { canEnhanceDraft, createDraftEnhancement } from "./draftEnhancement.ts";

it("only replaces a matching draft once, with exact whitespace restored on undo", async () => {
  const edit = createDraftEnhancement();
  const write = vi.fn();
  const original = "  fix it\n";
  await edit.start(original, async () => "Fix it.");
  const preview = edit.snapshot();
  expect(preview).toEqual({ phase: "preview", original, revised: "Fix it." });
  edit.replace(preview, original, write);
  edit.replace(preview, original, write);
  edit.replace(edit.snapshot(), "Fix it.", write);
  expect(write.mock.calls).toEqual([["Fix it."], [original]]);
});

it("rejects concurrent edits both when applying and undoing", async () => {
  const edit = createDraftEnhancement();
  const write = vi.fn();
  await edit.start("draft", async () => "proposal");
  edit.replace(edit.snapshot(), "newer", write);
  expect(write).not.toHaveBeenCalled();
  await edit.start("draft", async () => "proposal");
  edit.replace(edit.snapshot(), "draft", write);
  edit.replace(edit.snapshot(), "edited proposal", write);
  expect(write.mock.calls).toEqual([["proposal"]]);
  expect(edit.snapshot().phase).toBe("changed");
});

it("discards a late answer and a pending apply after switching composers", async () => {
  const edit = createDraftEnhancement();
  const unsubscribe = edit.subscribe(() => {});
  const pending = Promise.withResolvers<string>();
  const late = edit.start("draft", () => pending.promise);
  edit.dismiss();
  await edit.start("draft", async () => "new");
  pending.resolve("old");
  await late;
  const preview = edit.snapshot();
  expect(preview).toMatchObject({ phase: "preview", revised: "new" });
  unsubscribe();
  const write = vi.fn();
  edit.replace(preview, "draft", write);
  expect(write).not.toHaveBeenCalled();
});

it("skips attachment-only drafts and does not apply blank responses", async () => {
  expect(canEnhanceDraft("  ![demo](t3-context://v1/image/screen) ")).toBe(false);
  const edit = createDraftEnhancement();
  await edit.start("draft", async () => " ");
  expect(edit.snapshot().phase).toBe("failed");
});
