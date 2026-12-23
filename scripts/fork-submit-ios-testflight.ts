// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- A dependency-free step of the release workflow.
// T3 Extend: wait for an uploaded iOS build to finish processing on App Store Connect, fill its
// TestFlight "What to Test" notes from the release changelog, attach it to external beta groups,
// enable automatic tester notifications, and submit it for Beta App Review.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";

import { FORK } from "../packages/shared/src/forkIdentity.ts";

const DEFAULT_ASC_API_BASE_URL = "https://api.appstoreconnect.apple.com/v1";
const WHATS_NEW_MAX_LENGTH = 4000;
const JWT_LIFETIME_SECONDS = 10 * 60;
const JWT_REFRESH_BUFFER_SECONDS = 5 * 60;
const MAX_TRANSIENT_RETRIES = 3;
const IOS_VERSION_PATTERN = /^\d+\.\d+\.\d+$/u;
const BUILD_NUMBER_PATTERN = /^\d+$/u;

const ALREADY_SUBMITTED_REVIEW_STATES = new Set(["WAITING_FOR_REVIEW", "IN_REVIEW", "APPROVED"]);
const ALREADY_SUBMITTED_EXTERNAL_STATES = new Set([
  "WAITING_FOR_BETA_REVIEW",
  "IN_BETA_REVIEW",
  "IN_BETA_TESTING",
  "BETA_APPROVED",
]);
const NON_NOTIFIABLE_EXTERNAL_STATES = new Set(["IN_BETA_TESTING", "EXPIRED"]);

export interface ChangelogWhatsNew {
  readonly zh?: string;
  readonly en?: string;
}

export interface SubmitExternalTestFlightOptions {
  readonly keyId: string;
  readonly issuerId: string;
  readonly privateKeyPem: string;
  readonly bundleId?: string;
  readonly appBaseName?: string;
  readonly iosVersion: string;
  readonly iosBuildNumber: string;
  readonly releaseVersion?: string;
  readonly changelogMarkdown?: string;
  readonly externalGroups?: ReadonlyArray<string>;
  readonly apiBaseUrl?: string;
  readonly pollIntervalMs?: number;
  readonly timeoutMs?: number;
  readonly retryBaseDelayMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  readonly log?: (message: string) => void;
}

export interface SubmitExternalTestFlightResult {
  readonly status: "submitted" | "already-submitted" | "skipped-no-external-groups";
  readonly appId: string;
  readonly buildId?: string;
  readonly groupNames: ReadonlyArray<string>;
  readonly attachedGroupNames: ReadonlyArray<string>;
  readonly updatedLocales: ReadonlyArray<string>;
  readonly reviewState?: string;
}

interface JsonApiResource<TAttributes = Record<string, unknown>> {
  readonly id: string;
  readonly type: string;
  readonly attributes?: TAttributes;
  readonly relationships?: Record<
    string,
    {
      readonly data?: { readonly id: string; readonly type: string } | null;
    }
  >;
}

interface JsonApiDocument<TData> {
  readonly data?: TData;
  readonly included?: ReadonlyArray<JsonApiResource>;
  readonly links?: { readonly next?: string };
  readonly errors?: ReadonlyArray<{
    readonly status?: string;
    readonly code?: string;
    readonly title?: string;
    readonly detail?: string;
  }>;
}

interface AppAttributes {
  readonly bundleId?: string;
  readonly name?: string;
}

interface BetaGroupAttributes {
  readonly name?: string;
  readonly isInternalGroup?: boolean;
}

interface BuildAttributes {
  readonly version?: string;
  readonly processingState?: string;
  readonly usesNonExemptEncryption?: boolean | null;
}

interface BuildBetaDetailAttributes {
  readonly autoNotifyEnabled?: boolean;
  readonly externalBuildState?: string;
}

interface BetaAppReviewSubmissionAttributes {
  readonly betaReviewState?: string;
}

interface BetaLocalizationAttributes {
  readonly locale?: string;
  readonly whatsNew?: string | null;
}

