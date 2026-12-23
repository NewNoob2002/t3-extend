// fork: unified image + file attachment upload manager, draft strip, and persisted attachment gallery for board tasks (reusing chat composer primitives).
import { errorDisplayMessage, translatableError } from "@t3tools/client-runtime/errors";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { attachmentUploadError } from "@t3tools/client-runtime/state/attachment-uploads";
import {
  deletePendingAttachmentUpload,
  fileAttachmentTooLargeMessage,
  formatAttachmentSize,
  runAttachmentUploadCycle,
} from "@t3tools/client-runtime/state/attachments";
import {
  AuthOrchestrationOperateScope,
  ChatAttachmentId,
  FORK_BOARD_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
  type EnvironmentId,
  type ForkBoardAttachment,
  type ForkBoardFileAttachment,
  type ForkBoardImageAttachment,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { getMessages, msg, useMessages } from "gt-react";
import { ImageIcon, Loader2Icon, RotateCcwIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useAssetUrls, useAssetUrlState, useShownImageAssetUrlState } from "../../assets/assetUrls";
import { ComposerImageThumbnail } from "../../components/chat/ComposerImageThumbnail";
import { ExpandedImageDialog } from "../../components/chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../../components/chat/ExpandedImagePreview";
import { PierreEntryIcon } from "../../components/chat/PierreEntryIcon";
import {
  classifyComposerAttachmentFile,
  clipboardHtmlImageContent,
  composerFileAttachmentMimeType,
  environmentFileAttachmentBytes,
  fileAttachmentStagingLimit,
  imagesToAttachBesidePastedText,
  normalizeComposerImageFileMimeType,
  shouldHandleComposerAttachmentPaste,
} from "../../components/chat/composerAttachmentFiles";
import { AttachmentFilePreview } from "../../components/files/AttachmentFilePreview";
import { AttachmentImage } from "../../components/media/AttachmentImage";
import { Button } from "../../components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { useTheme } from "../../hooks/useTheme";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { isHeicImageFile, prepareImageForAttachment } from "../../lib/imageCompression";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { attachmentEnvironment } from "../../state/attachments";
import { environmentServerConfigsAtom } from "../../state/server";
import { readEnvironmentScope, readPreparedConnection } from "../../state/session";
import { textDirection } from "../../textDirection";

const UPLOAD_STALL_TIMEOUT_MS = 5 * 60_000;

let draftAttachmentCounter = 0;

function nextDraftAttachmentId(): string {
  draftAttachmentCounter += 1;
  return `board-att-${Date.now().toString(36)}-${draftAttachmentCounter}`;
}

export interface BoardDraftAttachment {
  readonly localId: string;
  readonly type: "image" | "file";
  readonly file: File;
  readonly previewUrl?: string | undefined;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly status: "uploading" | "ready" | "failed";
  readonly progress: number;
  readonly attachmentId?: ChatAttachmentId | undefined;
  readonly errorMessage?: string | undefined;
}

export function extractClipboardAttachmentFiles(clipboardData: DataTransfer): {
  readonly files: ReadonlyArray<File>;
  readonly preventDefault: boolean;
} {
  const collected: Array<File> = [];
  for (const file of Array.from(clipboardData.files)) {
    collected.push(file);
  }
  if (collected.length === 0) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file) collected.push(file);
    }
  }
  if (collected.length === 0) {
    return { files: [], preventDefault: false };
  }

  const plainText = clipboardData.getData("text/plain");
  const htmlContent = clipboardHtmlImageContent(clipboardData.getData("text/html"));
  const handleAsAttachmentOnly = shouldHandleComposerAttachmentPaste({
    files: collected,
    plainText,
    htmlIsOnlyImage: htmlContent === "only-image",
  });
  if (handleAsAttachmentOnly) {
    return { files: collected, preventDefault: true };
  }
  const besideText = imagesToAttachBesidePastedText({
    files: collected,
    plainText,
    htmlHasImageAndText: htmlContent === "image-and-text",
  });
  return { files: besideText, preventDefault: false };
}

function supportedBoardImageMimeType(mimeType: string) {
  const lower = mimeType.toLowerCase();
  return PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES.find((value) => value === lower) ?? null;
}

