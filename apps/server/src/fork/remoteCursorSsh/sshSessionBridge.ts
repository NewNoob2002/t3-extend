// fork: pure Node bridge between an upgraded Effect Socket and an in-process ssh2.Server.
// oxlint-disable effecttsgo/node-builtin-import -- ssh2 operates directly on Node streams, net sockets, crypto, and child processes.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodeStream from "node:stream";
import ssh2, { type ParsedKey, type ServerChannel, type TcpConnectionDetails } from "ssh2";
import { isLoopbackTcpipDestination } from "@t3tools/shared/forkRemoteCursorSsh";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import type * as Socket from "effect/socket/Socket";

const { Server: SshServer, utils: sshUtils } = ssh2;

const MAX_PUBLIC_KEY_HEADER_LENGTH = 2048;
const MAX_SESSION_ENV_VARS = 64;
const MAX_SESSION_ENV_VALUE_LENGTH = 4096;
const FORWARD_CONNECT_TIMEOUT_MS = 10_000;
const SEND_HIGH_WATER_BYTES = 1024 * 1024;
const ALLOWED_ENV_NAME =
  /^(?:LANG|LC_[A-Z0-9_]+|TERM|COLORTERM|VSCODE_[A-Z0-9_]+|CURSOR_[A-Z0-9_]+)$/;

const DEFAULT_POSIX_PATH_SEGMENTS = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
];

export function parseAuthorizedPublicKeyHeader(header: string | undefined): ParsedKey | null {
  if (typeof header !== "string") return null;
  const trimmed = header.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PUBLIC_KEY_HEADER_LENGTH) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(trimmed, "base64url").toString("utf8").trim();
  } catch {
    return null;
  }
  if (decoded.length === 0 || decoded.includes("\n") || decoded.includes("\r")) return null;
  const parsed = sshUtils.parseKey(decoded);
  if (parsed instanceof Error || Array.isArray(parsed)) return null;
  if (typeof parsed.getPublicSSH !== "function" || typeof parsed.verify !== "function") {
    return null;
  }
  return parsed;
}

export function generateEd25519HostKeyPem(): string {
  return sshUtils.generateKeyPairSync("ed25519").private;
}

function buildRemoteShellEnv(extraEnv: Record<string, string>): Record<string, string> {
  const userInfo = NodeOS.userInfo();
  const existingPath = (process.env.PATH ?? "").split(":").filter((segment) => segment.length > 0);
  const pathSegments = [...new Set([...existingPath, ...DEFAULT_POSIX_PATH_SEGMENTS])];
  return {
    PATH: pathSegments.join(":"),
    HOME: process.env.HOME || userInfo.homedir,
    USER: process.env.USER || userInfo.username,
    LOGNAME: process.env.LOGNAME || userInfo.username,
    SHELL: process.env.SHELL || userInfo.shell || "/bin/sh",
    LANG: process.env.LANG || "en_US.UTF-8",
    TMPDIR: process.env.TMPDIR || NodeOS.tmpdir(),
    ...extraEnv,
  };
}

function pipeBidirectional(
  channel: ServerChannel,
  socket: NodeNet.Socket,
  activeSockets: Set<NodeNet.Socket>,
): void {
  activeSockets.add(socket);
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    activeSockets.delete(socket);
    channel.destroy();
    socket.destroy();
  };

  channel.on("data", (chunk: Buffer) => {
    if (!socket.destroyed && socket.writable) {
      if (!socket.write(chunk)) {
        channel.pause();
        socket.once("drain", () => {
          if (!channel.destroyed) channel.resume();
        });
      }
    }
  });
  channel.on("end", () => {
    if (!socket.destroyed && socket.writable) socket.end();
  });
  channel.on("error", cleanup);
  channel.on("close", () => {
    activeSockets.delete(socket);
    if (!socket.destroyed) socket.destroy();
  });

  socket.on("data", (chunk: Buffer) => {
    if (!channel.destroyed && channel.writable) {
      if (!channel.write(chunk)) {
        socket.pause();
        channel.once("drain", () => {
          if (!socket.destroyed) socket.resume();
        });
      }
    }
  });
  socket.on("end", () => {
    if (!channel.destroyed && channel.writable) channel.end();
  });
  socket.on("error", cleanup);
  socket.on("close", () => {
    activeSockets.delete(socket);
    if (!channel.destroyed) channel.close();
  });
}

