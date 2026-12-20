import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  FORK_PUSH_WS_METHODS,
  FORK_THEME_BACKGROUND_WS_METHODS,
  WS_METHODS,
  clientRpcRequiredScopes,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import * as Story from "../testkit/story/Story.ts";

const { Commands } = Story;

describe("Spec (fork): Command Permissions", () => {
  it.effect(
    "requires the provider grant to refresh other Antigravity accounts, isolated per environment",
    () => {
      const target = Commands.host("target", { label: "Target Host" });
      const other = Commands.host("other", { label: "Other Host" });

      return Story.make({
        name: "fork-permissions-antigravity-refresh",
        hosts: [target, other],
      })(
        Commands.connect(target),
        Commands.connect(other),
        Commands.grant(target, [AuthOrchestrationOperateScope]),
        Commands.grant(other, []),
        Commands.expectDenied(target, WS_METHODS.providerAuthRefreshAccounts, {
          requiredPermission: AuthProvidersManageScope,
        }),
        Commands.grant(target, [AuthProvidersManageScope]),
        Commands.expectAllowed(target, WS_METHODS.providerAuthRefreshAccounts),
        Commands.expectDenied(other, WS_METHODS.providerAuthRefreshAccounts),
      );
    },
  );

  it("guards UnifiedPush writes with read scope and leaves status read unguarded", () => {
    for (const method of [
      FORK_PUSH_WS_METHODS.register,
      FORK_PUSH_WS_METHODS.unregister,
      FORK_PUSH_WS_METHODS.sendTest,
    ]) {
      expect(clientRpcRequiredScopes(method, { deviceId: "d" })).toEqual([
        AuthOrchestrationReadScope,
      ]);
    }
    expect(clientRpcRequiredScopes(FORK_PUSH_WS_METHODS.status, { deviceId: "d" })).toEqual([]);
  });

  it.effect(
    "enforces read scope on UnifiedPush write RPCs and settings write scope on theme background RPCs",
    () => {
      const target = Commands.host("target", { label: "Target Host" });
      const other = Commands.host("other", { label: "Other Host" });
      const pushWrites = [
        FORK_PUSH_WS_METHODS.register,
        FORK_PUSH_WS_METHODS.unregister,
        FORK_PUSH_WS_METHODS.sendTest,
      ] as const;
      const themeBackgroundWrites = [
        FORK_THEME_BACKGROUND_WS_METHODS.createUploadUrl,
        FORK_THEME_BACKGROUND_WS_METHODS.adoptPublished,
      ] as const;

      return Story.make({
        name: "fork-permissions-push-and-theme-background",
        hosts: [target, other],
      })(
        Commands.connect(target),
        Commands.connect(other),
        Commands.grant(other, []),

        ...pushWrites.flatMap((method) => [
          Commands.grant(target, []),
          Commands.expectDenied(target, method, { requiredPermission: AuthOrchestrationReadScope }),
          Commands.grant(target, [AuthOrchestrationReadScope]),
          Commands.expectAllowed(target, method),
          Commands.expectDenied(other, method),
        ]),

        ...themeBackgroundWrites.flatMap((method) => [
          Commands.grant(target, [AuthOrchestrationOperateScope]),
          Commands.expectDenied(target, method, { requiredPermission: AuthSettingsWriteScope }),
          Commands.grant(target, [AuthSettingsWriteScope]),
          Commands.expectAllowed(target, method),
          Commands.expectDenied(other, method),
        ]),
      );
    },
  );

  it("asks for settings write scope on theme background upload and adoption", () => {
    expect(
      clientRpcRequiredScopes(FORK_THEME_BACKGROUND_WS_METHODS.createUploadUrl, { sizeBytes: 1 }),
    ).toEqual([AuthSettingsWriteScope]);
    expect(
      clientRpcRequiredScopes(FORK_THEME_BACKGROUND_WS_METHODS.adoptPublished, { themeId: "x" }),
    ).toEqual([AuthSettingsWriteScope]);
  });
});
