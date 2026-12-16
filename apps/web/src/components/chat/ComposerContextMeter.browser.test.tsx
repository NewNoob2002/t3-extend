import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ContextMeter } from "@t3tools/client-runtime/state/context-window";
import type { ContextDetails } from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown";
import type { TurnSpeed } from "@t3tools/client-runtime/state/turn-speed";
import type { ContextBreakdownState } from "~/fork/contextBreakdown/useContextBreakdown";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  ring: null as { percent: number; tone: "warning" | "error" | null } | null,
  meter: null as ContextMeter | null,
  speed: null as TurnSpeed | null,
  details: null as ContextDetails | null,
  breakdown: { status: "loading" } as ContextBreakdownState,
}));

vi.mock(import("~/state/entities"), () => ({
  useThreadContextRing: () => state.ring,
  useThreadContextMeter: () => state.meter,
  useThreadLastTurnSpeed: () => state.speed,
  useThreadContextDetails: () => state.details,
}));

vi.mock(import("~/fork/contextBreakdown/contextBreakdownCommand"), async () => {
  const { Atom } = await import("effect/reactivity");
  return { contextBreakdownCommand: { permissionAtom: () => Atom.make(true) } as never };
});
vi.mock(import("~/fork/contextBreakdown/useContextBreakdown"), () => ({
  useContextBreakdown: () => ({ state: state.breakdown, refresh: vi.fn() }),
}));

import { render } from "../../../test/render";
import { ComposerContextMeter } from "./ComposerContextMeter";

const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");

function setup(percent: number, tone: "warning" | "error" | null = null, withSpeed = true) {
  state.ring = { percent, tone };
  state.meter = {
    percent,
    usedTokens: 97_807,
    maxTokens: 272_000,
    tone,
    autoCompactPercent: 70,
  };
  state.speed = withSpeed
    ? {
        providerTurnId: "turn-1",
        outputTokens: 400,
        decodeMs: 9_000,
        tokensPerSecond: 44.4,
        turnMs: 20_000,
        firstTokenMs: 1_200,
      }
    : null;
}

it("shows usage and speed, and compacts from the popover", async () => {
  setup(36);
  const onCompact = vi.fn();
  await using screen = await render(
    <ComposerContextMeter
      environmentId={environmentId}
      threadId={threadId}
      compact={false}
      compactBlocker={null}
      onCompact={onCompact}
    />,
    { router: false }, // no navigation; the meter only renders popovers
  );
  await expect.element(screen.getByText("44 tok/s", { exact: false })).toBeVisible();

  await screen.getByRole("button", { name: "Context usage 36%" }).click();
  await expect.element(page.getByText("97,807 / 272,000 tokens")).toBeVisible();
  await expect.element(page.getByText("Compacts automatically at 70%")).toBeVisible();
  await expect.element(page.getByText("First token 1.2s")).toBeVisible();

  await page.getByRole("button", { name: "Compact now" }).click();
  expect(onCompact).toHaveBeenCalledOnce();
});

it("opens on hover as well as on click", async () => {
  setup(36);
  await using screen = await render(
    <ComposerContextMeter
      environmentId={environmentId}
      threadId={threadId}
      compact={false}
      compactBlocker={null}
      onCompact={vi.fn()}
    />,
    { router: false }, // no navigation; the meter only renders popovers
  );
  await userEvent.hover(screen.getByRole("button", { name: "Context usage 36%" }));
  await expect.element(page.getByText("97,807 / 272,000 tokens")).toBeVisible();

  await userEvent.unhover(screen.getByRole("button", { name: "Context usage 36%" }));
  await userEvent.hover(screen.getByRole("button", { name: "~44 tok/s" }));
  await expect.element(page.getByText("Total time")).toBeVisible();
});

it("disables Compact now with the reason beside it, and keeps the ring alone when narrow", async () => {
  setup(83, "warning");
  await using screen = await render(
    <ComposerContextMeter
      environmentId={environmentId}
      threadId={threadId}
      compact
      compactBlocker="working"
      onCompact={vi.fn()}
    />,
    { router: false }, // no navigation; the meter only renders popovers
  );
  expect(screen.container.textContent).not.toContain("tok/s");
  expect(screen.container.textContent).not.toContain("83%");

  await screen.getByRole("button", { name: "Context usage 83%" }).click();
  await expect.element(page.getByRole("button", { name: "Compact now" })).toBeDisabled();
  await expect.element(page.getByText("Wait for the current turn to finish.")).toBeVisible();
});

it("renders nothing without data", async () => {
  state.ring = null;
  state.meter = null;
  state.speed = null;
  await using screen = await render(
    <ComposerContextMeter
      environmentId={environmentId}
      threadId={threadId}
      compact={false}
      compactBlocker={null}
      onCompact={vi.fn()}
    />,
    { router: false }, // no navigation; the meter only renders popovers
  );
  expect(screen.container.querySelector("[data-chat-composer-context-meter]")).toBeNull();
});

