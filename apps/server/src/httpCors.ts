import { ORCHESTRATION_PROTOCOL_HEADER } from "@t3tools/contracts";
import { FORK } from "@t3tools/shared/forkIdentity"; // fork: identity

export const browserApiCorsAllowedMethods = ["GET", "POST", "OPTIONS"] as const;
export const browserApiCorsAllowedHeaders = [
  "authorization",
  "b3",
  "traceparent",
  "content-type",
  "content-encoding",
  "dpop",
  "if-none-match",
  "if-modified-since",
  // Disk-image previews probe with a suffix range (`bytes=-512`), which is not CORS-safelisted.
  "range",
  ORCHESTRATION_PROTOCOL_HEADER,
] as const;
// fork: `t3x-reason` says why a device pass was refused (DeviceAssertionAuth); the CORS middleware
// replaces the header that route sets, so it is listed here too.
export const browserApiCorsExposedHeaders = ["etag", "content-range", "t3x-reason"] as const;

export const DESKTOP_RENDERER_ORIGINS = [
  `${FORK.scheme}://app`,
  `${FORK.schemeDev}://app`,
] as const; // fork: own scheme

/** MCP refuses every browser Origin with 403, so the browser CORS layer must not answer for it. */
export const MCP_HTTP_PATH = "/mcp";
