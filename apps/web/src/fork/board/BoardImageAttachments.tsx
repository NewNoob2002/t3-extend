// fork: image paste/upload manager, draft strip, and persisted attachment gallery for board tasks.
import { translatableError } from "@t3tools/client-runtime/errors";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { attachmentUploadError } from "@t3tools/client-runtime/state/attachment-uploads";
import {
  deletePendingAttachmentUpload,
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
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { msg } from "gt-react";
import { ImageIcon, Loader2Icon, RotateCcwIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useAssetUrls, useAssetUrlState, useShownImageAssetUrlState } from "../../assets/assetUrls";
import { ExpandedImageDialog } from "../../components/chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../../components/chat/ExpandedImagePreview";
import {
  classifyComposerAttachmentFile,
  clipboardHtmlImageContent,
  imagesToAttachBesidePastedText,
  normalizeComposerImageFileMimeType,
  shouldHandleComposerAttachmentPaste,
} from "../../components/chat/composerAttachmentFiles";
import { AttachmentImage } from "../../components/media/AttachmentImage";
import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { prepareImageForAttachment } from "../../lib/imageCompression";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { attachmentEnvironment } from "../../state/attachments";
import { readEnvironmentScope, readPreparedConnection } from "../../state/session";

let draftImageCounter = 0;

function nextDraftImageId(): string {
  draftImageCounter += 1;
  return `board-img-${Date.now().toString(36)}-${draftImageCounter}`;
}

export interface BoardDraftImage {
  readonly localId: string;
  readonly file: File;
  readonly previewUrl: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly status: "uploading" | "ready" | "failed";
  readonly attachmentId?: ChatAttachmentId | undefined;
  readonly errorMessage?: string | undefined;
}

export function extractClipboardImageFiles(clipboardData: DataTransfer): {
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
    const images = collected.filter((file) => classifyComposerAttachmentFile(file) === "image");
    return { files: images, preventDefault: images.length > 0 };
  }
  const besideText = imagesToAttachBesidePastedText({
    files: collected,
    plainText,
    htmlHasImageAndText: htmlContent === "image-and-text",
  }).filter((file) => classifyComposerAttachmentFile(file) === "image");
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
}): Promise<void> {
  const xhr = new XMLHttpRequest();
  return new Promise<void>((resolve, reject) => {
    xhr.open("POST", input.url, true);
    xhr.setRequestHeader("Content-Type", input.mimeType);
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(translatableError(msg`Upload rejected (${{ status: xhr.status }})`));
      }
    });
    xhr.addEventListener("error", () => reject(translatableError(msg("Upload failed"))));
    xhr.addEventListener("abort", () => reject(translatableError(msg("Upload cancelled"))));
    input.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(input.file);
  });
}

async function uploadBoardImage(input: {
  readonly environmentId: EnvironmentId;
  readonly file: File;
  readonly name: string;
  readonly mimeType: (typeof PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES)[number];
  readonly signal: AbortSignal;
}): Promise<
  | { readonly ok: true; readonly attachmentId: ChatAttachmentId }
  | { readonly ok: false; readonly message?: string | undefined }
> {
  if (!readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)) {
    return { ok: false };
  }
  const outcome = await Effect.runPromise(
    runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId: input.environmentId,
      upload: {
        name: input.name,
        mimeType: input.mimeType,
        sizeBytes: input.file.size,
      },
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
              mimeType: input.mimeType,
              signal: input.signal,
            }),
          catch: attachmentUploadError,
        }),
    }),
  );
  if (outcome.status === "uploaded") {
    return { ok: true, attachmentId: ChatAttachmentId.make(outcome.attachmentId) };
  }
  const message = outcome.error instanceof Error ? outcome.error.message : undefined;
  return { ok: false, message };
}

function deletePendingBoardImage(environmentId: EnvironmentId, attachmentId: string): void {
  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
  deletePendingAttachmentUpload({
    registry: appAtomRegistry,
    remove: attachmentEnvironment.remove,
    environmentId,
    attachmentId,
  });
}