function wireChildProcess(
  stream: ServerChannel,
  child: NodeChildProcess.ChildProcess,
  activeChildren: Set<NodeChildProcess.ChildProcess>,
): void {
  activeChildren.add(child);
  let exited = false;

  stream.on("data", (chunk: Buffer) => {
    if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
      if (!child.stdin.write(chunk)) {
        stream.pause();
        child.stdin.once("drain", () => {
          if (!stream.destroyed) stream.resume();
        });
      }
    }
  });
  const endChildStdin = () => {
    if (child.stdin && !child.stdin.destroyed) child.stdin.end();
  };
  stream.on("eof", endChildStdin);
  stream.on("end", endChildStdin);
  stream.on("close", () => {
    if (!exited) {
      child.kill("SIGTERM");
    }
  });

  child.stdout?.on("data", (chunk: Buffer) => {
    if (!stream.destroyed && stream.writable) {
      if (!stream.write(chunk)) {
        child.stdout?.pause();
        stream.once("drain", () => {
          if (!child.killed) child.stdout?.resume();
        });
      }
    }
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    if (!stream.destroyed && stream.stderr.writable) {
      stream.stderr.write(chunk);
    }
  });
  child.on("error", () => {
    activeChildren.delete(child);
    exited = true;
    if (!stream.destroyed) {
      stream.exit(127);
      stream.end();
    }
  });
  child.on("close", (code, signal) => {
    activeChildren.delete(child);
    exited = true;
    if (!stream.destroyed) {
      if (signal) stream.exit(signal, false, "");
      else stream.exit(code ?? 0);
      stream.end();
    }
  });
}

interface SshDuplexSocket extends NodeStream.Duplex {
  remoteAddress: string;
  remoteFamily: string;
  remotePort: number;
}

const waitSocketDrained = (connection: NodeNet.Socket): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    if (connection.writableLength <= SEND_HIGH_WATER_BYTES || connection.destroyed) {
      return resume(Effect.void);
    }
    const stop = () => connection.off("drain", done).off("close", done);
    const done = () => {
      stop();
      resume(Effect.void);
    };
    connection.on("drain", done).on("close", done);
    return Effect.sync(stop);
  });

export interface RunInjectedSshSessionInput {
  readonly socket: Socket.Socket;
  readonly underlyingConnection: NodeNet.Socket;
  readonly hostKeyPem: string;
  readonly allowedPublicKey: ParsedKey;
  readonly servedPort: number | undefined;
  readonly remoteAddress: string;
  readonly remoteFamily: string;
  readonly remotePort: number;
}

/**
 * Runs a single in-process `ssh2.Server` session over an upgraded WebSocket without binding any
 * listening socket. Interrupting this effect tears down the SSH stream, active shells, and forwards.
 */
