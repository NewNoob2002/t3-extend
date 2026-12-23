// oxlint-disable effecttsgo/node-builtin-import -- Tests the dependency-free TestFlight release helper directly.
import * as NodeCrypto from "node:crypto";
import { expect, it } from "vite-plus/test";

import {
  createAscJwt,
  extractChangelogWhatsNew,
  parseExternalGroupList,
  selectWhatsNewForLocale,
  submitBuildToExternalTestFlight,
} from "./fork-submit-ios-testflight.ts";

const TEST_EC_KEYPAIR = NodeCrypto.generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

function jsonResponse(
  status: number,
  body?: unknown,
  headers: Record<string, string> = {},
): Response {
  if (body === undefined) {
    return new Response(null, { status, headers });
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

it("signs verifiable ES256 JWTs for App Store Connect", () => {
  const token = createAscJwt({
    keyId: "KEY1234567",
    issuerId: "11111111-2222-3333-4444-555555555555",
    privateKeyPem: TEST_EC_KEYPAIR.privateKey,
    nowSeconds: 1_700_000_000,
    lifetimeSeconds: 600,
  });

  const parts = token.split(".");
  expect(parts).toHaveLength(3);
  const header = JSON.parse(Buffer.from(parts[0]!, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
  const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
  expect(header).toEqual({ alg: "ES256", kid: "KEY1234567", typ: "JWT" });
  expect(payload).toEqual({
    iss: "11111111-2222-3333-4444-555555555555",
    iat: 1_700_000_000,
    exp: 1_700_000_600,
    aud: "appstoreconnect-v1",
  });

  const rawSig = Buffer.from(parts[2]!, "base64url");
  expect(rawSig).toHaveLength(64);
  const valid = NodeCrypto.verify(
    "sha256",
    Buffer.from(`${parts[0]!}.${parts[1]!}`, "utf8"),
    { key: TEST_EC_KEYPAIR.publicKey, dsaEncoding: "ieee-p1363" },
    rawSig,
  );
  expect(valid).toBe(true);
});

it("extracts plain-text Chinese and English TestFlight notes from changelog markdown", () => {
  const markdown = [
    "## 中文",
    "",
    "### 新功能",
    "- **项目看板**。支持调用 `t3_board_*` 工具并查看 [文档](https://example.com)。",
    "",
    "## English",
    "",
    "### Features",
    "- **Project board**. Manage tasks with `t3_board_*` tools.",
  ].join("\n");

  const notes = extractChangelogWhatsNew(markdown);
  expect(notes.zh).toBe("新功能\n- 项目看板。支持调用 t3_board_* 工具并查看 文档。");
  expect(notes.en).toBe("Features\n- Project board. Manage tasks with t3_board_* tools.");

  expect(selectWhatsNewForLocale("zh-Hans", notes, "fallback")).toBe(notes.zh);
  expect(selectWhatsNewForLocale("en-US", notes, "fallback")).toBe(notes.en);
  expect(selectWhatsNewForLocale("ja", { zh: "只有中文" }, "fallback")).toBe("只有中文");
  expect(selectWhatsNewForLocale("en-US", {}, "fallback")).toBe("fallback");

  const longNotes = extractChangelogWhatsNew(`## English\n\n${"line\n".repeat(1200)}`, 50);
  expect(longNotes.en!.length).toBeLessThanOrEqual(50);
  expect(longNotes.en!.endsWith("…")).toBe(true);

  expect(parseExternalGroupList("Group A, Group B\nGroup A,  ")).toEqual(["Group A", "Group B"]);
});

it("polls build processing, sets What to Test and auto-notify, attaches external groups before submitting review", async () => {
  const requests: Array<RecordedRequest> = [];
  let buildPollCount = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const path = `${url.pathname}${url.search}`;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    requests.push({ method, path, body });

    if (method === "GET" && url.pathname === "/v1/apps") {
      return jsonResponse(200, {
        data: [
          {
            id: "app-1",
            type: "apps",
            attributes: { bundleId: "com.simpleeve.t3extend", name: "T3 Extend" },
          },
        ],
      });
    }
    if (method === "GET" && url.pathname === "/v1/apps/app-1/betaGroups") {
      return jsonResponse(200, {
        data: [
          {
            id: "grp-int",
            type: "betaGroups",
            attributes: { name: "Internal", isInternalGroup: true },
          },
          {
            id: "grp-ext",
            type: "betaGroups",
            attributes: { name: "External Testers", isInternalGroup: false },
          },
        ],
      });
    }
    if (method === "GET" && url.pathname === "/v1/builds") {
      buildPollCount += 1;
      if (buildPollCount === 1) {
        return jsonResponse(200, { data: [] });
      }
      if (buildPollCount === 2) {
        return jsonResponse(200, {
          data: [
            {
              id: "bld-1",
              type: "builds",
              attributes: { version: "1018", processingState: "PROCESSING" },
            },
          ],
        });
      }
      return jsonResponse(200, {
        data: [
          {
            id: "bld-1",
            type: "builds",
            attributes: {
              version: "1018",
              processingState: "VALID",
              usesNonExemptEncryption: null,
            },
            relationships: {
              buildBetaDetail: { data: { id: "det-1", type: "buildBetaDetails" } },
            },
          },
        ],
        included: [
          {
            id: "det-1",
            type: "buildBetaDetails",
            attributes: {
              autoNotifyEnabled: false,
              externalBuildState: "READY_FOR_BETA_SUBMISSION",
            },
          },
        ],
      });
    }
    if (method === "PATCH" && url.pathname === "/v1/builds/bld-1") {
      return jsonResponse(200, { data: { id: "bld-1", type: "builds" } });
    }
    if (method === "GET" && url.pathname === "/v1/apps/app-1/betaAppLocalizations") {
      return jsonResponse(200, {
        data: [
          { id: "apploc-zh", type: "betaAppLocalizations", attributes: { locale: "zh-Hans" } },
        ],
      });
    }
    if (method === "GET" && url.pathname === "/v1/builds/bld-1/betaBuildLocalizations") {
      return jsonResponse(200, { data: [] });
    }
    if (method === "POST" && url.pathname === "/v1/betaBuildLocalizations") {
      return jsonResponse(201, { data: { id: "bloc-zh", type: "betaBuildLocalizations" } });
    }
    if (method === "PATCH" && url.pathname === "/v1/buildBetaDetails/det-1") {
      return jsonResponse(200, { data: { id: "det-1", type: "buildBetaDetails" } });
    }
    if (method === "GET" && url.pathname === "/v1/builds/bld-1/betaGroups") {
      return jsonResponse(200, { data: [] });
    }
    if (method === "POST" && url.pathname === "/v1/betaGroups/grp-ext/relationships/builds") {
      return jsonResponse(204);
    }
    if (method === "GET" && url.pathname === "/v1/builds/bld-1/betaAppReviewSubmission") {
      return jsonResponse(404, { errors: [{ code: "NOT_FOUND", detail: "none" }] });
    }
    if (method === "POST" && url.pathname === "/v1/betaAppReviewSubmissions") {
      return jsonResponse(201, {
        data: {
          id: "sub-1",
          type: "betaAppReviewSubmissions",
          attributes: { betaReviewState: "WAITING_FOR_REVIEW" },
        },
      });
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  };

  let clock = 1_700_000_000_000;
  const result = await submitBuildToExternalTestFlight({
    keyId: "KEY1234567",
    issuerId: "11111111-2222-3333-4444-555555555555",
    privateKeyPem: TEST_EC_KEYPAIR.privateKey,
    iosVersion: "3.1.18",
    iosBuildNumber: "1018",
    releaseVersion: "0.1.18-1.18",
    changelogMarkdown:
      "## 中文\n\n- 新增外测自动提审。\n\n## English\n\n- Auto-submit external TestFlight.",
    apiBaseUrl: "https://asc.test/v1",
    pollIntervalMs: 1000,
    timeoutMs: 60_000,
    fetchImpl,
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
    log: () => {},
  });

  expect(result).toEqual({
    status: "submitted",
    appId: "app-1",
    buildId: "bld-1",
    groupNames: ["External Testers"],
    attachedGroupNames: ["External Testers"],
    updatedLocales: ["zh-Hans"],
    reviewState: "WAITING_FOR_REVIEW",
  });

  // Apple requires associating the build with an external group before betaAppReviewSubmissions.
  const attachIndex = requests.findIndex(
    (req) => req.method === "POST" && req.path === "/v1/betaGroups/grp-ext/relationships/builds",
  );
  const submitIndex = requests.findIndex(
    (req) => req.method === "POST" && req.path === "/v1/betaAppReviewSubmissions",
  );
  expect(attachIndex).toBeGreaterThan(-1);
  expect(submitIndex).toBeGreaterThan(attachIndex);

  const whatsNewReq = requests.find(
    (req) => req.method === "POST" && req.path === "/v1/betaBuildLocalizations",
  );
  expect(whatsNewReq?.body).toEqual({
    data: {
      type: "betaBuildLocalizations",
      attributes: { locale: "zh-Hans", whatsNew: "- 新增外测自动提审。" },
      relationships: { build: { data: { type: "builds", id: "bld-1" } } },
    },
  });
});

it("is idempotent on reruns when the build is already attached and in review", async () => {
  const requests: Array<RecordedRequest> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const method = init?.method ?? "GET";
    requests.push({ method, path: url.pathname, body: undefined });

    if (url.pathname === "/v1/apps") {
      return jsonResponse(200, {
        data: [{ id: "app-1", type: "apps", attributes: { bundleId: "com.simpleeve.t3extend" } }],
      });
    }
    if (url.pathname === "/v1/apps/app-1/betaGroups") {
      return jsonResponse(200, {
        data: [
          {
            id: "grp-ext",
            type: "betaGroups",
            attributes: { name: "External", isInternalGroup: false },
          },
        ],
      });
    }
    if (url.pathname === "/v1/builds") {
      return jsonResponse(200, {
        data: [
          {
            id: "bld-1",
            type: "builds",
            attributes: {
              version: "1018",
              processingState: "VALID",
              usesNonExemptEncryption: false,
            },
            relationships: {
              buildBetaDetail: { data: { id: "det-1", type: "buildBetaDetails" } },
              betaAppReviewSubmission: { data: { id: "sub-1", type: "betaAppReviewSubmissions" } },
            },
          },
        ],
        included: [
          {
            id: "det-1",
            type: "buildBetaDetails",
            attributes: { autoNotifyEnabled: true, externalBuildState: "WAITING_FOR_BETA_REVIEW" },
          },
          {
            id: "sub-1",
            type: "betaAppReviewSubmissions",
            attributes: { betaReviewState: "WAITING_FOR_REVIEW" },
          },
        ],
      });
    }
    if (url.pathname === "/v1/apps/app-1/betaAppLocalizations") {
      return jsonResponse(200, {
        data: [
          { id: "apploc-zh", type: "betaAppLocalizations", attributes: { locale: "zh-Hans" } },
        ],
      });
    }
    if (url.pathname === "/v1/builds/bld-1/betaBuildLocalizations") {
      return jsonResponse(200, {
        data: [
          { id: "bloc-zh", type: "betaBuildLocalizations", attributes: { locale: "zh-Hans" } },
        ],
      });
    }
    if (method === "PATCH" && url.pathname === "/v1/betaBuildLocalizations/bloc-zh") {
      return jsonResponse(200, { data: { id: "bloc-zh", type: "betaBuildLocalizations" } });
    }
    if (url.pathname === "/v1/builds/bld-1/betaGroups") {
      return jsonResponse(200, { data: [{ id: "grp-ext", type: "betaGroups" }] });
    }
    throw new Error(`Unexpected request: ${method} ${url.pathname}`);
  };

  const result = await submitBuildToExternalTestFlight({
    keyId: "KEY1234567",
    issuerId: "11111111-2222-3333-4444-555555555555",
    privateKeyPem: TEST_EC_KEYPAIR.privateKey,
    iosVersion: "3.1.18",
    iosBuildNumber: "1018",
    apiBaseUrl: "https://asc.test/v1",
    fetchImpl,
    log: () => {},
  });

  expect(result.status).toBe("already-submitted");
  expect(result.attachedGroupNames).toEqual([]);
  expect(requests.some((req) => req.path === "/v1/betaAppReviewSubmissions")).toBe(false);
});

it("fails fast on unknown or internal-only groups and skips cleanly when no external groups exist", async () => {
  const makeFetch =
    (groups: ReadonlyArray<{ id: string; name: string; isInternalGroup: boolean }>): typeof fetch =>
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      if (url.pathname === "/v1/apps") {
        return jsonResponse(200, {
          data: [{ id: "app-1", type: "apps", attributes: { bundleId: "com.simpleeve.t3extend" } }],
        });
      }
      if (url.pathname === "/v1/apps/app-1/betaGroups") {
        return jsonResponse(200, {
          data: groups.map((group) => ({
            id: group.id,
            type: "betaGroups",
            attributes: { name: group.name, isInternalGroup: group.isInternalGroup },
          })),
        });
      }
      throw new Error(`Should not have reached ${url.pathname}`);
    };

  await expect(
    submitBuildToExternalTestFlight({
      keyId: "KEY1234567",
      issuerId: "11111111-2222-3333-4444-555555555555",
      privateKeyPem: TEST_EC_KEYPAIR.privateKey,
      iosVersion: "3.1.18",
      iosBuildNumber: "1018",
      externalGroups: ["Internal Only"],
      apiBaseUrl: "https://asc.test/v1",
      fetchImpl: makeFetch([{ id: "g1", name: "Internal Only", isInternalGroup: true }]),
      log: () => {},
    }),
  ).rejects.toThrow(/internal group/u);

  const skipped = await submitBuildToExternalTestFlight({
    keyId: "KEY1234567",
    issuerId: "11111111-2222-3333-4444-555555555555",
    privateKeyPem: TEST_EC_KEYPAIR.privateKey,
    iosVersion: "3.1.18",
    iosBuildNumber: "1018",
    apiBaseUrl: "https://asc.test/v1",
    fetchImpl: makeFetch([{ id: "g1", name: "Internal Only", isInternalGroup: true }]),
    log: () => {},
  });
  expect(skipped.status).toBe("skipped-no-external-groups");
});