it("shows the cache and, once asked, what the context is made of", async () => {
  setup(44);
  state.details = {
    driver: "claudeAgent",
    promptTokens: 447_134,
    cacheReadTokens: 447_100,
    cacheWriteTokens: 33,
    uncachedTokens: 1,
    hitPercent: 99.9,
  };
  state.breakdown = {
    status: "ready",
    breakdown: {
      basis: "exact",
      source: "resumed",
      model: null,
      totalTokens: 97_807,
      maxTokens: 272_000,
      categories: [
        { id: "system_prompt", kind: "used", tokens: 1_800 },
        { id: "memory_files", kind: "used", tokens: 8_400, count: 1 },
        { id: "messages", kind: "used", tokens: 87_607 },
        { id: "free_space", kind: "free", tokens: 174_193 },
      ],
      memoryFiles: [{ name: "/work/CLAUDE.md", detail: "Project", tokens: 8_400 }],
      skills: [],
      agents: [],
      mcpTools: [],
      generatedAt: "2026-12-11T10:00:00.000Z",
    },
  };
  await using screen = await render(
    <ComposerContextMeter
      environmentId={environmentId}
      threadId={threadId}
      compact={false}
      compactBlocker={null}
      onCompact={vi.fn()}
    />,
    { router: false }, // no navigation; the meter only renders popovers
  );
  await screen.getByRole("button", { name: "Context usage 44%" }).click();
  await expect.element(page.getByText("99.9%")).toBeVisible();
  await expect.element(page.getByText("Read 447K · Written 33 · Uncached 1")).toBeVisible();
  expect(page.getByText("System prompt").query()).toBeNull();

  await page.getByRole("button", { name: "View breakdown" }).click();
  await expect.element(page.getByText("System prompt")).toBeVisible();
  await expect.element(page.getByText("0.7%")).toBeVisible();
  await expect.element(page.getByText("MCP tools weren't counted", { exact: false })).toBeVisible();
  await expect.element(page.getByText("Not counted")).toBeVisible();

  await page.getByRole("button", { name: "Memory files" }).click();
  await expect.element(page.getByText("/work/CLAUDE.md")).toBeVisible();

  await page.getByRole("button", { name: "Hide breakdown" }).click();
  await expect.element(page.getByRole("button", { name: "View breakdown" })).toBeVisible();
});

it("offers no breakdown for a provider that cannot give one", async () => {
  setup(44);
  state.details = {
    driver: "other",
    promptTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    uncachedTokens: null,
    hitPercent: null,
  };
  await using screen = await render(
    <ComposerContextMeter
      environmentId={environmentId}
      threadId={threadId}
      compact={false}
      compactBlocker={null}
      onCompact={vi.fn()}
    />,
    { router: false }, // no navigation; the meter only renders popovers
  );
  await screen.getByRole("button", { name: "Context usage 44%" }).click();
  await expect.element(page.getByText("97,807 / 272,000 tokens")).toBeVisible();
  expect(page.getByRole("button", { name: "View breakdown" }).query()).toBeNull();
  expect(page.getByText("Cache hit rate").query()).toBeNull();
});

const codexDetails: ContextDetails = {
  driver: "codex",
  promptTokens: 9_000,
  cacheReadTokens: 6_000,
  cacheWriteTokens: null,
  uncachedTokens: 3_000,
  hitPercent: 66.6,
};

const renderMeter = () =>
  render(
    <ComposerContextMeter
      environmentId={environmentId}
      threadId={threadId}
      compact={false}
      compactBlocker={null}
      onCompact={vi.fn()}
    />,
    { router: false }, // no navigation; the meter only renders popovers
  );

async function openBreakdown(screen: Awaited<ReturnType<typeof renderMeter>>) {
  await screen.getByRole("button", { name: "Context usage 44%" }).click();
  // The open state is remembered on the device, so an earlier test may have left it open.
  const view = page.getByRole("button", { name: "View breakdown" });
  if (view.query() !== null) await view.click();
}

it("says a Codex conversation is too long to break down, and still shows the total and cache", async () => {
  setup(44);
  state.details = codexDetails;
  state.breakdown = { status: "error", reason: "too_large" };
  await using screen = await renderMeter();
  await openBreakdown(screen);
  await expect
    .element(page.getByText("The conversation's record is too long to estimate its parts."))
    .toBeVisible();
  await expect.element(page.getByText("97,807 / 272,000 tokens")).toBeVisible();
  await expect.element(page.getByText("66.6%")).toBeVisible();
});

it("names what a continued Codex conversation's file lacks instead of spreading it over the parts", async () => {
  setup(44);
  state.details = codexDetails;
  state.breakdown = {
    status: "ready",
    breakdown: {
      basis: "estimated",
      source: "transcript",
      model: null,
      totalTokens: 97_807,
      maxTokens: 272_000,
      categories: [
        { id: "skills", kind: "used", tokens: 3_000 },
        { id: "earlier_history", kind: "used", tokens: 94_807 },
        { id: "free_space", kind: "free", tokens: 174_193 },
      ],
      memoryFiles: [],
      skills: [],
      agents: [],
      mcpTools: [],
      generatedAt: "2026-12-11T10:00:00.000Z",
    },
  };
  await using screen = await renderMeter();
  await openBreakdown(screen);
  await expect.element(page.getByText("Earlier history (not recorded)")).toBeVisible();
  await expect.element(page.getByText("only the total is known", { exact: false })).toBeVisible();
});

// fork: the turn model is not evidence of a response declaration.
it("shows an observed change, incomplete coverage and the per-response effort", async () => {
  setup(36);
  state.details = {
    driver: "codex",
    promptTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    uncachedTokens: null,
    hitPercent: null,
    lastTurn: {
      model: "model-a",
      modelObservation: {
        requestedModel: "model-a",
        responseCount: 2,
        responses: [{ ordinal: 2, model: "model-b", effort: "high", serviceTier: "default" }],
      },
    },
  };
  await using screen = await renderMeter();
  await screen.getByRole("button", { name: "Context usage 36%" }).click();
  await expect.element(page.getByText("Model names differ")).toBeVisible();
  await expect.element(page.getByText("Partial response data")).toBeVisible();
  await page.getByText("Response details").click();
  await expect.element(page.getByRole("cell", { name: "2" })).toBeVisible();
  await expect.element(page.getByRole("cell", { name: "high" })).toBeVisible();
  await expect.element(page.getByRole("cell", { name: "default" })).toBeVisible();
});