export function useBoardImageUploads(environmentId: EnvironmentId | null) {
  const t = useT();
  const [draftImages, setDraftImages] = useState<ReadonlyArray<BoardDraftImage>>([]);
  const draftImagesRef = useRef(draftImages);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const environmentIdRef = useRef(environmentId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks latest upload entries for unmount cleanup and async callbacks
  useEffect(() => {
    draftImagesRef.current = draftImages;
  }, [draftImages]);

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
      for (const image of draftImagesRef.current) {
        URL.revokeObjectURL(image.previewUrl);
        if (envId !== null && image.attachmentId !== undefined) {
          deletePendingBoardImage(envId, image.attachmentId);
        }
      }
    },
    [],
  );

  const runUpload = (item: {
    readonly localId: string;
    readonly file: File;
    readonly name: string;
    readonly mimeType: (typeof PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES)[number];
  }) => {
    const envId = environmentIdRef.current;
    if (envId === null) return;
    controllersRef.current.get(item.localId)?.abort();
    const controller = new AbortController();
    controllersRef.current.set(item.localId, controller);

    void uploadBoardImage({
      environmentId: envId,
      file: item.file,
      name: item.name,
      mimeType: item.mimeType,
      signal: controller.signal,
    }).then((result) => {
      if (controllersRef.current.get(item.localId) !== controller) return;
      controllersRef.current.delete(item.localId);
      if (controller.signal.aborted) return;
      setDraftImages((prev) =>
        prev.map((entry) => {
          if (entry.localId !== item.localId) return entry;
          if (result.ok) {
            return {
              ...entry,
              status: "ready",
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
    if (environmentIdRef.current === null || rawFiles.length === 0) return;
    const currentTotal = draftImagesRef.current.length + existingSavedCount;
    const availableSlots = Math.max(0, FORK_BOARD_MAX_ATTACHMENTS - currentTotal);
    if (availableSlots === 0) {
      toastManager.add({
        type: "warning",
        title: t("At most {count} images per task", { count: FORK_BOARD_MAX_ATTACHMENTS }),
      });
      return;
    }

    const accepted = rawFiles.slice(0, availableSlots);
    if (rawFiles.length > availableSlots) {
      toastManager.add({
        type: "warning",
        title: t("At most {count} images per task", { count: FORK_BOARD_MAX_ATTACHMENTS }),
      });
    }

    for (const rawFile of accepted) {
      const normalized = normalizeComposerImageFileMimeType(rawFile);
      if (classifyComposerAttachmentFile(normalized) !== "image") {
        toastManager.add({ type: "warning", title: t("Unsupported image format") });
        continue;
      }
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
      const localId = nextDraftImageId();
      const name = prepared.file.name.trim() || `image.${mimeType.split("/")[1] ?? "png"}`;
      const previewUrl = URL.createObjectURL(prepared.file);
      const entry: BoardDraftImage = {
        localId,
        file: prepared.file,
        previewUrl,
        name,
        mimeType,
        sizeBytes: prepared.file.size,
        status: "uploading",
      };
      setDraftImages((prev) => [...prev, entry]);
      runUpload({ localId, file: prepared.file, name, mimeType });
    }
  };

  const retryImage = (localId: string) => {
    const target = draftImagesRef.current.find((entry) => entry.localId === localId);
    if (!target) return;
    const mimeType = supportedBoardImageMimeType(target.mimeType);
    if (mimeType === null) return;
    setDraftImages((prev) =>
      prev.map((entry) =>
        entry.localId === localId
          ? { ...entry, status: "uploading", errorMessage: undefined }
          : entry,
      ),
    );
    runUpload({ localId, file: target.file, name: target.name, mimeType });
  };

  const removeImage = (localId: string) => {
    controllersRef.current.get(localId)?.abort();
    controllersRef.current.delete(localId);
    const target = draftImagesRef.current.find((entry) => entry.localId === localId);
    if (target) {
      URL.revokeObjectURL(target.previewUrl);
      if (environmentIdRef.current !== null && target.attachmentId !== undefined) {
        deletePendingBoardImage(environmentIdRef.current, target.attachmentId);
      }
    }
    setDraftImages((prev) => prev.filter((entry) => entry.localId !== localId));
  };

  const clearImages = (options?: { readonly keepUploadedOnServer?: boolean }) => {
    for (const controller of controllersRef.current.values()) {
      controller.abort();
    }
    controllersRef.current.clear();
    const envId = environmentIdRef.current;
    for (const image of draftImagesRef.current) {
      URL.revokeObjectURL(image.previewUrl);
      if (!options?.keepUploadedOnServer && envId !== null && image.attachmentId !== undefined) {
        deletePendingBoardImage(envId, image.attachmentId);
      }
    }
    setDraftImages([]);
  };

  const toReadyAttachments = (): ReadonlyArray<ForkBoardAttachment> =>
    draftImagesRef.current.flatMap((image) =>
      image.status === "ready" && image.attachmentId !== undefined
        ? [
            {
              type: "image" as const,
              id: image.attachmentId,
              name: image.name,
              mimeType: image.mimeType,
              sizeBytes: image.sizeBytes,
            },
          ]
        : [],
    );

  const hasUploading = draftImages.some((image) => image.status === "uploading");
  const hasFailed = draftImages.some((image) => image.status === "failed");

  return {
    draftImages,
    hasUploading,
    hasFailed,
    addFiles,
    retryImage,
    removeImage,
    clearImages,
    toReadyAttachments,
  };
}

interface BoardDraftImageStripProps {
  readonly images: ReadonlyArray<BoardDraftImage>;
  readonly onRemove: (localId: string) => void;
  readonly onRetry: (localId: string) => void;
}

export function BoardDraftImageStrip({ images, onRemove, onRetry }: BoardDraftImageStripProps) {
  const t = useT();
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);

  if (images.length === 0) return null;

  const openPreview = (index: number) => {
    setPreview({
      images: images.map((item) => ({
        src: item.previewUrl,
        name: item.name,
        mimeType: item.mimeType,
      })),
      index,
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2" data-board-draft-images="">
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
              onClick={() => openPreview(index)}
              aria-label={image.name}
              className="block size-full cursor-zoom-in focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring outline-none"
            >
              <AttachmentImage
                src={image.previewUrl}
                alt={image.name}
                name={image.name}
                mimeType={image.mimeType}
                className="size-full object-cover"
              />
            </button>

            {image.status === "uploading" ? (
              <div
                aria-label={t("Uploading…")}
                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-xs"
              >
                <Loader2Icon className="size-4 animate-spin text-foreground" />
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
                aria-label={t("Remove image")}
                onClick={() => onRemove(image.localId)}
              >
                <XIcon className="size-3" />
              </Button>
            </div>
          </div>
        ))}
      </div>

      {preview !== null ? (
        <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />
      ) : null}
    </>
  );
}

interface BoardSavedImageGalleryProps {
  readonly environmentId: EnvironmentId | null;
  readonly attachments: ReadonlyArray<ForkBoardAttachment>;
  readonly editable?: boolean | undefined;
  readonly onRemove?: ((attachmentId: string) => void) | undefined;
}

export function BoardSavedImageGallery({
  environmentId,
  attachments,
  editable = false,
  onRemove,
}: BoardSavedImageGalleryProps) {
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);

  if (attachments.length === 0 || environmentId === null) return null;

  return (
    <BoardSavedImageGalleryInner
      environmentId={environmentId}
      attachments={attachments}
      editable={editable}
      onRemove={onRemove}
      preview={preview}
      setPreview={setPreview}
    />
  );
}

function BoardSavedImageGalleryInner({
  environmentId,
  attachments,
  editable,
  onRemove,
  preview,
  setPreview,
}: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ForkBoardAttachment>;
  readonly editable: boolean;
  readonly onRemove?: ((attachmentId: string) => void) | undefined;
  readonly preview: ExpandedImagePreview | null;
  readonly setPreview: (next: ExpandedImagePreview | null) => void;
}) {
  const resources = attachments.map((att) => ({
    _tag: "attachment" as const,
    attachmentId: att.id,
    fileName: att.name,
    mimeType: att.mimeType,
  }));
  const urls = useAssetUrls(environmentId, resources);

  const openPreview = (index: number) => {
    setPreview({
      images: attachments.map((att, itemIndex) => ({
        src: urls[itemIndex] ?? null,
        name: att.name,
        mimeType: att.mimeType,
        actionsSource: {
          kind: "image",
          name: att.name,
          src: urls[itemIndex] ?? null,
          asset: {
            environmentId,
            resource: resources[itemIndex]!,
          },
        },
      })),
      index,
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-start gap-2.5" data-board-saved-images="">
        {attachments.map((attachment, index) => (
          <SavedImageTile
            key={attachment.id}
            environmentId={environmentId}
            attachment={attachment}
            editable={editable}
            onOpen={() => openPreview(index)}
            onRemove={onRemove ? () => onRemove(attachment.id) : undefined}
          />
        ))}
      </div>

      {preview !== null ? (
        <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />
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
  readonly attachment: ForkBoardAttachment;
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
            aria-label={t("Remove image")}
            onClick={onRemove}
          >
            <XIcon className="size-3" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
