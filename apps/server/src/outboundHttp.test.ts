// oxlint-disable-next-line effecttsgo/node-builtin-import -- The test serves a plain HTTP proxy.
import * as NodeHttp from "node:http";
import * as NodeHttp2 from "node:http2";
import * as NodeNet from "node:net";
import * as NodeTls from "node:tls";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as Undici from "undici";
import { afterAll, afterEach, beforeAll, describe, expect } from "vite-plus/test";

import {
  builtinFetchUsesHttp2,
  ignoreMacosTypeOfServiceEinval,
  installHttp1FetchDispatcher,
  makeHttp1Dispatcher,
  resolveOutboundEnvProxy,
  syncOutboundFetchProxy,
} from "./outboundHttp.ts";

// Non-secret, self-signed 127.0.0.1 certificate, valid until 2126; ALPN h2 requires TLS.
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg3EwCztQysKTvzdcR
g0LWq+axzUd4tHi9PyMdqh7PlGShRANCAARfQpoLgv/tOsHWCLriDza7Ruaey2b7
mR/nS6mLu6W7+agkEqDm0mE3F/ngpPjL4Jj0IGadeMcKNKFRSBgiLdfn
-----END PRIVATE KEY-----
`;
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIBsDCCAVagAwIBAgIUWbn2Wt5kTxii1UU57NJMt/wTaUgwCgYIKoZIzj0EAwIw
JDEiMCAGA1UEAwwZdDNjb2RlIG91dGJvdW5kIGh0dHAgdGVzdDAgFw0yNjEwMTEy
MjQyMzZaGA8yMTI2MDkxNzIyNDIzNlowJDEiMCAGA1UEAwwZdDNjb2RlIG91dGJv
dW5kIGh0dHAgdGVzdDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABF9CmguC/+06
wdYIuuIPNrtG5p7LZvuZH+dLqYu7pbv5qCQSoObSYTcX+eCk+MvgmPQgZp14xwo0
oVFIGCIt1+ejZDBiMB0GA1UdDgQWBBSsekAc30Q/zdIE/tvVDQKJL5oiCDAfBgNV
HSMEGDAWgBSsekAc30Q/zdIE/tvVDQKJL5oiCDAPBgNVHRMBAf8EBTADAQH/MA8G
A1UdEQQIMAaHBH8AAAEwCgYIKoZIzj0EAwIDSAAwRQIgebUrkyP56242EJB7nCV7
A+Ke/q0rNPya3fjQa9O5B+kCIQC1SfmdNaFcNJ4JINlus4FfrRnfKiADS2MIJR9f
99BN0A==
-----END CERTIFICATE-----
`;

const server = NodeHttp2.createSecureServer(
  { allowHTTP1: true, key: TEST_KEY, cert: TEST_CERT },
  (request, response) => response.end(request.httpVersion),
);
let origin = "";
const defaultCaCertificates = NodeTls.getCACertificates("default");
const defaultDispatcher = Undici.getGlobalDispatcher();
const defaultAttemptTimeout = NodeNet.getDefaultAutoSelectFamilyAttemptTimeout();

beforeAll(async () => {
  NodeTls.setDefaultCACertificates([...defaultCaCertificates, TEST_CERT]);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `https://127.0.0.1:${(server.address() as NodeNet.AddressInfo).port}/`;
});

afterEach(() => {
  syncOutboundFetchProxy({}); // fork:
  Undici.setGlobalDispatcher(defaultDispatcher);
  NodeNet.setDefaultAutoSelectFamilyAttemptTimeout(defaultAttemptTimeout);
});

