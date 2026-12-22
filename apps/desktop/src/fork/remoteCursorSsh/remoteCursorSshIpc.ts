// fork: IPC handlers for the desktop built-in remote Cursor SSH tunnel.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { getDesktopUrl } from "../../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import { isMainRendererSender } from "../../selfHost/selfHostIpc.ts";
import * as DesktopRemoteCursorSsh from "./DesktopRemoteCursorSsh.ts";
import {
  REMOTE_CURSOR_SSH_ACCESS_RESPONSE_CHANNEL,
  REMOTE_CURSOR_SSH_OPEN_CHANNEL,
  REMOTE_CURSOR_SSH_SYNC_ENVIRONMENTS_CHANNEL,
} from "./channels.ts";

class RemoteCursorSshIpcUntrustedSenderError extends Schema.TaggedError<RemoteCursorSshIpcUntrustedSenderError>()(
  "RemoteCursorSshIpcUntrustedSenderError",
  {},
) {
  override get message(): string {
    return "Remote Cursor SSH tunnel IPC is only available to the main app window.";
  }
}

const ensureMainRendererSender = Effect.fn("desktop.ipc.remoteCursorSsh.ensureMainRenderer")(
  function* (event: DesktopIpc.DesktopIpcInvokeEvent | undefined) {
    const main = yield* (yield* ElectronWindow.ElectronWindow).main;
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const webContents = Option.isSome(main) ? main.value.webContents : undefined;
    const trusted = isMainRendererSender({
      event,
      main: webContents === undefined || webContents.isDestroyed() ? undefined : webContents,
      applicationUrl: getDesktopUrl(environment.isDevelopment),
    });
    if (!trusted) {
      yield* Effect.logWarning("rejected remote Cursor SSH IPC from an untrusted sender", {
        senderId: event?.sender.id,
      });
      return yield* new RemoteCursorSshIpcUntrustedSenderError();
    }
  },
);

const openInCursor = DesktopIpc.makeIpcMethod({
  channel: REMOTE_CURSOR_SSH_OPEN_CHANNEL,
  payload: Schema.Struct({
    environmentId: Schema.String,
    alias: Schema.String,
    username: Schema.optional(Schema.String),
    absolutePath: Schema.String,
    isFile: Schema.optional(Schema.Boolean),
  }),
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.remoteCursorSsh.openInCursor")(function* (input, event) {
    yield* ensureMainRendererSender(event);
    return yield* (yield* DesktopRemoteCursorSsh.DesktopRemoteCursorSsh).openInCursor(input);
  }),
});

const resolveAccess = DesktopIpc.makeIpcMethod({
  channel: REMOTE_CURSOR_SSH_ACCESS_RESPONSE_CHANNEL,
  payload: Schema.Struct({
    requestId: Schema.String,
    url: Schema.NullOr(Schema.String),
  }),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.remoteCursorSsh.resolveAccess")(function* (input, event) {
    yield* ensureMainRendererSender(event);
    return yield* (yield* DesktopRemoteCursorSsh.DesktopRemoteCursorSsh).resolveAccess(input);
  }),
});

const syncEnvironments = DesktopIpc.makeIpcMethod({
  channel: REMOTE_CURSOR_SSH_SYNC_ENVIRONMENTS_CHANNEL,
  payload: Schema.Array(Schema.String),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.remoteCursorSsh.syncEnvironments")(
    function* (environmentIds, event) {
      yield* ensureMainRendererSender(event);
      return yield* (yield* DesktopRemoteCursorSsh.DesktopRemoteCursorSsh).syncEnvironments(
        environmentIds,
      );
    },
  ),
});

export const installRemoteCursorSshIpc = Effect.fn("desktop.ipc.remoteCursorSsh.install")(
  function* () {
    const ipc = yield* DesktopIpc.DesktopIpc;
    yield* ipc.handle(openInCursor);
    yield* ipc.handle(resolveAccess);
    yield* ipc.handle(syncEnvironments);
  },
);
