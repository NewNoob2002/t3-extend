// fork: a composer owns one preview and one undo. Only explicit actions can write.
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";

import type { Translator } from "../i18n/store.ts";

export function canEnhanceDraft(text: string) {
  return (
    text.length <= PROVIDER_SEND_TURN_MAX_INPUT_CHARS &&
    replaceComposerContextReferences(text, () => "").trim().length > 0
  );
}

type Revision = { readonly original: string; readonly revised: string };
type DraftState =
  | { readonly phase: "idle" | "failed" | "changed" | "unchanged" }
  | { readonly phase: "loading"; readonly request: AbortController }
  | ({ readonly phase: "preview" | "applied" } & Revision);

export function draftEnhancementView(state: DraftState, text: string, t: Translator) {
  const undo = state.phase === "applied" && state.revised === text;
  const changed =
    state.phase === "changed" || (state.phase === "preview" && state.original !== text);
  const message = () => {
    if (changed) return t("The draft changed. Try again with the current text.");
    if (state.phase === "loading") return t("Enhancing draft…");
    if (state.phase === "unchanged") return t("The model kept your draft as written.");
    if (state.phase === "failed")
      return t("Couldn’t enhance this draft. Check your text generation model and retry.");
    return null;
  };
  return {
    undo,
    label: undo ? t("Undo draft enhancement") : t("Enhance draft"),
    open: state.phase !== "idle" && state.phase !== "applied",
    message: message(),
    retry: changed || state.phase === "failed",
    preview: state.phase === "preview" && !changed ? state : null,
  };
}

export function createDraftEnhancement() {
  let state: DraftState = { phase: "idle" };
  const listeners = new Set<() => void>();
  const publish = (next: DraftState) => {
    state = next;
    for (const notify of listeners) notify();
  };
  const dismiss = () => {
    if (state.phase === "loading") state.request.abort();
    publish({ phase: "idle" });
  };

  return {
    snapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
        if (!listeners.size) dismiss();
      };
    },
    dismiss,
    async start(original: string, generate: (signal: AbortSignal) => Promise<string | null>) {
      if (state.phase === "loading" || !canEnhanceDraft(original)) return;
      const request = new AbortController();
      publish({ phase: "loading", request });
      const revised = await generate(request.signal).catch(() => null);
      if (request.signal.aborted) return;
      if (!revised?.trim()) publish({ phase: "failed" });
      else if (revised === original) publish({ phase: "unchanged" });
      else publish({ phase: "preview", original, revised });
    },
    // A native editor may flush a pending keystroke between the tap and this comparison.
    replace(snapshot: DraftState, current: string | null, write: (text: string) => void) {
      if (state !== snapshot || (state.phase !== "preview" && state.phase !== "applied")) return;
      const { original, revised } = state;
      const undo = state.phase === "applied";
      if (current !== (undo ? revised : original)) {
        publish({ phase: "changed" });
        return;
      }
      write(undo ? original : revised);
      publish(undo ? { phase: "idle" } : { phase: "applied", original, revised });
    },
  };
}
