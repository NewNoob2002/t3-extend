import { describe, expect, it } from "vite-plus/test";
import {
  buildCursorRemoteTunnelUrl,
  isLoopbackTcpipDestination,
  isValidRemoteCursorSshAlias,
  remoteCursorSshAlias,
} from "./forkRemoteCursorSsh.ts";

describe("forkRemoteCursorSsh", () => {
  it("builds deterministic, OpenSSH-safe t3x- aliases", () => {
    const a = remoteCursorSshAlias("env-1", "Mac Studio");
    const b = remoteCursorSshAlias("env-1", "Mac Studio");
    const c = remoteCursorSshAlias("env-2", "Mac Studio");
    const nonAscii = remoteCursorSshAlias("env-3", "公司开发机");

    expect(a).toBe(b);
    expect(a).toMatch(/^t3x-mac-studio-[0-9a-f]{8}$/);
    expect(c).not.toBe(a);
    expect(nonAscii).toMatch(/^t3x-[0-9a-f]{8}$/);
    expect(isValidRemoteCursorSshAlias(a)).toBe(true);
    expect(isValidRemoteCursorSshAlias(nonAscii)).toBe(true);
    expect(isValidRemoteCursorSshAlias("other-host")).toBe(false);
    expect(isValidRemoteCursorSshAlias("t3x-bad host")).toBe(false);
  });

  it("builds cursor:// hex-JSON authority URLs with isolated key and known_hosts", () => {
    const fileUrl = buildCursorRemoteTunnelUrl({
      alias: "t3x-box-12345678",
      localPort: 54321,
      username: "alice",
      identityFile: "/Users/me/.t3extend/remote-cursor-ssh/id_ed25519",
      knownHostsFile: "/Users/me/.t3extend/remote-cursor-ssh/known_hosts",
      absolutePath: "/home/alice/my repo/main.ts",
      isFile: true,
    });

    expect(fileUrl.startsWith("cursor://vscode-remote/ssh-remote+")).toBe(true);
    expect(fileUrl.endsWith("/home/alice/my%20repo/main.ts:1:1")).toBe(true);

    const parsed = new URL(fileUrl);
    const hex = parsed.pathname.slice("/ssh-remote+".length, parsed.pathname.indexOf("/home/"));
    const decoded = JSON.parse(Buffer.from(hex, "hex").toString("utf8"));
    expect(decoded).toEqual({
      hostName: "t3x-box-12345678",
      user: "alice",
      userInDestination: true,
      port: 54321,
      sshArgs: [
        "-o",
        "HostName=127.0.0.1",
        "-o",
        "HostKeyAlias=t3x-box-12345678",
        "-i",
        "/Users/me/.t3extend/remote-cursor-ssh/id_ed25519",
        "-o",
        "IdentitiesOnly=yes",
        "-o",
        "UserKnownHostsFile=/Users/me/.t3extend/remote-cursor-ssh/known_hosts",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ServerAliveCountMax=3",
      ],
    });

    const folderUrl = buildCursorRemoteTunnelUrl({
      alias: "t3x-box-12345678",
      localPort: 54321,
      identityFile: "/tmp/k",
      knownHostsFile: "/tmp/kh",
      absolutePath: "/home/alice/project",
      isFile: false,
    });
    expect(folderUrl.endsWith("/home/alice/project?windowId=_blank")).toBe(true);
  });

  it("restricts direct-tcpip destinations to loopback only", () => {
    expect(isLoopbackTcpipDestination("127.0.0.1")).toBe(true);
    expect(isLoopbackTcpipDestination("127.0.1.1")).toBe(true);
    expect(isLoopbackTcpipDestination("::1")).toBe(true);
    expect(isLoopbackTcpipDestination("[::1]")).toBe(true);
    expect(isLoopbackTcpipDestination("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopbackTcpipDestination("localhost")).toBe(true);
    expect(isLoopbackTcpipDestination("localhost.")).toBe(true);

    expect(isLoopbackTcpipDestination("0.0.0.0")).toBe(false);
    expect(isLoopbackTcpipDestination("10.0.0.1")).toBe(false);
    expect(isLoopbackTcpipDestination("192.168.1.1")).toBe(false);
    expect(isLoopbackTcpipDestination("169.254.169.254")).toBe(false);
    expect(isLoopbackTcpipDestination("example.com")).toBe(false);
    expect(isLoopbackTcpipDestination("127.0.0.256")).toBe(false);
  });
});
