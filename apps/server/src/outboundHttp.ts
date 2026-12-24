import * as NodeModule from "node:module";
import * as NodeNet from "node:net";

import type * as Undici from "undici";

// undici is external to the CLI bundle; Node single-executables can load it from disk only with require.
const requireUndici = NodeModule.createRequire(import.meta.url);
export const loadUndici = () => requireUndici("undici") as typeof Undici;

/** Node 26 bundles h2-capable undici 8; Node 22/24 and Electron stay on HTTP/1.1 with 6/7. */
export const builtinFetchUsesHttp2 = (bundledUndiciVersion: string | undefined) =>
  Number.parseInt(bundledUndiciVersion ?? "", 10) >= 8;

// fork: detect both Node's bundled EnvHttpProxyAgent and npm undici subclasses.
function isEnvHttpProxyDispatcher(undici: typeof Undici, dispatcher: Undici.Dispatcher): boolean {
  return (
    dispatcher instanceof undici.EnvHttpProxyAgent ||
    dispatcher.constructor.name === "EnvHttpProxyAgent"
  );
}

// fork: undici EnvHttpProxyAgent ignores CIDR entries in NO_PROXY; split them into a BlockList.
function splitNoProxyWithCidrs(rawNoProxy: string | undefined): {
  readonly hostnameNoProxy: string | undefined;
  readonly blockList: NodeNet.BlockList | undefined;
} {
  if (!rawNoProxy) return { hostnameNoProxy: rawNoProxy, blockList: undefined };
  const entries = rawNoProxy.split(/[,\s]+/).filter((entry) => entry.length > 0);
  if (entries.includes("*")) return { hostnameNoProxy: "*", blockList: undefined };
  const hostEntries: Array<string> = [];
  let blockList: NodeNet.BlockList | undefined;
  for (const entry of entries) {
    const slashIndex = entry.indexOf("/");
    if (slashIndex !== -1 && entry.indexOf("/", slashIndex + 1) === -1) {
      const rawAddress = entry.slice(0, slashIndex);
      const address =
        rawAddress.startsWith("[") && rawAddress.endsWith("]")
          ? rawAddress.slice(1, -1)
          : rawAddress;
      const prefixText = entry.slice(slashIndex + 1);
      const family = NodeNet.isIP(address);
      if (family !== 0 && /^\d+$/.test(prefixText)) {
        const prefix = Number.parseInt(prefixText, 10);
        const maxPrefix = family === 4 ? 32 : 128;
        if (prefix >= 0 && prefix <= maxPrefix) {
          blockList ??= new NodeNet.BlockList();
          blockList.addSubnet(address, prefix, family === 4 ? "ipv4" : "ipv6");
          continue;
        }
      }
    }
    hostEntries.push(entry);
  }
  return { hostnameNoProxy: hostEntries.join(","), blockList };
}

function isOriginInBlockList(
  origin: string | URL | undefined,
  blockList: NodeNet.BlockList,
): boolean {
  if (origin === undefined) return false;
  const url = origin instanceof URL ? origin : URL.parse(origin);
  if (url === null) return false;
  const rawHost = url.hostname;
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  const family = NodeNet.isIP(host);
  if (family === 4) return blockList.check(host, "ipv4");
  if (family === 6) return blockList.check(host, "ipv6");
  return false;
}

