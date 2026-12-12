// oxlint-disable effecttsgo/node-builtin-import -- a plain test that scans the source tree once.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { THEME_CSS_HOOKS } from "@t3tools/shared/themeCss";
import { expect, it } from "vite-plus/test";

const sourceDirectory = import.meta.dirname;
const source = NodeFS.readdirSync(sourceDirectory, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.(tsx?|css)$/.test(file) && !file.includes(".test."))
  // Preset CSS is a consumer of the hooks, not where they are set: counting it would let a
  // dropped `data-*` attribute pass on its own selector text. Comments name hooks too. The
  // Terminal preset's CSS lives in presets.ts, beside the list of presets.
  .filter((file) => !file.startsWith("fork/themeStudio/presetStyles"))
  .filter((file) => file !== NodePath.join("fork", "themeStudio", "presets.ts"))
  .map((file) =>
    NodeFS.readFileSync(NodePath.join(sourceDirectory, file), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    ),
  )
  .join("\n");

/** How the selector's hook is written in source: an attribute with its value, a bare attribute, or a class name. */
function sourcePattern(selector: string): RegExp {
  const valued = /^\[(data-[a-z0-9-]+)="([a-z-]+)"\]$/.exec(selector);
  // A value can also be set from data (`data-message-role={message.role}`).
  if (valued) {
    return new RegExp(`${valued[1]}["']?\\s*[:=]\\s*(?:["']${valued[2]}["']|\\{)`);
  }
  const attribute = /^\[(data-[a-z0-9-]+)/.exec(selector)?.[1];
  // An attribute name ends at the next character that is not part of a name, so
  // `data-chat-tile` is not found in `data-chat-tile-ring`.
  return attribute
    ? new RegExp(`\\b${attribute}(?![\\w-])`)
    : new RegExp(`\\b${selector.slice(1)}\\b`);
}

// Theme CSS and the agent guide rely on these selectors. Rename one in the guide too.
it.each(THEME_CSS_HOOKS.map((hook) => hook.selector))(
  "%s is still in the web source",
  (selector) => {
    expect(source).toMatch(sourcePattern(selector));
  },
);
