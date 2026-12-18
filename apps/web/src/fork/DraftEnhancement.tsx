// fork: preview and undo are local to the keyed composer.
import { useAtomValue } from "@effect/atom-react";
import {
  canEnhanceDraft,
  createDraftEnhancement,
  draftEnhancementView,
} from "@t3tools/client-runtime/fork/draftEnhancement";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { PencilLine, Undo2 } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useT } from "../hooks/useT";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

export function DraftEnhancement(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  model: string;
  text: string;
  targetKey: string;
  read: (targetKey: string) => string | null;
  write: (text: string) => void;
}) {
  const t = useT();
  const { environmentId, projectId, text } = props;
  const allowed = useAtomValue(serverEnvironment.enhanceDraft.permissionAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const enhance = useAtomCommand(serverEnvironment.enhanceDraft, { reportFailure: false });
  const [controller] = useState(createDraftEnhancement);
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const view = draftEnhancementView(state, text, t);
  if (!config?.draftEnhancement || !allowed || !canEnhanceDraft(text)) return null;

  const start = () => {
    const original = props.read(props.targetKey);
    if (original !== text) return;
    void controller.start(original, async (signal) => {
      const result = await enhance({ environmentId, input: { text, projectId } }, { signal });
      return result._tag === "Success" ? result.value.text : null;
    });
  };
  const replace = () => controller.replace(state, props.read(props.targetKey), props.write);
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost-muted"
              aria-label={view.label}
              onClick={view.undo ? replace : start}
            />
          }
        >
          {view.undo ? <Undo2 /> : <PencilLine />}
        </TooltipTrigger>
        <TooltipPopup side="top">{view.label}</TooltipPopup>
      </Tooltip>
      <Dialog
        open={view.open}
        onOpenChange={(open) => {
          if (!open) controller.dismiss();
        }}
      >
        <DialogPopup data-composer-context-control="">
          <DialogHeader>
            <DialogTitle>{t("Draft preview")}</DialogTitle>
            <DialogDescription>
              {t("Text generation model · {model}", { model: props.model })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {view.message ? (
              <p role="status" className="text-sm text-muted-foreground">
                {view.message}
              </p>
            ) : null}
            {view.preview ? (
              <>
                <div
                  dir="auto"
                  className="select-text whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed"
                >
                  {view.preview.revised}
                </div>
                <details className="border-t pt-3 text-sm text-muted-foreground">
                  <summary className="cursor-pointer">{t("Original draft")}</summary>
                  <div dir="auto" className="mt-2 select-text whitespace-pre-wrap wrap-anywhere">
                    {view.preview.original}
                  </div>
                </details>
              </>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={controller.dismiss}>
              {state.phase === "unchanged" ? t("Close") : t("Cancel")}
            </Button>
            {view.retry ? (
              <DialogAction type="button" onClick={start}>
                {t("Retry")}
              </DialogAction>
            ) : null}
            {view.preview ? (
              <DialogAction type="button" onClick={replace}>
                {t("Apply to draft")}
              </DialogAction>
            ) : null}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