export const runInjectedSshSession = Effect.fn("ForkRemoteCursorSsh.runInjectedSshSession")(
  function* (input: RunInjectedSshSessionInput) {
    const reader = yield* input.socket.reader;
    const writer = yield* input.socket.writer;
    const done = yield* Deferred.make<void>();
    const activeChildren = new Set<NodeChildProcess.ChildProcess>();
    const activeSockets = new Set<NodeNet.Socket>();

    const cleanupResources = () => {
      for (const child of activeChildren) {
        child.kill("SIGTERM");
      }
      activeChildren.clear();
      for (const sock of activeSockets) {
        if (!sock.destroyed) sock.destroy();
      }
      activeSockets.clear();
    };

    const allowedRaw = input.allowedPublicKey.getPublicSSH();
    const sshServer = new SshServer(
      {
        hostKeys: [input.hostKeyPem],
        ident: "OpenSSH_9.9_t3x",
      },
      (client) => {
        client.on("authentication", (ctx) => {
          if (ctx.method !== "publickey") {
            ctx.reject(["publickey"]);
            return;
          }
          if (ctx.key.algo !== input.allowedPublicKey.type) {
            ctx.reject(["publickey"]);
            return;
          }
          if (
            ctx.key.data.length !== allowedRaw.length ||
            !NodeCrypto.timingSafeEqual(ctx.key.data, allowedRaw)
          ) {
            ctx.reject(["publickey"]);
            return;
          }
          if (ctx.signature) {
            if (!ctx.blob) {
              ctx.reject(["publickey"]);
              return;
            }
            const verified = input.allowedPublicKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo);
            if (verified !== true) {
              ctx.reject(["publickey"]);
              return;
            }
          }
          ctx.accept();
        });

        client.on("ready", () => {
          client.on("session", (accept) => {
            const session = accept();
            const sessionEnv: Record<string, string> = {};
            let envCount = 0;

            session.on("env", (acceptEnv, rejectEnv, info) => {
              if (
                ALLOWED_ENV_NAME.test(info.key) &&
                info.val.length <= MAX_SESSION_ENV_VALUE_LENGTH &&
                (Object.hasOwn(sessionEnv, info.key) || envCount < MAX_SESSION_ENV_VARS)
              ) {
                if (!Object.hasOwn(sessionEnv, info.key)) envCount++;
                sessionEnv[info.key] = info.val;
                acceptEnv?.();
                return;
              }
              rejectEnv?.();
            });

            session.on("pty", (_acceptPty, rejectPty) => {
              // Cursor Remote-SSH uses -T (no PTY).
              rejectPty?.();
            });

            session.on("exec", (acceptExec, _rejectExec, info) => {
              const stream = acceptExec();
              const env = buildRemoteShellEnv(sessionEnv);
              const child = NodeChildProcess.spawn("/bin/sh", ["-c", info.command], {
                cwd: env.HOME,
                env,
                stdio: ["pipe", "pipe", "pipe"],
              });
              wireChildProcess(stream, child, activeChildren);
            });

            session.on("shell", (acceptShell) => {
              const stream = acceptShell();
              const env = buildRemoteShellEnv(sessionEnv);
              const child = NodeChildProcess.spawn("/bin/sh", [], {
                cwd: env.HOME,
                env,
                stdio: ["pipe", "pipe", "pipe"],
              });
              wireChildProcess(stream, child, activeChildren);
            });
          });

          client.on("tcpip", (accept, reject, info: TcpConnectionDetails) => {
            if (
              !isLoopbackTcpipDestination(info.destIP) ||
              (input.servedPort !== undefined && info.destPort === input.servedPort)
            ) {
              reject();
              return;
            }
            const host = info.destIP.replace(/^\[|\]$/g, "");
            const sock = NodeNet.connect({
              host: host === "localhost" ? "127.0.0.1" : host,
              port: info.destPort,
              allowHalfOpen: true,
            });
            sock.setTimeout(FORWARD_CONNECT_TIMEOUT_MS, () => {
              sock.destroy();
            });
            let accepted = false;
            sock.once("connect", () => {
              sock.setTimeout(0);
              accepted = true;
              const channel = accept();
              pipeBidirectional(channel, sock, activeSockets);
            });
            sock.once("error", () => {
              if (!accepted) reject();
            });
          });

          client.on("openssh.streamlocal", (accept, reject, info: { socketPath: string }) => {
            const sock = NodeNet.connect({
              path: info.socketPath,
              allowHalfOpen: true,
            });
            sock.setTimeout(FORWARD_CONNECT_TIMEOUT_MS, () => {
              sock.destroy();
            });
            let accepted = false;
            sock.once("connect", () => {
              sock.setTimeout(0);
              accepted = true;
              const channel = accept();
              pipeBidirectional(channel, sock, activeSockets);
            });
            sock.once("error", () => {
              if (!accepted) reject();
            });
          });
        });

        client.on("error", () => {
          cleanupResources();
          Deferred.doneUnsafe(done, Exit.void);
        });
        client.on("close", () => {
          cleanupResources();
          Deferred.doneUnsafe(done, Exit.void);
        });
      },
    );

    const outgoing = yield* Queue.unbounded<{
      readonly bytes: Uint8Array;
      readonly callback: (error?: Error | null) => void;
    }>();

    const duplex = Object.assign(
      new NodeStream.Duplex({
        read() {},
        write(chunk: Buffer | Uint8Array, _encoding, callback) {
          const bytes = chunk instanceof Uint8Array ? chunk : Buffer.from(chunk);
          if (!Queue.offerUnsafe(outgoing, { bytes, callback })) {
            callback(new Error("SSH tunnel outgoing queue closed."));
          }
        },
        final(callback) {
          Deferred.doneUnsafe(done, Exit.void);
          callback();
        },
      }),
      {
        remoteAddress: input.remoteAddress,
        remoteFamily: input.remoteFamily,
        remotePort: input.remotePort,
      },
    ) as SshDuplexSocket;

    duplex.on("error", () => {
      Deferred.doneUnsafe(done, Exit.void);
    });
    duplex.on("close", () => {
      Deferred.doneUnsafe(done, Exit.void);
    });

    const pumpOutgoing = Effect.fnUntraced(function* () {
      while (true) {
        const next = yield* Queue.take(outgoing);
        const result = yield* writer
          .write(next.bytes)
          .pipe(Effect.andThen(waitSocketDrained(input.underlyingConnection)), Effect.result);
        if (result._tag === "Success") {
          next.callback();
        } else {
          next.callback(
            result.failure instanceof Error ? result.failure : new Error(String(result.failure)),
          );
          return;
        }
      }
    });

    const pumpIncoming = Effect.fnUntraced(function* () {
      while (!duplex.destroyed) {
        const chunks = yield* reader.pull;
        for (const chunk of chunks) {
          if (duplex.destroyed) return;
          if (!duplex.push(chunk)) {
            yield* Effect.callback<void>((resume) => {
              const onReady = () => {
                duplex.off("resume", onReady).off("close", onReady);
                resume(Effect.void);
              };
              duplex.on("resume", onReady).on("close", onReady);
              return Effect.sync(() => {
                duplex.off("resume", onReady).off("close", onReady);
              });
            });
          }
        }
      }
    });

    const writerFiber = yield* pumpOutgoing().pipe(
      Effect.ensuring(Effect.sync(() => Deferred.doneUnsafe(done, Exit.void))),
      Effect.ignoreCause,
      Effect.forkScoped,
    );

    (sshServer as unknown as { injectSocket: (socket: NodeStream.Duplex) => void }).injectSocket(
      duplex,
    );

    const readerFiber = yield* pumpIncoming().pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (!duplex.destroyed) {
            duplex.push(null);
            duplex.destroy();
          }
          Deferred.doneUnsafe(done, Exit.void);
        }),
      ),
      Effect.ignoreCause,
      Effect.forkScoped,
    );

    yield* Deferred.await(done).pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          cleanupResources();
          yield* Queue.shutdown(outgoing);
          if (!duplex.destroyed) duplex.destroy();
          yield* Fiber.interrupt(readerFiber);
          yield* Fiber.interrupt(writerFiber);
          sshServer.close();
        }),
      ),
    );
  },
);