// fork: subclass EnvHttpProxyAgent so CIDR NO_PROXY entries route directly while keeping instanceof true.
function makeCidrAwareEnvHttpProxyAgent(
  undici: typeof Undici,
  proxyOptions: Undici.EnvHttpProxyAgent.Options,
  direct: Undici.Agent,
  blockList: NodeNet.BlockList,
): Undici.EnvHttpProxyAgent {
  class CidrBypassEnvHttpProxyAgent extends undici.EnvHttpProxyAgent {
    override dispatch(
      opts: Undici.Dispatcher.DispatchOptions,
      handler: Undici.Dispatcher.DispatchHandler,
    ): boolean {
      if (!direct.closed && !direct.destroyed && isOriginInBlockList(opts.origin, blockList)) {
        return direct.dispatch(opts, handler);
      }
      return super.dispatch(opts, handler);
    }

    override close(): Promise<void>;
    override close(callback: () => void): void;
    override close(callback?: () => void): Promise<void> | void {
      // Pass callbacks to super so DispatcherBase's promise overload does not re-enter this.close().
      const directClosed = direct.close().catch(() => undefined);
      const proxyClosed = new Promise<void>((resolve) => {
        super.close(() => resolve());
      });
      const both = Promise.all([directClosed, proxyClosed]).then(() => undefined);
      if (callback) {
        void both.then(() => callback());
        return;
      }
      return both;
    }

    override destroy(): Promise<void>;
    override destroy(err: Error | null): Promise<void>;
    override destroy(callback: () => void): void;
    override destroy(err: Error | null, callback: () => void): void;
    override destroy(
      err?: Error | null | (() => void),
      callback?: () => void,
    ): Promise<void> | void {
      const error = typeof err === "function" ? null : (err ?? null);
      const done = typeof err === "function" ? err : callback;
      const tasks: Array<Promise<unknown>> = [
        new Promise<void>((resolve) => {
          super.destroy(error, () => resolve());
        }),
      ];
      if (error !== null || !direct.closed) {
        tasks.push(direct.destroy(error).catch(() => undefined));
      }
      const both = Promise.all(tasks).then(() => undefined);
      if (done) {
        void both.then(() => done());
        return;
      }
      return both;
    }
  }
  return new CidrBypassEnvHttpProxyAgent(proxyOptions);
}

/**
 * A dispatcher on HTTP/1.1 that uses the proxy settings of --use-env-proxy / NODE_USE_ENV_PROXY
 * when fetch does. `connect` reaches only connections made from here, never a proxy's side.
 */
export function makeHttp1Dispatcher(
  undici: typeof Undici,
  options: Pick<Undici.Agent.Options, "connect"> = {},
  // Node's agent comes from its internal undici copy, so `instanceof` against the npm class is false.
  proxy: Undici.EnvHttpProxyAgent.Options | undefined = isEnvHttpProxyDispatcher(
    undici,
    undici.getGlobalDispatcher(),
  )
    ? (resolveOutboundEnvProxy() ?? {}) // fork: reuse sanitized proxy options and CIDR private/Tailscale bypass
    : undefined,
): Undici.Dispatcher {
  if (proxy === undefined) {
    return new undici.Agent({ ...options, allowH2: false });
  }
  const { hostnameNoProxy, blockList } = splitNoProxyWithCidrs(proxy.noProxy); // fork:
  const proxyOptions: Undici.EnvHttpProxyAgent.Options = {
    ...proxy,
    ...(hostnameNoProxy === undefined ? {} : { noProxy: hostnameNoProxy }),
    ...options,
    allowH2: false,
    // ProxyAgent's connector forces h2 and ignores allowH2; replace it for HTTPS proxies.
    clientFactory: (origin) => new undici.Pool(origin, { allowH2: false }),
  };
  if (blockList === undefined) {
    return new undici.EnvHttpProxyAgent(proxyOptions);
  }
  const direct = new undici.Agent({ ...options, allowH2: false });
  return makeCidrAwareEnvHttpProxyAgent(undici, proxyOptions, direct, blockList); // fork:
}

/** Preserves the EnvHttpProxyAgent installed by --use-env-proxy / NODE_USE_ENV_PROXY. */
export function installHttp1FetchDispatcher(): void {
  const undici = loadUndici();
  undici.setGlobalDispatcher(makeHttp1Dispatcher(undici));
}

// fork: bypass loopback, mDNS, RFC1918 LAN, link-local, and Tailscale ranges by default.
const DEFAULT_NO_PROXY = [
  "localhost",
  ".local",
  "127.0.0.0/8",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "169.254.0.0/16",
  "0.0.0.0/8",
  "::1/128",
  "::/128",
  "fc00::/7",
  "fe80::/10",
] as const;

// fork: parse HTTP/HTTPS proxy URLs only; undici EnvHttpProxyAgent rejects socks schemes.
function parseHttpProxyUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const parsed = URL.parse(trimmed);
  if (
    parsed === null ||
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.hostname.length === 0
  ) {
    return undefined;
  }
  return trimmed;
}