function uploadBoardBytes(input: {
  readonly url: string;
  readonly file: File;
  readonly mimeType: string;
  readonly signal: AbortSignal;
  readonly onProgress: (progress: number) => void;
}): Promise<void> {
  const xhr = new XMLHttpRequest();
  return new Promise<void>((resolve, reject) => {
    xhr.open("POST", input.url, true);
    xhr.timeout = UPLOAD_STALL_TIMEOUT_MS;
    xhr.setRequestHeader("Content-Type", input.mimeType);
    const startedAt = performance.now();
    xhr.upload.addEventListener("progress", (event) => {
      xhr.timeout = Math.ceil(performance.now() - startedAt) + UPLOAD_STALL_TIMEOUT_MS;
      if (event.lengthComputable && event.total > 0) {
        input.onProgress(event.loaded / event.total);
      }
    });
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(translatableError(msg`Upload rejected (${{ status: xhr.status }})`));
      }
    });
    xhr.addEventListener("error", () => reject(translatableError(msg("Upload failed"))));
    xhr.addEventListener("timeout", () => reject(translatableError(msg("Upload timed out"))));
    xhr.addEventListener("abort", () => reject(translatableError(msg("Upload cancelled"))));
    input.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(input.file);
  });
}

async function uploadBoardAttachment(input: {
  readonly environmentId: EnvironmentId;
  readonly type: "image" | "file";
  readonly file: File;
  readonly name: string;
  readonly mimeType: string;
  readonly signal: AbortSignal;
  readonly onProgress: (progress: number) => void;
}): Promise<
  | { readonly ok: true; readonly attachmentId: ChatAttachmentId }
  | { readonly ok: false; readonly message?: string | undefined }
> {
  if (!readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)) {
    return { ok: false };
  }
  const uploadPayload =
    input.type === "file"
      ? {
          type: "file" as const,
          name: input.name,
          mimeType: input.mimeType,
          sizeBytes: input.file.size,
        }
      : {
          name: input.name,
          mimeType: supportedBoardImageMimeType(input.mimeType) ?? "image/png",
          sizeBytes: input.file.size,
        };
  let lastStep = -1;
  const outcome = await Effect.runPromise(
    runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId: input.environmentId,
      upload: uploadPayload,
      resolveUploadUrl: (relativeUrl) => {
        const connection = readPreparedConnection(input.environmentId);
        return connection ? resolveAssetUrl(connection.httpBaseUrl, relativeUrl) : null;
      },
      transport: (url) =>
        Effect.tryPromise({
          try: () =>
            uploadBoardBytes({
              url,
              file: input.file,
              mimeType: uploadPayload.mimeType,
              signal: input.signal,
              onProgress: (progress) => {
                const step = Math.floor(progress * 20);
                if (step === lastStep || input.signal.aborted) return;
                lastStep = step;
                input.onProgress(progress);
              },
            }),
          catch: attachmentUploadError,
        }),
    }),
  );
  if (outcome.status === "uploaded") {
    return { ok: true, attachmentId: ChatAttachmentId.make(outcome.attachmentId) };
  }
  const messages = await getMessages();
  const message =
    outcome.error instanceof Error
      ? (errorDisplayMessage(outcome.error, messages) ?? outcome.error.message)
      : undefined;
  return { ok: false, message };
}

function deletePendingBoardAttachment(environmentId: EnvironmentId, attachmentId: string): void {
  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
  deletePendingAttachmentUpload({
    registry: appAtomRegistry,
    remove: attachmentEnvironment.remove,
    environmentId,
    attachmentId,
  });
}

function resolveBoardFileStagingLimit(environmentId: EnvironmentId): number | null {
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId) ?? null;
  const maxFileAttachmentBytes = environmentFileAttachmentBytes(
    config,
    readPreparedConnection(environmentId),
  );
  return fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown: config !== null,
    supportsAttachmentUploads: config !== null,
    maxFileAttachmentBytes,
  });
}

