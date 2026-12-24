// fork: list and edit the Bot host's saved crews.
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ForkCrew } from "@t3tools/contracts";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  forkBoardCommands,
  useBoardCrews,
  useBoardUiStore,
  useCanOperateBoard,
  useMasterBoardEnvironmentId,
} from "../board/boardStore";
import {
  CREW_CONVENTIONS_MAX,
  CREW_INSTRUCTIONS_MAX,
  CREW_MAX_ROLES,
  CREW_NAME_MAX,
  crewHandleErrors,
  crewToForm,
  duplicateCrewForm,
  emptyCrewRole,
  isCrewFormDirty,
  isCrewFormValid,
  moveCrewRole,
  newCrewForm,
  toCrewSaveInput,
  type CrewForm,
  type CrewFormRole,
  type HandleError,
} from "./crewForm.logic";
import { CrewModelField } from "./CrewModelField";

export function CrewsDialogHost() {
  const open = useBoardUiStore((state) => state.crewsDialogOpen);
  return open ? <CrewsDialog /> : null;
}

function failureMessage(result: Parameters<typeof squashAtomCommandFailure>[0]): string {
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : String(failure);
}

interface Editing {
  readonly initial: CrewForm;
  readonly form: CrewForm;
}

function CrewsDialog() {
  const t = useT();
  const setOpen = useBoardUiStore((state) => state.setCrewsDialogOpen);
  const environmentId = useMasterBoardEnvironmentId();
  const crews = useBoardCrews(environmentId);
  const canOperate = useCanOperateBoard();
  const saveCrew = useAtomCommand(forkBoardCommands.saveCrew, { reportFailure: false });
  const deleteCrew = useAtomCommand(forkBoardCommands.deleteCrew, { reportFailure: false });

  const [editing, setEditing] = useState<Editing | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ForkCrew | null>(null);
  // What to do once the user agrees to drop unsaved edits.
  const [discard, setDiscard] = useState<"back" | "close" | null>(null);

  const dirty = editing !== null && isCrewFormDirty(editing.initial, editing.form);

  const leave = (target: "back" | "close") => {
    setDiscard(null);
    setSaveError(null);
    if (target === "close") setOpen(false);
    else setEditing(null);
  };
  const requestLeave = (target: "back" | "close") => {
    if (dirty) setDiscard(target);
    else leave(target);
  };
  const edit = (form: CrewForm) => {
    setSaveError(null);
    setEditing({ initial: form, form });
  };
  const update = (form: CrewForm) =>
    setEditing((current) => (current === null ? null : { ...current, form }));

  const save = async () => {
    if (editing === null || environmentId === null || saving) return;
    setSaving(true);
    setSaveError(null);
    const result = await saveCrew({ environmentId, input: toCrewSaveInput(editing.form) });
    setSaving(false);
    if (result._tag === "Success") {
      setEditing(null);
    } else if (!isAtomCommandInterrupted(result)) {
      setSaveError(failureMessage(result));
    }
  };

  const confirmDelete = async (crew: ForkCrew) => {
    setPendingDelete(null);
    if (environmentId === null) return;
    const result = await deleteCrew({ environmentId, input: { crewId: crew.id } });
    if (result._tag !== "Success" && !isAtomCommandInterrupted(result)) {
      toastManager.add({ type: "error", title: failureMessage(result) });
    }
  };

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) requestLeave("close");
        }}
      >
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editing === null
                ? t("Crews")
                : editing.form.id === undefined
                  ? t("New crew")
                  : t("Edit crew")}
            </DialogTitle>
            <DialogDescription>
              {t("The first role owns the job and brings the others in itself.")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {editing !== null && environmentId !== null ? (
              <CrewEditor environmentId={environmentId} form={editing.form} onChange={update} />
            ) : crews === null ? (
              <p className="text-sm text-muted-foreground">
                {t("Crews are not available on this host.")}
              </p>
            ) : crews.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("No saved crews yet.")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {crews.map((crew) => (
                  <li
                    key={crew.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{crew.name}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {crew.roles.map((role) => role.handle).join(" · ")}
                      </p>
                    </div>
                    {canOperate ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("Edit crew")}
                          onClick={() => edit(crewToForm(crew))}
                        >
                          <PencilIcon className="size-4" />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("Make a copy")}
                          onClick={() => {
                            const form = duplicateCrewForm(
                              crew,
                              t("{name} copy", { name: crew.name }),
                            );
                            setSaveError(null);
                            // A copy is unsaved work from the start.
                            setEditing({ initial: newCrewForm(), form });
                          }}
                        >
                          <CopyIcon className="size-4" />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("Delete crew")}
                          onClick={() => setPendingDelete(crew)}
                        >
                          <Trash2Icon className="size-4" />
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </DialogPanel>
          <DialogFooter>
            {editing !== null ? (
              <>
                {saveError !== null ? (
                  <p role="alert" className="mr-auto self-center text-xs text-destructive">
                    {saveError}
                  </p>
                ) : null}
                <Button variant="ghost" size="sm" onClick={() => requestLeave("back")}>
                  {t("Cancel")}
                </Button>
                <Button
                  size="sm"
                  disabled={saving || !canOperate || !isCrewFormValid(editing.form)}
                  onClick={() => void save()}
                >
                  {t("Save")}
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                  {t("Close")}
                </Button>
                {canOperate && crews !== null ? (
                  <Button size="sm" onClick={() => edit(newCrewForm())}>
                    <PlusIcon className="size-4" />
                    {t("New crew")}
                  </Button>
                ) : null}
              </>
            )}
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <AlertDialog
        open={discard !== null}
        onOpenChange={(open) => {
          if (!open) setDiscard(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Discard changes?")}</AlertDialogTitle>
            <AlertDialogDescription>{t("This crew has unsaved edits.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("Keep editing")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                if (discard !== null) leave(discard);
              }}
            >
              {t("Discard changes")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Delete crew {name}?", { name: pendingDelete?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("This cannot be undone.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>{t("Cancel")}</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                if (pendingDelete !== null) void confirmDelete(pendingDelete);
              }}
            >
              {t("Delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

function CrewEditor({
  environmentId,
  form,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly form: CrewForm;
  readonly onChange: (form: CrewForm) => void;
}) {
  const t = useT();
  const errors = crewHandleErrors(form);
  const errorText: Record<HandleError, string> = {
    required: t("Enter a handle."),
    format: t("Use lowercase letters, digits and hyphens, up to 40."),
    duplicate: t("Another role already uses this handle."),
  };
  const setRole = (index: number, patch: Partial<CrewFormRole>) =>
    onChange({
      ...form,
      roles: form.roles.map((role, position) =>
        position === index ? { ...role, ...patch } : role,
      ),
    });

  return (
    <div className="flex flex-col gap-3.5">
      <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
        {t("Crew name")}
        <Input
          autoFocus
          value={form.name}
          maxLength={CREW_NAME_MAX}
          onChange={(event) => onChange({ ...form, name: event.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
        {t("Team rules")}
        <Textarea
          rows={4}
          value={form.conventions}
          maxLength={CREW_CONVENTIONS_MAX}
          onChange={(event) => onChange({ ...form, conventions: event.target.value })}
        />
      </label>

      {form.roles.map((role, index) => (
        <fieldset key={role.key} className="flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium">
              {index === 0 ? t("Owner") : t("Role {number}", { number: index + 1 })}
              {index === 0 ? (
                <span className="ml-1.5 font-normal text-muted-foreground">
                  {t("Runs in the chat you see")}
                </span>
              ) : null}
            </span>
            <div className="flex items-center gap-1">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("Move up")}
                disabled={index === 0}
                onClick={() => onChange({ ...form, roles: moveCrewRole(form.roles, index, -1) })}
              >
                <ArrowUpIcon className="size-3.5" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("Move down")}
                disabled={index === form.roles.length - 1}
                onClick={() => onChange({ ...form, roles: moveCrewRole(form.roles, index, 1) })}
              >
                <ArrowDownIcon className="size-3.5" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("Remove role")}
                disabled={form.roles.length === 1}
                onClick={() =>
                  onChange({
                    ...form,
                    roles: form.roles.filter((_, position) => position !== index),
                  })
                }
              >
                <XIcon className="size-3.5" />
              </Button>
            </div>
          </div>
          <Input
            aria-label={t("Role handle")}
            placeholder={t("Role handle")}
            value={role.handle}
            maxLength={40}
            aria-invalid={errors[index] !== null}
            onChange={(event) => setRole(index, { handle: event.target.value })}
          />
          {errors[index] ? (
            <p className="text-xs text-destructive">{errorText[errors[index]]}</p>
          ) : null}
          <Textarea
            rows={3}
            aria-label={t("Instructions")}
            placeholder={t("Instructions")}
            value={role.instructions}
            maxLength={CREW_INSTRUCTIONS_MAX}
            onChange={(event) => setRole(index, { instructions: event.target.value })}
          />
          <CrewModelField
            environmentId={environmentId}
            selection={role.modelSelection}
            onChange={(modelSelection) => setRole(index, { modelSelection })}
          />
          {role.modelSelection === null ? (
            <p className="text-xs text-muted-foreground">
              {index === 0
                ? t("Automatic: the owner uses the default model.")
                : t("Automatic: a different provider than the owner's, when one is available.")}
            </p>
          ) : null}
        </fieldset>
      ))}

      <div>
        <Button
          size="sm"
          variant="outline"
          disabled={form.roles.length >= CREW_MAX_ROLES}
          onClick={() => onChange({ ...form, roles: [...form.roles, emptyCrewRole()] })}
        >
          <PlusIcon className="size-4" />
          {t("Add role")}
        </Button>
      </div>
    </div>
  );
}