// fork: resolve HTTP/HTTPS proxy settings from process env with private and Tailscale ranges exempted.
export function resolveOutboundEnvProxy(
  env: NodeJS.ProcessEnv = process.env,
): Undici.EnvHttpProxyAgent.Options | undefined {
  let httpProxy = parseHttpProxyUrl(env.http_proxy) ?? parseHttpProxyUrl(env.HTTP_PROXY);
  let httpsProxy = parseHttpProxyUrl(env.https_proxy) ?? parseHttpProxyUrl(env.HTTPS_PROXY);
  if (!httpProxy && !httpsProxy) {
    const allProxy = parseHttpProxyUrl(env.all_proxy) ?? parseHttpProxyUrl(env.ALL_PROXY);
    if (allProxy) {
      httpProxy = allProxy;
      httpsProxy = allProxy;
    }
  }
  if (!httpProxy && !httpsProxy) return undefined;
  const rawNoProxy = env.no_proxy ?? env.NO_PROXY ?? "";
  const entries = rawNoProxy.split(/[,\s]+/).filter((entry) => entry.length > 0);
  const noProxy = entries.includes("*")
    ? "*"
    : [...new Set([...DEFAULT_NO_PROXY, ...entries])].join(",");
  return {
    httpProxy: httpProxy ?? "",
    httpsProxy: httpsProxy ?? "",
    noProxy,
  };
}

let installedEnvProxyDispatcher:
  | { readonly key: string; readonly dispatcher: Undici.Dispatcher }
  | undefined; // fork:

// fork: install or update the global fetch proxy dispatcher from env without requiring NODE_USE_ENV_PROXY.
export function syncOutboundFetchProxy(env: NodeJS.ProcessEnv = process.env): void {
  const proxy = resolveOutboundEnvProxy(env);
  if (proxy === undefined && installedEnvProxyDispatcher === undefined) return;
  const key = proxy ? JSON.stringify(proxy) : "";
  const undici = loadUndici();
  const current = undici.getGlobalDispatcher();
  if (
    installedEnvProxyDispatcher !== undefined &&
    installedEnvProxyDispatcher.key === key &&
    current === installedEnvProxyDispatcher.dispatcher
  ) {
    return;
  }
  const previous = installedEnvProxyDispatcher?.dispatcher;
  if (proxy !== undefined) {
    const next = makeHttp1Dispatcher(undici, {}, proxy);
    undici.setGlobalDispatcher(next);
    installedEnvProxyDispatcher = { key, dispatcher: next };
  } else {
    if (previous !== undefined && current === previous) {
      undici.setGlobalDispatcher(new undici.Agent({ allowH2: false }));
    }
    installedEnvProxyDispatcher = undefined;
  }
  if (previous !== undefined) {
    void previous.close().catch(() => undefined);
  }
}

/** Avoids uncaught idle-timeout errors on h2 streams (https://github.com/nodejs/undici/issues/5936). */
export function keepOutboundFetchOnHttp1(): void {
  syncOutboundFetchProxy(); // fork: honor HTTP_PROXY/HTTPS_PROXY in Electron and Node fetch
  if (installedEnvProxyDispatcher === undefined && builtinFetchUsesHttp2(process.versions.undici)) {
    installHttp1FetchDispatcher();
  }
}

// @types/node does not declare setTypeOfService yet.
type TypeOfServiceSocket = {
  setTypeOfService?: (this: NodeNet.Socket, typeOfService: number) => NodeNet.Socket;
};

// Bundled undici calls this from a socket callback without catching. On macOS,
// EINVAL after a peer reset must not exit the server over an optional QoS hint.
export function ignoreMacosTypeOfServiceEinval(
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Runs before ACP dispatch without loading the Effect graph.
  platform = process.platform,
  socketPrototype: TypeOfServiceSocket = NodeNet.Socket.prototype as TypeOfServiceSocket,
): void {
  if (platform !== "darwin") return;
  const setTypeOfService = socketPrototype.setTypeOfService;
  if (typeof setTypeOfService !== "function") return;
  socketPrototype.setTypeOfService = function (...args) {
    try {
      return setTypeOfService.apply(this, args);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EINVAL") return this;
      throw error;
    }
  };
}

/**
 * Node's 250 ms Happy Eyeballs attempt timeout abandons a working-but-slow IPv4
 * connect when IPv6 is advertised but unroutable, which broke the ACP registry
 * fetch. A larger `--network-family-autoselection-attempt-timeout` still wins.
 */
export function extendConnectionAttemptTimeout(): void {
  NodeNet.setDefaultAutoSelectFamilyAttemptTimeout(
    Math.max(NodeNet.getDefaultAutoSelectFamilyAttemptTimeout(), 1_000),
  );
}