afterAll(async () => {
  NodeTls.setDefaultCACertificates(defaultCaCertificates);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const versionViaGlobalDispatcher = async () => (await Undici.request(origin)).body.text();

const versionViaBuiltinFetch = () =>
  HttpClient.get(origin).pipe(
    Effect.flatMap((response) => response.text),
    Effect.provide(FetchHttpClient.layer),
  );

describe("installHttp1FetchDispatcher", () => {
  it("makes the global dispatcher negotiate HTTP/1.1 and keeps the env proxy agent", async () => {
    Undici.setGlobalDispatcher(new Undici.Agent());
    expect(await versionViaGlobalDispatcher()).toBe("2.0");

    installHttp1FetchDispatcher();
    expect(await versionViaGlobalDispatcher()).toBe("1.1");

    Undici.setGlobalDispatcher(new Undici.EnvHttpProxyAgent());
    installHttp1FetchDispatcher();
    expect(Undici.getGlobalDispatcher()).toBeInstanceOf(Undici.EnvHttpProxyAgent);
  });

  // Only bundled undici 8 (Node 26+) offers fetch h2 and can prove dispatcher replacement.
  it.effect.runIf(builtinFetchUsesHttp2(process.versions.undici))(
    "moves the built-in fetch off HTTP/2",
    () =>
      Effect.gen(function* () {
        expect(yield* versionViaBuiltinFetch()).toBe("2.0");
        installHttp1FetchDispatcher();
        expect(yield* versionViaBuiltinFetch()).toBe("1.1");
      }),
  );
});

describe("ignoreMacosTypeOfServiceEinval", () => {
  const errnoError = (code: string) =>
    Object.assign(new Error(`setTypeOfService ${code}`), { code, syscall: "setTypeOfService" });

  it("swallows only an Error with code EINVAL on macOS", () => {
    let error: unknown = errnoError("EINVAL");
    const prototype = {
      setTypeOfService(this: NodeNet.Socket, _typeOfService: number): NodeNet.Socket {
        throw error;
      },
    };
    ignoreMacosTypeOfServiceEinval("darwin", prototype);

    const socket = new NodeNet.Socket();
    expect(prototype.setTypeOfService.call(socket, 0)).toBe(socket);

    error = errnoError("EPERM");
    expect(() => prototype.setTypeOfService.call(socket, 0)).toThrow(error);

    error = { code: "EINVAL" };
    expect(() => prototype.setTypeOfService.call(socket, 0)).toThrow();
  });
});

// fork: server outbound fetch proxy resolution and dispatcher sync
describe("resolveOutboundEnvProxy", () => {
  it("resolves HTTP/HTTPS proxies with private/Tailscale bypasses and ignores non-HTTP schemes", () => {
    expect(resolveOutboundEnvProxy({})).toBeUndefined();
    expect(resolveOutboundEnvProxy({ all_proxy: "socks5h://127.0.0.1:10808" })).toBeUndefined();
    const resolved = resolveOutboundEnvProxy({
      http_proxy: "http://127.0.0.1:10808",
      HTTP_PROXY: "http://127.0.0.1:9999",
      https_proxy: "socks5://127.0.0.1:10808",
      NO_PROXY: "internal.example,198.18.0.0/15",
    });
    expect(resolved).toMatchObject({
      httpProxy: "http://127.0.0.1:10808",
      httpsProxy: "",
    });
    expect(resolved?.noProxy?.split(",")).toEqual(
      expect.arrayContaining([
        "localhost",
        ".local",
        "127.0.0.0/8",
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "100.64.0.0/10",
        "fc00::/7",
        "fe80::/10",
        "internal.example",
        "198.18.0.0/15",
      ]),
    );
    expect(
      resolveOutboundEnvProxy({
        ALL_PROXY: "http://127.0.0.1:7890",
        no_proxy: "*",
      }),
    ).toEqual({
      httpProxy: "http://127.0.0.1:7890",
      httpsProxy: "http://127.0.0.1:7890",
      noProxy: "*",
    });
  });
});

describe("syncOutboundFetchProxy", () => {
  const textViaBuiltinFetch = (url: string) =>
    HttpClient.get(url).pipe(
      Effect.flatMap((response) => response.text),
      Effect.provide(FetchHttpClient.layer),
    );

  it.effect("routes non-loopback fetch through env HTTP proxy while keeping loopback direct", () =>
    Effect.gen(function* () {
      const proxyServer = NodeHttp.createServer((request, response) => {
        response.end(`proxied ${request.url}`);
      });
      const directServer = NodeHttp.createServer((request, response) => {
        response.end(`direct ${request.url}`);
      });
      yield* Effect.acquireRelease(
        Effect.promise(async () => {
          await new Promise<void>((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
          await new Promise<void>((resolve) => directServer.listen(0, "127.0.0.1", resolve));
        }),
        () =>
          Effect.promise(async () => {
            await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
            await new Promise<void>((resolve) => directServer.close(() => resolve()));
          }),
      );

      const proxyPort = (proxyServer.address() as NodeNet.AddressInfo).port;
      const directPort = (directServer.address() as NodeNet.AddressInfo).port;
      syncOutboundFetchProxy({ http_proxy: `http://127.0.0.1:${proxyPort}` });

      expect(Undici.getGlobalDispatcher()).toBeInstanceOf(Undici.EnvHttpProxyAgent);
      expect(yield* textViaBuiltinFetch("http://example.invalid/update")).toBe(
        "proxied http://example.invalid/update",
      );
      expect(yield* textViaBuiltinFetch(`http://127.0.0.1:${directPort}/health`)).toBe(
        "direct /health",
      );

      syncOutboundFetchProxy({});
      expect(Undici.getGlobalDispatcher()).toBeInstanceOf(Undici.Agent);
    }).pipe(Effect.scoped),
  );

  it("bypasses private LAN, Tailscale, mDNS, and custom NO_PROXY CIDRs while proxying public hosts", async () => {
    const proxiedUrls: Array<string> = [];
    const directHosts: Array<string> = [];
    const proxyServer = NodeHttp.createServer((request, response) => {
      proxiedUrls.push(request.url ?? "");
      response.end(`proxied ${request.url}`);
    });
    await new Promise<void>((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
    const proxyPort = (proxyServer.address() as NodeNet.AddressInfo).port;
    const proxy = resolveOutboundEnvProxy({
      http_proxy: `http://127.0.0.1:${proxyPort}`,
      NO_PROXY: "198.18.0.0/15",
    });
    const dispatcher = makeHttp1Dispatcher(
      Undici,
      {
        connect: (options, callback) => {
          directHosts.push(options.hostname);
          callback(new Error(`direct-only:${options.hostname}`), null);
        },
      },
      proxy,
    );
    try {
      expect(dispatcher).toBeInstanceOf(Undici.EnvHttpProxyAgent);

      const publicName = await Undici.request("http://example.invalid/update", { dispatcher });
      expect(await publicName.body.text()).toBe("proxied http://example.invalid/update");
      const publicIp = await Undici.request("http://1.1.1.1/public", { dispatcher });
      expect(await publicIp.body.text()).toBe("proxied http://1.1.1.1/public");

      for (const [url, expectedHost] of [
        ["http://192.168.1.5:3773/lan", "192.168.1.5"],
        ["http://10.0.0.8:3773/rfc1918", "10.0.0.8"],
        ["http://100.64.1.2:3773/tailscale", "100.64.1.2"],
        ["http://[fd7a:115c:a1e0::1]:3773/tailscale-v6", "fd7a:115c:a1e0::1"],
        ["http://[::ffff:192.168.1.5]:3773/v4mapped", "::ffff:c0a8:105"],
        ["http://198.18.0.5:8080/custom-cidr", "198.18.0.5"],
        ["http://macmini.local:3773/mdns", "macmini.local"],
      ] as const) {
        await expect(Undici.request(url, { dispatcher })).rejects.toThrow(
          `direct-only:${expectedHost}`,
        );
      }

      expect(proxiedUrls).toEqual(["http://example.invalid/update", "http://1.1.1.1/public"]);
      expect(directHosts).toEqual([
        "192.168.1.5",
        "10.0.0.8",
        "100.64.1.2",
        "fd7a:115c:a1e0::1",
        "::ffff:c0a8:105",
        "198.18.0.5",
        "macmini.local",
      ]);
      // Verify both destroy() and close() settle cleanly without recursion.
      const disposable = makeHttp1Dispatcher(Undici, {}, proxy);
      await disposable.destroy();
    } finally {
      await dispatcher.close();
      await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    }
  });
});