export function createAscJwt(input: {
  readonly keyId: string;
  readonly issuerId: string;
  readonly privateKeyPem: string;
  readonly nowSeconds?: number;
  readonly lifetimeSeconds?: number;
}): string {
  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const lifetimeSeconds = input.lifetimeSeconds ?? JWT_LIFETIME_SECONDS;
  const header = Buffer.from(
    JSON.stringify({ alg: "ES256", kid: input.keyId, typ: "JWT" }),
    "utf8",
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: input.issuerId,
      iat: nowSeconds,
      exp: nowSeconds + lifetimeSeconds,
      aud: "appstoreconnect-v1",
    }),
    "utf8",
  ).toString("base64url");
  const signingInput = `${header}.${payload}`;
  // App Store Connect expects raw P-256 (r || s) JWS signatures, not ASN.1 DER.
  const signature = NodeCrypto.sign("sha256", Buffer.from(signingInput, "utf8"), {
    key: input.privateKeyPem,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `${signingInput}.${signature}`;
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  if (maxLength <= 1) return "…".slice(0, maxLength);
  const slice = text.slice(0, maxLength - 1);
  const lastNewline = slice.lastIndexOf("\n");
  const trimmed = (
    lastNewline >= Math.floor(maxLength * 0.6) ? slice.slice(0, lastNewline) : slice
  ).trimEnd();
  return `${trimmed}…`;
}

function formatMarkdownForTestFlight(section: string, maxLength: number): string {
  const plain = section
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/u, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
        .replace(/\*\*([^*]+)\*\*/gu, "$1")
        .replace(/`([^`]+)`/gu, "$1")
        .trimEnd(),
    )
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  return truncateText(plain, maxLength);
}

export function extractChangelogWhatsNew(
  markdown: string,
  maxLength: number = WHATS_NEW_MAX_LENGTH,
): ChangelogWhatsNew {
  const sections = new Map<string, Array<string>>();
  let currentHeading: string | undefined;
  for (const rawLine of markdown.replace(/\r\n?/gu, "\n").split("\n")) {
    const headingMatch = /^##\s+(.+?)\s*$/u.exec(rawLine);
    if (headingMatch !== null) {
      currentHeading = headingMatch[1]!.trim();
      if (!sections.has(currentHeading)) sections.set(currentHeading, []);
      continue;
    }
    if (currentHeading !== undefined) {
      sections.get(currentHeading)!.push(rawLine);
    }
  }

  const zhRaw = sections.get("中文")?.join("\n") ?? "";
  const enRaw = sections.get("English")?.join("\n") ?? "";
  const zh = formatMarkdownForTestFlight(zhRaw, maxLength);
  const en = formatMarkdownForTestFlight(enRaw, maxLength);
  return {
    ...(zh ? { zh } : {}),
    ...(en ? { en } : {}),
  };
}

export function selectWhatsNewForLocale(
  locale: string,
  notes: ChangelogWhatsNew,
  fallback: string,
): string {
  const normalized = locale.trim().toLowerCase();
  if (normalized.startsWith("zh")) {
    return notes.zh || notes.en || fallback;
  }
  return notes.en || notes.zh || fallback;
}

export function parseExternalGroupList(raw: string): ReadonlyArray<string> {
  const seen = new Set<string>();
  const groups: Array<string> = [];
  for (const entry of raw.split(/[,\n]/u)) {
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    groups.push(trimmed);
  }
  return groups;
}

function formatAscErrors(
  status: number,
  method: string,
  url: string,
  body: JsonApiDocument<unknown> | string | undefined,
): string {
  if (
    typeof body === "object" &&
    body !== null &&
    Array.isArray(body.errors) &&
    body.errors.length > 0
  ) {
    const details = body.errors
      .map((err) => [err.code, err.title, err.detail].filter(Boolean).join(": "))
      .join(" | ");
    return `App Store Connect ${method} ${url} failed with HTTP ${String(status)}: ${details}`;
  }
  const text = typeof body === "string" && body.trim() ? `: ${body.trim().slice(0, 400)}` : "";
  return `App Store Connect ${method} ${url} failed with HTTP ${String(status)}${text}`;
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  return undefined;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function submitBuildToExternalTestFlight(
  options: SubmitExternalTestFlightOptions,
): Promise<SubmitExternalTestFlightResult> {
  const keyId = options.keyId.trim();
  const issuerId = options.issuerId.trim();
  const privateKeyPem = options.privateKeyPem.trim();
  const bundleId = (options.bundleId ?? FORK.appId).trim();
  const appBaseName = (options.appBaseName ?? FORK.appBaseName).trim();
  const iosVersion = options.iosVersion.trim();
  const iosBuildNumber = options.iosBuildNumber.trim();
  const apiBaseUrl = (options.apiBaseUrl ?? DEFAULT_ASC_API_BASE_URL).replace(/\/+$/u, "");
  const pollIntervalMs = options.pollIntervalMs ?? 20_000;
  const timeoutMs = options.timeoutMs ?? 25 * 60_000;
  const retryBaseDelayMs = options.retryBaseDelayMs ?? 1_000;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const log =
    options.log ??
    ((message: string) => {
      process.stdout.write(`${message}\n`);
    });

  if (!keyId || !issuerId || !privateKeyPem) {
    throw new Error("App Store Connect keyId, issuerId, and privateKeyPem are all required.");
  }
  if (!bundleId) throw new Error("bundleId is required.");
  if (!IOS_VERSION_PATTERN.test(iosVersion)) {
    throw new Error(`Invalid iOS version '${iosVersion}' (expected X.Y.Z).`);
  }
  if (!BUILD_NUMBER_PATTERN.test(iosBuildNumber)) {
    throw new Error(`Invalid iOS build number '${iosBuildNumber}' (expected digits).`);
  }

  let cachedToken: { readonly value: string; readonly expSeconds: number } | undefined;
  const getBearerToken = (): string => {
    const nowSeconds = Math.floor(now() / 1000);
    if (
      cachedToken === undefined ||
      cachedToken.expSeconds - nowSeconds < JWT_REFRESH_BUFFER_SECONDS
    ) {
      cachedToken = {
        value: createAscJwt({
          keyId,
          issuerId,
          privateKeyPem,
          nowSeconds,
          lifetimeSeconds: JWT_LIFETIME_SECONDS,
        }),
        expSeconds: nowSeconds + JWT_LIFETIME_SECONDS,
      };
    }
    return cachedToken.value;
  };

  async function ascRequest<TData>(
    method: "GET" | "POST" | "PATCH",
    pathOrUrl: string,
    requestOptions: {
      readonly body?: unknown;
      readonly allowStatuses?: ReadonlyArray<number>;
    } = {},
  ): Promise<{ readonly status: number; readonly doc: JsonApiDocument<TData> | undefined }> {
    const url =
      pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")
        ? pathOrUrl
        : `${apiBaseUrl}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
    const allowed = new Set(requestOptions.allowStatuses ?? []);

    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method,
          headers: {
            Authorization: `Bearer ${getBearerToken()}`,
            Accept: "application/json",
            ...(requestOptions.body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          ...(requestOptions.body !== undefined
            ? { body: JSON.stringify(requestOptions.body) }
            : {}),
        });
      } catch (error) {
        if (attempt < MAX_TRANSIENT_RETRIES) {
          await sleep(retryBaseDelayMs * 2 ** attempt);
          continue;
        }
        throw error;
      }

      const rawText = await response.text();
      let parsed: JsonApiDocument<TData> | string | undefined;
      if (rawText.trim().length > 0) {
        try {
          parsed = JSON.parse(rawText) as JsonApiDocument<TData>;
        } catch {
          parsed = rawText;
        }
      }

      if (response.ok || allowed.has(response.status)) {
        return {
          status: response.status,
          doc: typeof parsed === "object" && parsed !== null ? parsed : undefined,
        };
      }

      const isTransient = response.status === 429 || response.status >= 500;
      if (isTransient && attempt < MAX_TRANSIENT_RETRIES) {
        const delayMs =
          parseRetryAfterMs(response.headers.get("retry-after")) ?? retryBaseDelayMs * 2 ** attempt;
        await sleep(delayMs);
        continue;
      }

      throw new Error(formatAscErrors(response.status, method, url, parsed));
    }
  }

  async function listPaginated<TAttributes>(
    path: string,
  ): Promise<ReadonlyArray<JsonApiResource<TAttributes>>> {
    const items: Array<JsonApiResource<TAttributes>> = [];
    let nextUrl: string | undefined = path;
    while (nextUrl !== undefined) {
      const result: {
        readonly status: number;
        readonly doc: JsonApiDocument<ReadonlyArray<JsonApiResource<TAttributes>>> | undefined;
      } = await ascRequest<ReadonlyArray<JsonApiResource<TAttributes>>>("GET", nextUrl);
      if (Array.isArray(result.doc?.data)) {
        items.push(...result.doc.data);
      }
      nextUrl = result.doc?.links?.next;
    }
    return items;
  }

  // 1. Resolve app by bundle ID.
  const appsResult = await ascRequest<ReadonlyArray<JsonApiResource<AppAttributes>>>(
    "GET",
    `/apps?filter[bundleId]=${encodeURIComponent(bundleId)}&limit=5`,
  );
  const app = appsResult.doc?.data?.find((entry) => entry.attributes?.bundleId === bundleId);
  if (app === undefined) {
    throw new Error(`No App Store Connect app found for bundle ID '${bundleId}'.`);
  }
  log(`Resolved App Store Connect app ${app.attributes?.name ?? bundleId} (${app.id}).`);

  // 2. Resolve target external beta groups before waiting on build processing.
  const allBetaGroups = await listPaginated<BetaGroupAttributes>(
    `/apps/${encodeURIComponent(app.id)}/betaGroups?limit=200`,
  );
  const externalBetaGroups = allBetaGroups.filter(
    (group) => group.attributes?.isInternalGroup === false,
  );
  const internalBetaGroups = allBetaGroups.filter(
    (group) => group.attributes?.isInternalGroup === true,
  );
  const requestedSelectors = options.externalGroups ?? [];

  let targetGroups: ReadonlyArray<JsonApiResource<BetaGroupAttributes>>;
  if (requestedSelectors.length > 0) {
    const resolved: Array<JsonApiResource<BetaGroupAttributes>> = [];
    const seenIds = new Set<string>();
    for (const selector of requestedSelectors) {
      const match = externalBetaGroups.find(
        (group) => group.id === selector || group.attributes?.name === selector,
      );
      if (match === undefined) {
        const matchedInternal = internalBetaGroups.find(
          (group) => group.id === selector || group.attributes?.name === selector,
        );
        if (matchedInternal !== undefined) {
          throw new Error(
            `TestFlight group '${selector}' is an internal group, not an external group.`,
          );
        }
        const available = externalBetaGroups
          .map((group) => `${group.attributes?.name ?? "(unnamed)"} (${group.id})`)
          .join(", ");
        throw new Error(
          `External TestFlight group '${selector}' was not found. Available external groups: ${available || "none"}.`,
        );
      }
      if (!seenIds.has(match.id)) {
        seenIds.add(match.id);
        resolved.push(match);
      }
    }
    targetGroups = resolved;
  } else {
    if (externalBetaGroups.length === 0) {
      log(
        "No external TestFlight groups exist on App Store Connect; skipping external submission.",
      );
      return {
        status: "skipped-no-external-groups",
        appId: app.id,
        groupNames: [],
        attachedGroupNames: [],
        updatedLocales: [],
      };
    }
    targetGroups = externalBetaGroups;
  }
  const targetGroupNames = targetGroups.map((group) => group.attributes?.name ?? group.id);
  log(`Target external TestFlight group(s): ${targetGroupNames.join(", ")}.`);

  // 3. Wait for the uploaded build to appear and finish Apple processing.
  const deadline = now() + timeoutMs;
  let build: JsonApiResource<BuildAttributes> | undefined;
  let buildBetaDetail: JsonApiResource<BuildBetaDetailAttributes> | undefined;
  let reviewSubmission: JsonApiResource<BetaAppReviewSubmissionAttributes> | undefined;

  while (true) {
    const buildsResult = await ascRequest<ReadonlyArray<JsonApiResource<BuildAttributes>>>(
      "GET",
      `/builds?filter[app]=${encodeURIComponent(app.id)}&filter[preReleaseVersion.version]=${encodeURIComponent(iosVersion)}&filter[version]=${encodeURIComponent(iosBuildNumber)}&include=buildBetaDetail,betaAppReviewSubmission&limit=5`,
    );
    const candidate = buildsResult.doc?.data?.find(
      (entry) => entry.attributes?.version === iosBuildNumber,
    );
    if (candidate !== undefined) {
      const state = candidate.attributes?.processingState ?? "UNKNOWN";
      if (state === "VALID") {
        build = candidate;
        const included = buildsResult.doc?.included ?? [];
        const detailId = candidate.relationships?.buildBetaDetail?.data?.id;
        buildBetaDetail = included.find(
          (item) =>
            item.type === "buildBetaDetails" && (detailId === undefined || item.id === detailId),
        ) as JsonApiResource<BuildBetaDetailAttributes> | undefined;
        const submissionId = candidate.relationships?.betaAppReviewSubmission?.data?.id;
        reviewSubmission = included.find(
          (item) =>
            item.type === "betaAppReviewSubmissions" &&
            (submissionId === undefined || item.id === submissionId),
        ) as JsonApiResource<BetaAppReviewSubmissionAttributes> | undefined;
        log(`Build ${iosVersion} (${iosBuildNumber}) finished processing (${candidate.id}).`);
        break;
      }
      if (state === "FAILED" || state === "INVALID") {
        throw new Error(
          `Build ${iosVersion} (${iosBuildNumber}) failed App Store Connect processing with state '${state}'.`,
        );
      }
      log(`Build ${iosVersion} (${iosBuildNumber}) is still ${state}; waiting...`);
    } else {
      log(
        `Build ${iosVersion} (${iosBuildNumber}) is not visible on App Store Connect yet; waiting...`,
      );
    }

    if (now() >= deadline) {
      throw new Error(
        `Timed out waiting for build ${iosVersion} (${iosBuildNumber}) to reach processingState VALID.`,
      );
    }
    await sleep(pollIntervalMs);
  }

  // 4. Fill export compliance only if App Store Connect did not read ITSAppUsesNonExemptEncryption.
  if (
    build.attributes?.usesNonExemptEncryption === null ||
    build.attributes?.usesNonExemptEncryption === undefined
  ) {
    await ascRequest("PATCH", `/builds/${encodeURIComponent(build.id)}`, {
      body: {
        data: {
          type: "builds",
          id: build.id,
          attributes: { usesNonExemptEncryption: false },
        },
      },
    });
    log("Marked build usesNonExemptEncryption=false.");
  }

  // 5. Set TestFlight "What to Test" for every configured app localization.
  const notes = options.changelogMarkdown
    ? extractChangelogWhatsNew(options.changelogMarkdown)
    : {};
  const fallbackWhatsNew = `${appBaseName} ${options.releaseVersion?.trim() || iosVersion} (${iosVersion} build ${iosBuildNumber})`;
  const appLocalizations = await listPaginated<BetaLocalizationAttributes>(
    `/apps/${encodeURIComponent(app.id)}/betaAppLocalizations?limit=50`,
  );
  const existingBuildLocalizations = await listPaginated<BetaLocalizationAttributes>(
    `/builds/${encodeURIComponent(build.id)}/betaBuildLocalizations?limit=50`,
  );
  const existingByLocale = new Map<string, string>();
  for (const loc of existingBuildLocalizations) {
    if (loc.attributes?.locale) existingByLocale.set(loc.attributes.locale, loc.id);
  }
  const targetLocales = new Set<string>();
  for (const loc of appLocalizations) {
    if (loc.attributes?.locale) targetLocales.add(loc.attributes.locale);
  }
  for (const locale of existingByLocale.keys()) {
    targetLocales.add(locale);
  }
  if (targetLocales.size === 0) {
    targetLocales.add("en-US");
  }

  const updatedLocales: Array<string> = [];
  for (const locale of targetLocales) {
    const whatsNew = selectWhatsNewForLocale(locale, notes, fallbackWhatsNew);
    const existingId = existingByLocale.get(locale);
    if (existingId !== undefined) {
      await ascRequest("PATCH", `/betaBuildLocalizations/${encodeURIComponent(existingId)}`, {
        body: {
          data: {
            type: "betaBuildLocalizations",
            id: existingId,
            attributes: { whatsNew },
          },
        },
      });
    } else {
      await ascRequest("POST", "/betaBuildLocalizations", {
        body: {
          data: {
            type: "betaBuildLocalizations",
            attributes: { locale, whatsNew },
            relationships: {
              build: {
                data: { type: "builds", id: build.id },
              },
            },
          },
        },
      });
    }
    updatedLocales.push(locale);
  }
  log(`Updated TestFlight What to Test for locale(s): ${updatedLocales.join(", ")}.`);

  // 6. Enable automatic tester notification once Beta App Review approves.
  if (buildBetaDetail === undefined) {
    const detailResult = await ascRequest<JsonApiResource<BuildBetaDetailAttributes>>(
      "GET",
      `/builds/${encodeURIComponent(build.id)}/buildBetaDetail`,
      { allowStatuses: [404] },
    );
    buildBetaDetail = detailResult.doc?.data;
  }
  const externalBuildState = buildBetaDetail?.attributes?.externalBuildState;
  if (
    buildBetaDetail !== undefined &&
    buildBetaDetail.attributes?.autoNotifyEnabled !== true &&
    (externalBuildState === undefined || !NON_NOTIFIABLE_EXTERNAL_STATES.has(externalBuildState))
  ) {
    await ascRequest("PATCH", `/buildBetaDetails/${encodeURIComponent(buildBetaDetail.id)}`, {
      body: {
        data: {
          type: "buildBetaDetails",
          id: buildBetaDetail.id,
          attributes: { autoNotifyEnabled: true },
        },
      },
    });
    log("Enabled automatic tester notification (autoNotifyEnabled=true).");
  }

  // 7. Attach the build to external beta group(s) before submitting for Beta App Review.
  const currentlyAttached = await listPaginated<BetaGroupAttributes>(
    `/builds/${encodeURIComponent(build.id)}/betaGroups?limit=200`,
  );
  const attachedIds = new Set(currentlyAttached.map((group) => group.id));
  const attachedGroupNames: Array<string> = [];
  for (const group of targetGroups) {
    const groupName = group.attributes?.name ?? group.id;
    if (attachedIds.has(group.id)) continue;
    await ascRequest("POST", `/betaGroups/${encodeURIComponent(group.id)}/relationships/builds`, {
      body: {
        data: [{ type: "builds", id: build.id }],
      },
    });
    attachedGroupNames.push(groupName);
  }
  if (attachedGroupNames.length > 0) {
    log(`Added build to external group(s): ${attachedGroupNames.join(", ")}.`);
  }

  // 8. Submit for Beta App Review unless already submitted or live.
  if (reviewSubmission === undefined) {
    const submissionResult = await ascRequest<JsonApiResource<BetaAppReviewSubmissionAttributes>>(
      "GET",
      `/builds/${encodeURIComponent(build.id)}/betaAppReviewSubmission`,
      { allowStatuses: [404] },
    );
    reviewSubmission = submissionResult.doc?.data;
  }
  const existingReviewState = reviewSubmission?.attributes?.betaReviewState;
  if (
    (existingReviewState !== undefined &&
      ALREADY_SUBMITTED_REVIEW_STATES.has(existingReviewState)) ||
    (externalBuildState !== undefined && ALREADY_SUBMITTED_EXTERNAL_STATES.has(externalBuildState))
  ) {
    const stateLabel = existingReviewState ?? externalBuildState ?? "SUBMITTED";
    log(`Build is already in external review/testing (${stateLabel}); skipping resubmission.`);
    return {
      status: "already-submitted",
      appId: app.id,
      buildId: build.id,
      groupNames: targetGroupNames,
      attachedGroupNames,
      updatedLocales,
      reviewState: stateLabel,
    };
  }

  const submitResult = await ascRequest<JsonApiResource<BetaAppReviewSubmissionAttributes>>(
    "POST",
    "/betaAppReviewSubmissions",
    {
      body: {
        data: {
          type: "betaAppReviewSubmissions",
          relationships: {
            build: {
              data: { type: "builds", id: build.id },
            },
          },
        },
      },
      allowStatuses: [409],
    },
  );

  if (submitResult.status === 409) {
    // Re-check state: attaching an external group or a retried run may already have queued review.
    const recheck = await ascRequest<JsonApiResource<BetaAppReviewSubmissionAttributes>>(
      "GET",
      `/builds/${encodeURIComponent(build.id)}/betaAppReviewSubmission`,
      { allowStatuses: [404] },
    );
    const recheckedState = recheck.doc?.data?.attributes?.betaReviewState;
    if (recheckedState !== undefined && ALREADY_SUBMITTED_REVIEW_STATES.has(recheckedState)) {
      log(`Build is already in external review/testing (${recheckedState}).`);
      return {
        status: "already-submitted",
        appId: app.id,
        buildId: build.id,
        groupNames: targetGroupNames,
        attachedGroupNames,
        updatedLocales,
        reviewState: recheckedState,
      };
    }
    throw new Error(
      formatAscErrors(409, "POST", `${apiBaseUrl}/betaAppReviewSubmissions`, submitResult.doc),
    );
  }

  const submittedState =
    submitResult.doc?.data?.attributes?.betaReviewState ?? "WAITING_FOR_REVIEW";
  log(`Submitted build ${iosVersion} (${iosBuildNumber}) for Beta App Review (${submittedState}).`);
  return {
    status: "submitted",
    appId: app.id,
    buildId: build.id,
    groupNames: targetGroupNames,
    attachedGroupNames,
    updatedLocales,
    reviewState: submittedState,
  };
}

