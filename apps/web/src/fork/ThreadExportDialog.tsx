// fork: Markdown export in the window that opened the thread menu.
import { useAtomValue } from "@effect/atom-react";
import { exportThreadMarkdown } from "@t3tools/client-runtime/fork/threadMarkdown";
import { AuthOrchestrationReadScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

import { DialogWindow } from "../components/DialogWindow";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { useT } from "../hooks/useT";
import { downloadPlanAsTextFile } from "../proposedPlan";
import { useQuietThreadShell } from "../state/entities";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { threadExportDialog } from "./threadExportDialogState";

export function ThreadExportDialogHost() {
  const request = useAtomValue(threadExportDialog.atom);
  if (!request) return null;
  const close = () => threadExportDialog.close(request);
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <ThreadExportForm thread={request.threadRef} onClose={close} />
    </DialogWindow>
  );
}

function ThreadExportForm({ thread, onClose }: { thread: ScopedThreadRef; onClose: () => void }) {
  const t = useT();
  const canRead = useEnvironmentScope(thread.environmentId, AuthOrchestrationReadScope);
  const title = useQuietThreadShell(canRead ? thread : null)?.title;
  const load = useAtomCommand(orchestrationEnvironment.threadTranscript, {
    reportFailure: false,
    reportDefect: false,
  });
  const [includeWork, setIncludeWork] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel the HTTP read when the window closes or loses access
  useEffect(() => {
    if (canRead) return () => pending.current?.abort();
  }, [canRead]);

  const close = () => {
    pending.current?.abort();
    onClose();
  };
  const download = async () => {
    if (!canRead || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    const failure = await exportThreadMarkdown({
      thread,
      t,
      load,
      includeWork,
      signal: controller.signal,
      save: async (name, contents) => {
        downloadPlanAsTextFile(name, contents);
        return true;
      },
    });
    pending.current = null;
    setBusy(false);
    if (controller.signal.aborted) return;
    if (failure) setError(failure);
    else onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Export as Markdown")}</DialogTitle>
          <DialogDescription>
            {t("Export all messages and plans. Check for sensitive information before sharing.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {title ? (
            <p className="mb-3 line-clamp-2 text-sm font-medium wrap-anywhere">{title}</p>
          ) : null}
          <label className="flex cursor-pointer items-start gap-2">
            <Checkbox checked={includeWork} onCheckedChange={setIncludeWork} disabled={busy} />
            <span className="flex flex-col gap-1 text-sm">
              {t("Include work log")}
              <span className="text-xs text-muted-foreground">
                {t("Adds progress updates, commands, file names, searches and tool names.")}
              </span>
            </span>
          </label>
          {!canRead || error ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {canRead ? error : t("Read access to this thread is required.")}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close}>
            {t("Cancel")}
          </Button>
          <Button size="sm" disabled={!canRead || busy} onClick={() => void download()}>
            {busy ? t("Preparing export…") : t("Download")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
