// fork: built-in remote Cursor SSH tunnel over T3's existing authenticated WebSocket connection.
import { FORK } from "./forkIdentity.ts";

export const REMOTE_CURSOR_SSH_ROUTE = "/api/fork/remote-ssh";
export const REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER = "x-t3x-ssh-public-key";
export const REMOTE_CURSOR_SSH_DISABLED_HEADER = "x-t3x-remote-ssh-disabled";
export const REMOTE_CURSOR_SSH_UNSUPPORTED_HEADER = "x-t3x-remote-ssh-unsupported";
export const REMOTE_CURSOR_SSH_BRIDGE_GLOBAL = "t3xRemoteCursorBridge";

export interface RemoteCursorSshOpenInput {
  readonly environmentId: string;
  readonly alias: string;
  readonly username?: string | undefined;
  readonly absolutePath: string;
  readonly isFile?: boolean | undefined;
}

export interface RemoteCursorSshAccessRequest {
  readonly requestId: string;
  readonly environmentId: string;
}

export interface RemoteCursorSshBridge {
  readonly openInCursor: (input: RemoteCursorSshOpenInput) => Promise<boolean>;
  readonly onAccessRequest: (
    listener: (request: RemoteCursorSshAccessRequest) => void,
  ) => () => void;
  readonly resolveAccess: (requestId: string, url: string | null) => Promise<void>;
  readonly syncEnvironments: (environmentIds: ReadonlyArray<string>) => Promise<void>;
}

function fnv1a32Hex(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function sanitizeAliasSegment(label: string | null | undefined): string {
  if (!label) return "";
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20)
    .replace(/-+$/g, "");
}

/**
 * Builds a collision-free, OpenSSH-safe host alias under the fork's `t3x-` namespace.
 * Always ends with a deterministic hash derived from `environmentId` so environments with
 * identical or non-ASCII labels never collide in Cursor or `known_hosts`.
 */
export function remoteCursorSshAlias(environmentId: string, label?: string | null): string {
  const hash = fnv1a32Hex(environmentId).slice(0, 8);
  const slug = sanitizeAliasSegment(label);
  return slug.length > 0 ? `${FORK.cliCommand}-${slug}-${hash}` : `${FORK.cliCommand}-${hash}`;
}

export function isValidRemoteCursorSshAlias(alias: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,62}$/.test(alias) && alias.startsWith(`${FORK.cliCommand}-`);
}

function utf8ToHex(text: string): string {
  return Array.from(new TextEncoder().encode(text), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * Builds a `cursor://vscode-remote/ssh-remote+<hex-json>...` URI understood by
 * `anysphere.remote-ssh` without touching the user's `~/.ssh/config` or `~/.ssh/known_hosts`.
 */
export function buildCursorRemoteTunnelUrl(input: {
  readonly alias: string;
  readonly localPort: number;
  readonly username?: string | undefined;
  readonly identityFile: string;
  readonly knownHostsFile: string;
  readonly absolutePath: string;
  readonly isFile?: boolean | undefined;
}): string {
  const sshArgs = [
    "-o",
    "HostName=127.0.0.1",
    "-o",
    `HostKeyAlias=${input.alias}`,
    "-i",
    input.identityFile,
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    `UserKnownHostsFile=${input.knownHostsFile}`,
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-o",
    "ServerAliveInterval=30",
    "-o",
    "ServerAliveCountMax=3",
  ];

  const trimmedUser = input.username?.trim();
  const authority = {
    hostName: input.alias,
    ...(trimmedUser ? { user: trimmedUser, userInDestination: true } : {}),
    port: input.localPort,
    sshArgs,
  };

  const posixPath = input.absolutePath.replaceAll("\\", "/");
  const rootedPath = posixPath.startsWith("/") ? posixPath : `/${posixPath}`;
  const encodedPath = rootedPath.split("/").map(encodeURIComponent).join("/");
  const hexAuthority = utf8ToHex(JSON.stringify(authority));

  return `cursor://vscode-remote/ssh-remote+${hexAuthority}${encodedPath}${input.isFile ? ":1:1" : "?windowId=_blank"}`;
}

/** Only loopback targets may be dialled over SSH `direct-tcpip` forwarding. */
export function isLoopbackTcpipDestination(host: string): boolean {
  const normalized = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (normalized === "localhost" || normalized === "::1") return true;
  const ipv4 = normalized.startsWith("::ffff:") ? normalized.slice("::ffff:".length) : normalized;
  const parts = ipv4.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : -1));
  return octets[0] === 127 && octets.every((octet) => octet >= 0 && octet <= 255);
}