if (import.meta.main) {
  const { values } = NodeUtil.parseArgs({
    options: {
      version: { type: "string", default: process.env.T3CODE_MOBILE_VERSION ?? "" },
      "build-number": { type: "string", default: process.env.T3EXTEND_IOS_BUILD_NUMBER ?? "" },
      "release-version": { type: "string", default: process.env.T3EXTEND_RELEASE_VERSION ?? "" },
      "bundle-id": { type: "string", default: process.env.T3EXTEND_IOS_BUNDLE_ID ?? FORK.appId },
      changelog: { type: "string", default: "" },
      "external-groups": {
        type: "string",
        default: process.env.T3EXTEND_IOS_TESTFLIGHT_EXTERNAL_GROUPS ?? "",
      },
      "key-id": { type: "string", default: process.env.T3EXTEND_ASC_KEY_ID ?? "" },
      "issuer-id": { type: "string", default: process.env.T3EXTEND_ASC_ISSUER_ID ?? "" },
      "key-file": { type: "string", default: process.env.T3EXTEND_ASC_KEY_FILE ?? "" },
      "timeout-minutes": { type: "string", default: "25" },
      "poll-seconds": { type: "string", default: "20" },
    },
  });

  const keyFile = values["key-file"].trim();
  if (!keyFile) {
    throw new Error("--key-file or T3EXTEND_ASC_KEY_FILE is required.");
  }
  const privateKeyPem = NodeFS.readFileSync(keyFile, "utf8");
  const changelogPath = values.changelog.trim();
  const changelogMarkdown =
    changelogPath && NodeFS.existsSync(changelogPath)
      ? NodeFS.readFileSync(changelogPath, "utf8")
      : undefined;
  const timeoutMinutes = Number(values["timeout-minutes"]);
  const pollSeconds = Number(values["poll-seconds"]);

  await submitBuildToExternalTestFlight({
    keyId: values["key-id"],
    issuerId: values["issuer-id"],
    privateKeyPem,
    bundleId: values["bundle-id"],
    iosVersion: values.version,
    iosBuildNumber: values["build-number"],
    releaseVersion: values["release-version"],
    ...(changelogMarkdown !== undefined ? { changelogMarkdown } : {}),
    externalGroups: parseExternalGroupList(values["external-groups"]),
    timeoutMs:
      Number.isFinite(timeoutMinutes) && timeoutMinutes > 0 ? timeoutMinutes * 60_000 : 25 * 60_000,
    pollIntervalMs: Number.isFinite(pollSeconds) && pollSeconds > 0 ? pollSeconds * 1_000 : 20_000,
  });
}