export function useBoardAttachmentUploads(environmentId: EnvironmentId | null) {
  const t = useT();
  const [draftAttachments, setDraftAttachments] = useState<ReadonlyArray<BoardDraftAttachment>>([]);
  const draftAttachmentsRef = useRef(draftAttachments);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const environmentIdRef = useRef(environmentId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks latest upload entries for unmount cleanup and async callbacks
  useEffect(() => {
    draftAttachmentsRef.current = draftAttachments;
  }, [draftAttachments]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks active environment for unmount cleanup
  useEffect(() => {
    environmentIdRef.current = environmentId;
  }, [environmentId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts in-flight uploads and revokes blob URLs on unmount
  useEffect(
    () => () => {
      for (const controller of controllersRef.current.values()) {
        controller.abort();
      }
      controllersRef.current.clear();
      const envId = environmentIdRef.current;
      for (const attachment of draftAttachmentsRef.current) {
        if (attachment.previewUrl) {
          URL.revokeObjectURL(attachment.previewUrl);
        }
        if (envId !== null && attachment.attachmentId !== undefined) {
          deletePendingBoardAttachment(envId, attachment.attachmentId);
        }
      }
    },
    [],
  );

  const runUpload = (item: {
    readonly localId: string;
    readonly type: "image" | "file";
    readonly file: File;
    readonly name: string;
    readonly mimeType: string;
  }) => {
    const envId = environmentIdRef.current;
    if (envId === null) return;
    controllersRef.current.get(item.localId)?.abort();
    const controller = new AbortController();
    controllersRef.current.set(item.localId, controller);

    void uploadBoardAttachment({
      environmentId: envId,
      type: item.type,
      file: item.file,
      name: item.name,
      mimeType: item.mimeType,
      signal: controller.signal,
      onProgress: (progress) => {
        setDraftAttachments((prev) =>
          prev.map((entry) =>
            entry.localId === item.localId && entry.status === "uploading"
              ? { ...entry, progress }
              : entry,
          ),
        );
      },
    }).then((result) => {
      if (controllersRef.current.get(item.localId) !== controller) return;
      controllersRef.current.delete(item.localId);
      if (controller.signal.aborted) return;
      setDraftAttachments((prev) =>
        prev.map((entry) => {
          if (entry.localId !== item.localId) return entry;
          if (result.ok) {
            return {
              ...entry,
              status: "ready",
              progress: 1,
              attachmentId: result.attachmentId,
              errorMessage: undefined,
            };
          }
          return {
            ...entry,
            status: "failed",
            errorMessage: result.message,
          };
        }),
      );
    });
  };

  const addFiles = async (rawFiles: ReadonlyArray<File>, existingSavedCount = 0) => {
    const envId = environmentIdRef.current;
    if (envId === null || rawFiles.length === 0) return;
    const currentTotal = draftAttachmentsRef.current.length + existingSavedCount;
    const availableSlots = Math.max(0, FORK_BOARD_MAX_ATTACHMENTS - currentTotal);
    if (availableSlots === 0) {
      toastManager.add({
        type: "warning",
        title: t("At most {count} attachments per task", { count: FORK_BOARD_MAX_ATTACHMENTS }),
      });
      return;
    }

    const accepted = rawFiles.slice(0, availableSlots);
    if (rawFiles.length > availableSlots) {
      toastManager.add({
        type: "warning",
        title: t("At most {count} attachments per task", { count: FORK_BOARD_MAX_ATTACHMENTS }),
      });
    }

    const fileStagingLimit = resolveBoardFileStagingLimit(envId);

    for (const rawFile of accepted) {
      const kind = classifyComposerAttachmentFile(rawFile);
      if (kind === "unsupported-image") {
        toastManager.add({ type: "warning", title: t("Unsupported image format") });
        continue;
      }

      if (kind === "image") {
        if (rawFile.size <= 0) {
          toastManager.add({ type: "warning", title: t("Image is too large or unreadable") });
          continue;
        }
        const normalized = normalizeComposerImageFileMimeType(rawFile);
        const prepared = await prepareImageForAttachment(
          normalized,
          PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
        );
        if (!prepared.ok) {
          toastManager.add({ type: "warning", title: t("Image is too large or unreadable") });
          continue;
        }
        const mimeType = supportedBoardImageMimeType(prepared.file.type);
        if (mimeType === null) {
          toastManager.add({ type: "warning", title: t("Unsupported image format") });
          continue;
        }
        const localId = nextDraftAttachmentId();
        const name = prepared.file.name.trim() || `image.${mimeType.split("/")[1] ?? "png"}`;
        const previewUrl = URL.createObjectURL(prepared.file);
        const entry: BoardDraftAttachment = {
          localId,
          type: "image",
          file: prepared.file,
          previewUrl,
          name,
          mimeType,
          sizeBytes: prepared.file.size,
          status: "uploading",
          progress: 0,
        };
        setDraftAttachments((prev) => [...prev, entry]);
        runUpload({ localId, type: "image", file: prepared.file, name, mimeType });
        continue;
      }

      if (fileStagingLimit === null) {
        toastManager.add({
          type: "warning",
          title: t("This server does not accept file attachments right now"),
        });
        continue;
      }
      if (rawFile.size <= 0) {
        toastManager.add({ type: "warning", title: t("File is empty or could not be read") });
        continue;
      }
      if (rawFile.size > fileStagingLimit) {
        const messages = await getMessages();
        toastManager.add({
          type: "warning",
          title: fileAttachmentTooLargeMessage(rawFile.name, fileStagingLimit, messages),
        });
        continue;
      }

      const mimeType = composerFileAttachmentMimeType(rawFile);
      const file =
        rawFile.type === mimeType
          ? rawFile
          : new File([rawFile], rawFile.name, {
              type: mimeType,
              lastModified: rawFile.lastModified,
            });
      const localId = nextDraftAttachmentId();
      const name = file.name.trim() || "file";
      const entry: BoardDraftAttachment = {
        localId,
        type: "file",
        file,
        name,
        mimeType,
        sizeBytes: file.size,
        status: "uploading",
        progress: 0,
      };
      setDraftAttachments((prev) => [...prev, entry]);
      runUpload({ localId, type: "file", file, name, mimeType });
    }
  };

  const retryAttachment = (localId: string) => {
    const target = draftAttachmentsRef.current.find((entry) => entry.localId === localId);
    if (!target) return;
    if (target.type === "image" && supportedBoardImageMimeType(target.mimeType) === null) return;
    setDraftAttachments((prev) =>
      prev.map((entry) =>
        entry.localId === localId
          ? { ...entry, status: "uploading", progress: 0, errorMessage: undefined }
          : entry,
      ),
    );
    runUpload({
      localId,
      type: target.type,
      file: target.file,
      name: target.name,
      mimeType: target.mimeType,
    });
  };

  const removeAttachment = (localId: string) => {
    controllersRef.current.get(localId)?.abort();
    controllersRef.current.delete(localId);
    const target = draftAttachmentsRef.current.find((entry) => entry.localId === localId);
    if (target) {
      if (target.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      if (environmentIdRef.current !== null && target.attachmentId !== undefined) {
        deletePendingBoardAttachment(environmentIdRef.current, target.attachmentId);
      }
    }
    setDraftAttachments((prev) => prev.filter((entry) => entry.localId !== localId));
  };

  const clearAttachments = (options?: { readonly keepUploadedOnServer?: boolean }) => {
    for (const controller of controllersRef.current.values()) {
      controller.abort();
    }
    controllersRef.current.clear();
    const envId = environmentIdRef.current;
    for (const attachment of draftAttachmentsRef.current) {
      if (attachment.previewUrl) {
        URL.revokeObjectURL(attachment.previewUrl);
      }
      if (
        !options?.keepUploadedOnServer &&
        envId !== null &&
        attachment.attachmentId !== undefined
      ) {
        deletePendingBoardAttachment(envId, attachment.attachmentId);
      }
    }
    setDraftAttachments([]);
  };

  const toReadyAttachments = (): ReadonlyArray<ForkBoardAttachment> =>
    draftAttachmentsRef.current.flatMap((entry): ReadonlyArray<ForkBoardAttachment> => {
      if (entry.status !== "ready" || entry.attachmentId === undefined) return [];
      if (entry.type === "image") {
        return [
          {
            type: "image",
            id: entry.attachmentId,
            name: entry.name,
            mimeType: entry.mimeType,
            sizeBytes: entry.sizeBytes,
          },
        ];
      }
      return [
        {
          type: "file",
          id: entry.attachmentId,
          name: entry.name,
          mimeType: entry.mimeType,
          sizeBytes: entry.sizeBytes,
        },
      ];
    });

  const hasUploading = draftAttachments.some((entry) => entry.status === "uploading");
  const hasFailed = draftAttachments.some((entry) => entry.status === "failed");

  return {
    draftAttachments,
    hasUploading,
    hasFailed,
    addFiles,
    retryAttachment,
    removeAttachment,
    clearAttachments,
    toReadyAttachments,
  };
}

interface BoardFilePreviewTarget {
  readonly key: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly file?: File | null | undefined;
  readonly asset?:
    | { readonly environmentId: EnvironmentId; readonly attachmentId: string }
    | undefined;
  readonly onRemove?: (() => void) | undefined;
}

function BoardFilePreviewDialog({
  target,
  onClose,
}: {
  readonly target: BoardFilePreviewTarget;
  readonly onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{target.name}</DialogTitle>
        <AttachmentFilePreview
          key={target.key}
          name={target.name}
          mimeType={target.mimeType}
          sizeBytes={target.sizeBytes}
          {...(target.file !== undefined ? { file: target.file } : {})}
          {...(target.asset !== undefined ? { asset: target.asset } : {})}
          {...(target.onRemove
            ? {
                onRemove: () => {
                  target.onRemove?.();
                  onClose();
                },
              }
            : {})}
          onClose={onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}

interface BoardDraftAttachmentsProps {
  readonly environmentId: EnvironmentId | null;
  readonly attachments: ReadonlyArray<BoardDraftAttachment>;
  readonly onRemove: (localId: string) => void;
  readonly onRetry: (localId: string) => void;
}

export function BoardDraftAttachments({
  environmentId,
  attachments,
  onRemove,
  onRetry,
}: BoardDraftAttachmentsProps) {
  const t = useT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const { resolvedTheme } = useTheme();
  const [imagePreview, setImagePreview] = useState<ExpandedImagePreview | null>(null);
  const [filePreviewId, setFilePreviewId] = useState<string | null>(null);

  if (attachments.length === 0) return null;

  const images = attachments.filter((item) => item.type === "image");
  const files = attachments.filter((item) => item.type === "file");
  const previewFile =
    filePreviewId !== null ? (files.find((item) => item.localId === filePreviewId) ?? null) : null;

  const openImagePreview = (index: number) => {
    setImagePreview({
      images: images.map((item) => ({
        src: item.previewUrl ?? null,
        name: item.name,
        mimeType: item.mimeType,
      })),
      index,
    });
  };

  return (
    <>
      <div className="flex flex-col gap-2" data-board-draft-attachments="">
        {images.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {images.map((image, index) => (
              <div
                key={image.localId}
                className={cn(
                  "group relative size-16 overflow-hidden rounded-lg border bg-muted/40",
                  image.status === "failed" ? "border-destructive/60" : "border-border/70",
                )}
              >
                <button
                  type="button"
                  onClick={() => openImagePreview(index)}
                  aria-label={image.name}
                  className="block size-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <ComposerImageThumbnail
                    file={image.file}
                    alt={image.name}
                    className="size-full object-cover"
                    fallback={
                      image.previewUrl &&
                      isHeicImageFile({ name: image.name, type: image.mimeType }) ? (
                        <AttachmentImage
                          src={image.previewUrl}
                          alt={image.name}
                          name={image.name}
                          mimeType={image.mimeType}
                          className="size-full object-cover"
                        />
                      ) : image.previewUrl ? (
                        <AttachmentImage
                          src={image.previewUrl}
                          alt={image.name}
                          name={image.name}
                          mimeType={image.mimeType}
                          className="size-full object-cover"
                        />
                      ) : (
                        <span className="flex size-full items-center justify-center text-muted-foreground/60">
                          <ImageIcon className="size-4" aria-hidden />
                        </span>
                      )
                    }
                  />
                </button>

                {image.status === "uploading" ? (
                  <div
                    aria-label={t("Uploading…")}
                    className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-background/60 backdrop-blur-xs"
                  >
                    <Loader2Icon className="size-3.5 animate-spin text-foreground" />
                    {image.progress > 0 && image.progress < 1 ? (
                      <span className="font-mono text-3xs leading-none text-foreground">
                        {Math.round(image.progress * 100)}%
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {image.status === "failed" ? (
                  <div className="absolute inset-0 flex items-center justify-center bg-destructive/20 backdrop-blur-xs">
                    <SharedTooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="secondary"
                          aria-label={t("Retry upload")}
                          onClick={() => onRetry(image.localId)}
                        />
                      }
                      label={image.errorMessage || t("Upload failed")}
                    >
                      <RotateCcwIcon className="size-3 text-destructive" />
                    </SharedTooltipTrigger>
                  </div>
                ) : null}

                <div className="absolute top-0.5 right-0.5 opacity-90 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="secondary"
                    aria-label={t("Remove attachment")}
                    onClick={() => onRemove(image.localId)}
                  >
                    <XIcon className="size-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {files.length > 0 ? (
          <div className="flex flex-col gap-1">
            {files.map((file) => (
              <div
                key={file.localId}
                className={cn(
                  "flex min-w-0 items-center gap-2 rounded-md border px-2 py-1 text-xs text-foreground",
                  file.status === "failed"
                    ? "border-destructive/50 bg-destructive/5"
                    : "border-border/60 bg-muted/30",
                )}
              >
                <PierreEntryIcon pathValue={file.name} kind="file" theme={resolvedTheme} />
                <button
                  type="button"
                  dir={textDirection(file.name)}
                  onClick={() => setFilePreviewId(file.localId)}
                  className="min-w-0 flex-1 truncate text-left hover:underline outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {file.name}
                </button>
                <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                  {file.status === "uploading"
                    ? file.progress > 0 && file.progress < 1
                      ? `${Math.round(file.progress * 100)}%`
                      : t("Uploading…")
                    : formatAttachmentSize(file.sizeBytes, messages, locale)}
                </span>
                {file.status === "failed" ? (
                  <SharedTooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t("Retry upload")}
                        onClick={() => onRetry(file.localId)}
                      />
                    }
                    label={file.errorMessage || t("Upload failed")}
                  >
                    <RotateCcwIcon className="size-3 text-destructive" />
                  </SharedTooltipTrigger>
                ) : null}
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t("Remove attachment")}
                  onClick={() => onRemove(file.localId)}
                >
                  <XIcon className="size-3" />
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {imagePreview !== null ? (
        <ExpandedImageDialog preview={imagePreview} onClose={() => setImagePreview(null)} />
      ) : null}

      {previewFile !== null ? (
        <BoardFilePreviewDialog
          target={{
            key: previewFile.localId,
            name: previewFile.name,
            mimeType: previewFile.mimeType,
            sizeBytes: previewFile.sizeBytes,
            file: previewFile.file,
            ...(environmentId !== null && previewFile.attachmentId !== undefined
              ? { asset: { environmentId, attachmentId: previewFile.attachmentId } }
              : {}),
            onRemove: () => onRemove(previewFile.localId),
          }}
          onClose={() => setFilePreviewId(null)}
        />
      ) : null}
    </>
  );
}

interface BoardSavedAttachmentsProps {
  readonly environmentId: EnvironmentId | null;
  readonly attachments: ReadonlyArray<ForkBoardAttachment>;
  readonly editable?: boolean | undefined;
  readonly onRemove?: ((attachmentId: string) => void) | undefined;
}

export function BoardSavedAttachments({
  environmentId,
  attachments,
  editable = false,
  onRemove,
}: BoardSavedAttachmentsProps) {
  const [imagePreview, setImagePreview] = useState<ExpandedImagePreview | null>(null);
  const [filePreviewId, setFilePreviewId] = useState<string | null>(null);

  if (attachments.length === 0 || environmentId === null) return null;

  return (
    <BoardSavedAttachmentsInner
      environmentId={environmentId}
      attachments={attachments}
      editable={editable}
      onRemove={onRemove}
      imagePreview={imagePreview}
      setImagePreview={setImagePreview}
      filePreviewId={filePreviewId}
      setFilePreviewId={setFilePreviewId}
    />
  );
}

function isBoardImageAttachment(
  attachment: ForkBoardAttachment,
): attachment is ForkBoardImageAttachment {
  return attachment.type === "image";
}

function isBoardFileAttachment(
  attachment: ForkBoardAttachment,
): attachment is ForkBoardFileAttachment {
  return attachment.type === "file";
}

function BoardSavedAttachmentsInner({
  environmentId,
  attachments,
  editable,
  onRemove,
  imagePreview,
  setImagePreview,
  filePreviewId,
  setFilePreviewId,
}: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ForkBoardAttachment>;
  readonly editable: boolean;
  readonly onRemove?: ((attachmentId: string) => void) | undefined;
  readonly imagePreview: ExpandedImagePreview | null;
  readonly setImagePreview: (next: ExpandedImagePreview | null) => void;
  readonly filePreviewId: string | null;
  readonly setFilePreviewId: (next: string | null) => void;
}) {
  const t = useT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const { resolvedTheme } = useTheme();

  const images = attachments.filter(isBoardImageAttachment);
  const files = attachments.filter(isBoardFileAttachment);
  const previewFile =
    filePreviewId !== null ? (files.find((item) => item.id === filePreviewId) ?? null) : null;

  const imageResources = images.map((att) => ({
    _tag: "attachment" as const,
    attachmentId: att.id,
    fileName: att.name,
    mimeType: att.mimeType,
  }));
  const imageUrls = useAssetUrls(environmentId, imageResources);

  const openImagePreview = (index: number) => {
    setImagePreview({
      images: images.map((att, itemIndex) => ({
        src: imageUrls[itemIndex] ?? null,
        name: att.name,
        mimeType: att.mimeType,
        actionsSource: {
          kind: "image",
          name: att.name,
          src: imageUrls[itemIndex] ?? null,
          asset: {
            environmentId,
            resource: imageResources[itemIndex]!,
          },
        },
      })),
      index,
    });
  };

  return (
    <>
      <div className="flex flex-col gap-2.5" data-board-saved-attachments="">
        {images.length > 0 ? (
          <div className="flex flex-wrap items-start gap-2.5">
            {images.map((attachment, index) => (
              <SavedImageTile
                key={attachment.id}
                environmentId={environmentId}
                attachment={attachment}
                editable={editable}
                onOpen={() => openImagePreview(index)}
                onRemove={onRemove ? () => onRemove(attachment.id) : undefined}
              />
            ))}
          </div>
        ) : null}

        {files.length > 0 ? (
          <div className="flex flex-col gap-1">
            {files.map((file) => (
              <div
                key={file.id}
                className="flex min-w-0 items-center gap-2 rounded-md border border-border/60 bg-card/50 px-2.5 py-1.5 text-xs text-foreground"
              >
                <PierreEntryIcon pathValue={file.name} kind="file" theme={resolvedTheme} />
                <button
                  type="button"
                  dir={textDirection(file.name)}
                  onClick={() => setFilePreviewId(file.id)}
                  className="min-w-0 flex-1 truncate text-left hover:underline outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {file.name}
                </button>
                <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                  {formatAttachmentSize(file.sizeBytes, messages, locale)}
                </span>
                {editable && onRemove ? (
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t("Remove attachment")}
                    onClick={() => onRemove(file.id)}
                  >
                    <XIcon className="size-3" />
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {imagePreview !== null ? (
        <ExpandedImageDialog preview={imagePreview} onClose={() => setImagePreview(null)} />
      ) : null}

      {previewFile !== null ? (
        <BoardFilePreviewDialog
          target={{
            key: previewFile.id,
            name: previewFile.name,
            mimeType: previewFile.mimeType,
            sizeBytes: previewFile.sizeBytes,
            asset: { environmentId, attachmentId: previewFile.id },
            ...(editable && onRemove ? { onRemove: () => onRemove(previewFile.id) } : {}),
          }}
          onClose={() => setFilePreviewId(null)}
        />
      ) : null}
    </>
  );
}

function SavedImageTile({
  environmentId,
  attachment,
  editable,
  onOpen,
  onRemove,
}: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ForkBoardImageAttachment;
  readonly editable: boolean;
  readonly onOpen: () => void;
  readonly onRemove?: (() => void) | undefined;
}) {
  const t = useT();
  const resource = {
    _tag: "attachment" as const,
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType: attachment.mimeType,
  };
  const rawState = useAssetUrlState(environmentId, resource);
  const state = useShownImageAssetUrlState(environmentId, resource, rawState);
  const src = state._tag === "Success" ? state.url : null;

  return (
    <div className="group relative h-24 w-32 overflow-hidden rounded-lg border border-border/70 bg-muted/35">
      <button
        type="button"
        onClick={onOpen}
        aria-label={attachment.name}
        className="flex size-full cursor-zoom-in items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {src !== null ? (
          <AttachmentImage
            src={src}
            alt={attachment.name}
            name={attachment.name}
            mimeType={attachment.mimeType}
            className="size-full object-cover transition-transform duration-150 group-hover:scale-[1.02]"
          />
        ) : (
          <ImageIcon className="size-5 text-muted-foreground/60" aria-hidden />
        )}
      </button>

      {editable && onRemove ? (
        <div className="absolute top-1 right-1 opacity-90 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
          <Button
            type="button"
            size="icon-xs"
            variant="secondary"
            aria-label={t("Remove attachment")}
            onClick={onRemove}
          >
            <XIcon className="size-3" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
