import type { ThemePresetSeed } from "../presets";
import { fill } from "./fill";

// fork: Island. Cream paper, a sage sidebar, heavy deep-green outlines, leaf-shaped corners and
// small static ornaments (leaves, flowers, a postmark). Mochi is pink with thin lines and pills;
// Island is natural colors with thick outlines. Ornaments sit in bands, headers, cards and a few
// small spots behind the messages; they are faint and static, and running text is not set on them.
const SANS =
  '"Avenir Next", "SF Pro Rounded", "Trebuchet MS", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
const MONO = 'Menlo, "SF Mono", "Cascadia Mono", Consolas, "Courier New", monospace';

const svg = (width: number, height: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}' viewBox='0 0 ${width} ${height}'>${body}</svg>`,
  )}")`;

const sprig = (leaf: string, stem: string) =>
  svg(
    64,
    64,
    `<path d='M8 60 C14 46 22 30 36 8' fill='none' stroke='${stem}' stroke-width='2' stroke-linecap='round'/>` +
      `<g fill='${leaf}'><path d='M20 40 C8 38 6 26 10 20 C22 22 26 32 20 40Z'/>` +
      `<path d='M28 28 C18 24 18 12 24 8 C34 12 36 22 28 28Z'/>` +
      `<path d='M38 18 C30 12 32 4 38 2 C46 6 46 14 38 18Z'/>` +
      `<path d='M24 52 C30 46 40 46 44 52 C38 58 28 58 24 52Z'/></g>`,
  );

// Small ornaments for the page, one picture each, placed by percentages a few at a time.
const leaf = (fillColor: string, rotate: number) =>
  svg(
    32,
    32,
    `<g transform='rotate(${rotate} 16 16)'><path d='M6 26 C4 14 12 5 26 5 C27 18 19 27 6 26Z' fill='${fillColor}'/><path d='M7 25 L22 9' stroke='white' stroke-opacity='0.55' stroke-width='1.2' stroke-linecap='round'/></g>`,
  );
const flower = (petal: string, heart: string, rotate: number) =>
  svg(
    32,
    32,
    `<g transform='rotate(${rotate} 16 16)' fill='${petal}'><circle cx='16' cy='8' r='5'/><circle cx='24' cy='14' r='5'/><circle cx='21' cy='23' r='5'/><circle cx='11' cy='23' r='5'/><circle cx='8' cy='14' r='5'/><circle cx='16' cy='16' r='3.4' fill='${heart}'/></g>`,
  );
const spot = (fillColor: string) =>
  svg(
    48,
    40,
    `<path d='M6 22 C2 10 14 2 26 4 C40 6 46 18 40 28 C34 38 14 38 6 22Z' fill='${fillColor}'/>`,
  );

// A band with a wavy lower edge, and a wavy line that repeats along x.
const band = (fillColor: string) =>
  svg(16, 10, `<path d='M0 0H16V6Q12 10 8 6T0 6Z' fill='${fillColor}'/>`);
const wave = (stroke: string) =>
  svg(
    16,
    8,
    `<path d='M0 4 Q4 1 8 4 T16 4' fill='none' stroke='${stroke}' stroke-width='1.8' stroke-linecap='round'/>`,
  );
const stamp = (ring: string, leaf: string) =>
  svg(
    44,
    44,
    `<circle cx='22' cy='22' r='19' fill='none' stroke='${ring}' stroke-width='2' stroke-dasharray='3 2.4'/>` +
      `<path d='M13 29 C11 20 17 13 31 12 C32 24 26 31 13 29Z' fill='${leaf}'/>` +
      `<path d='M14 28 L28 15' stroke='${ring}' stroke-width='1.4' stroke-linecap='round'/>`,
  );

const POPUPS = `[data-slot="dialog-popup"], [data-slot="command-dialog-popup"], [data-slot="popover-popup"], [data-slot="menu-popup"],
[data-slot="select-popup"], [data-slot="combobox-surface"], [data-slot="alert-dialog-popup"], [data-slot="toast-popup"]`;

const CSS = `:root {
  --t3x-is-line: #3f5a4a;
  --t3x-is-edge: #cfc3a4;
  --t3x-is-edge-dark: #b3a57f;
  --t3x-is-err: #c46a4f;
  --t3x-is-leaf: #7fa07a;
  --t3x-is-cream: #fff8e8;
  --t3x-is-code: #fff8e8;
  --t3x-is-sage: #cfe0c4;
  --t3x-is-pale: #e4eed9;
  --t3x-is-clay: #d9b7a6;
  --t3x-is-clay-pale: #f5e4d0;
  --t3x-is-margin: #b9cfa9;
  --t3x-is-leafshape: 20px 7px 20px 7px;
  --t3x-is-sprig-sm: ${sprig("#bcd1ae", "#a9c29a")};
  --t3x-is-o-leaf: ${leaf("#d3e2bb", -28)};
  --t3x-is-o-flower: ${flower("#f1d3c0", "#e9bd7c", 12)};
  --t3x-is-o-sprig: ${sprig("#d6e4c2", "#c2d4ac")};
  --t3x-is-o-spot: ${spot("#e9efd2")};
  --t3x-is-o-bud: ${flower("#d9e6c9", "#f1d3c0", -20)};
  --t3x-is-band: ${band("#d9e8cb")};
  --t3x-is-wave: ${wave("#a9c29a")};
  --t3x-is-stamp: ${stamp("#d9b7a6", "#e6cbb8")};
}
:root.dark {
  --t3x-is-line: #8fb59a;
  --t3x-is-edge: #3c5446;
  --t3x-is-edge-dark: #5c7a68;
  --t3x-is-err: #e08a6c;
  --t3x-is-leaf: #8fb59a;
  --t3x-is-cream: #2c3b32;
  --t3x-is-code: #121a15;
  --t3x-is-sage: #2a3a30;
  --t3x-is-pale: #33463a;
  --t3x-is-clay: #6b4a3c;
  --t3x-is-clay-pale: #3a3a2e;
  --t3x-is-margin: #46604f;
  --t3x-is-sprig-sm: ${sprig("#3a5442", "#4b6a57")};
  --t3x-is-o-leaf: ${leaf("#34493b", 34)};
  --t3x-is-o-flower: ${flower("#4a4034", "#6a5a3a", 12)};
  --t3x-is-o-sprig: ${sprig("#2f4336", "#3a5242")};
  --t3x-is-o-spot: ${spot("#2c3e33")};
  --t3x-is-o-bud: ${flower("#2f4336", "#4a4034", -20)};
  --t3x-is-band: ${band("#33463a")};
  --t3x-is-wave: ${wave("#4b6a57")};
  --t3x-is-stamp: ${stamp("#6b4a3c", "#5a4436")};
}

/* The page: faint patches of color, and five small ornaments scattered behind the messages. Their sizes follow the pane's width, within limits. Static. */
[data-workspace-area="conversation"] {
  background-image:
    var(--t3x-is-o-leaf), var(--t3x-is-o-flower), var(--t3x-is-o-sprig), var(--t3x-is-o-spot), var(--t3x-is-o-bud),
    radial-gradient(circle at 8% 6%, #eef2d6 0, transparent 34%),
    radial-gradient(circle at 96% 92%, #f7e6cf 0, transparent 38%),
    radial-gradient(circle at 70% 4%, #e8f0dc 0, transparent 26%);
  background-repeat: no-repeat;
  background-position: 15% 27%, 83% 15%, 76% 62%, 27% 55%, 52% 11%, 0 0, 0 0, 0 0;
  background-size:
    clamp(18px, 3%, 38px) auto, clamp(20px, 3.2%, 42px) auto, clamp(30px, 5%, 64px) auto,
    clamp(34px, 5.5%, 70px) auto, clamp(16px, 2.4%, 30px) auto, auto, auto, auto;
}
:root.dark [data-workspace-area="conversation"] {
  background-image:
    var(--t3x-is-o-leaf), var(--t3x-is-o-flower), var(--t3x-is-o-sprig), var(--t3x-is-o-spot), var(--t3x-is-o-bud),
    radial-gradient(circle at 8% 6%, #26382d 0, transparent 34%),
    radial-gradient(circle at 96% 92%, #33302a 0, transparent 38%);
  background-position: 15% 27%, 83% 15%, 76% 62%, 27% 55%, 52% 11%, 0 0, 0 0;
  background-size:
    clamp(18px, 3%, 38px) auto, clamp(20px, 3.2%, 42px) auto, clamp(30px, 5%, 64px) auto,
    clamp(34px, 5.5%, 70px) auto, clamp(16px, 2.4%, 30px) auto, auto, auto;
}

[data-slot="sidebar-inner"] {
  border-right: 3px solid var(--t3x-is-line);
  background-image: var(--t3x-is-sprig-sm);
  background-repeat: no-repeat;
  background-position: right 14px bottom 78px;
  background-size: 52px 52px;
}
/* Header and footer are edged with a wavy line instead of a ruled one. */
[data-chat-header] {
  border-bottom: 0 !important;
  background-image: var(--t3x-is-wave);
  background-repeat: repeat-x;
  background-position: 0 100%;
  background-size: 16px 8px;
}
[data-slot="sidebar-footer"] {
  border-top: 0;
  background-image: var(--t3x-is-band);
  background-repeat: repeat-x;
  background-position: 0 0;
  background-size: 16px 10px;
  padding-top: 14px;
}
/* Rules in the chat turn to dots and take the leaf green; a card with its own meaning (warning, error) keeps its color. */
.messages-timeline-scroll { --contrast-border: var(--t3x-is-margin); }
.messages-timeline-scroll :where(div) { border-style: dotted; }
.chat-markdown td { border-bottom-style: dotted; border-color: var(--t3x-is-margin); }

/* The open row is a cream tab with its own outline. */
[data-thread-item] [data-sidebar-row] { border-radius: 14px !important; }
[data-thread-item] [data-sidebar-row][aria-current="page"] {
  background: var(--t3x-is-cream) !important;
  border: 2px solid var(--t3x-is-line);
}

/* Replies run beside a leaf-green margin stroke; headings sit on a wavy line with a leaf. */
[data-message-role="assistant"] .chat-markdown {
  padding-left: 10px;
  border-left: 3px solid var(--t3x-is-margin);
  border-radius: 3px;
}
[data-message-role="user"] [data-user-message-bubble] {
  background: ${fill("var(--t3x-is-cream)")} !important;
  border: 2px solid var(--t3x-is-line) !important;
  border-radius: var(--t3x-is-leafshape) !important;
  box-shadow: 0 3px 0 var(--t3x-is-clay) !important;
}
.chat-markdown a { color: #a8532f !important; text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 3px; }
:root.dark .chat-markdown a { color: #f0a47e !important; }
.chat-markdown h1, .chat-markdown h2, .chat-markdown h3 {
  width: fit-content;
  padding-bottom: 6px;
  background-image: var(--t3x-is-wave);
  background-repeat: repeat-x;
  background-position: 0 100%;
  background-size: 16px 8px;
}
.chat-markdown h1::before, .chat-markdown h2::before {
  content: "";
  content: "" / "";
  display: inline-block;
  width: 0.55em;
  height: 0.55em;
  margin-right: 0.45em;
  border-radius: 0 100% 0 100%;
  background: var(--t3x-is-leaf);
  transform: translateY(-0.05em);
}
.chat-markdown-codeblock {
  background: ${fill("var(--t3x-is-code)")} !important;
  border: 2px solid var(--t3x-is-edge) !important;
  border-radius: 16px !important;
}
.chat-markdown-codeblock-header {
  background-color: ${fill("var(--t3x-is-pale)")};
  background-image: radial-gradient(circle at 3px 3px, var(--t3x-is-margin) 1.3px, transparent 1.7px);
  background-size: 10px 10px;
  border-bottom: 2px solid var(--t3x-is-edge);
}
.chat-markdown th { background: var(--t3x-is-pale); }
.chat-markdown :is(th, td) { padding: 5px 10px !important; }

/* Tool rows have a leaf-green stroke down the left, drawn inside the row because the chat lane clips anything
   outside it: solid for a plain row, dotted while it runs, clay when it failed. The outputs card carries a postmark. */
[data-work-entry-id] {
  padding-left: 11px;
  background-image: linear-gradient(var(--t3x-is-margin), var(--t3x-is-margin));
  background-repeat: no-repeat;
  background-size: 3px 100%;
  border-radius: 4px 10px 10px 4px;
}
[data-work-entry-id][data-tool-status="error"] {
  background-image: linear-gradient(var(--t3x-is-err), var(--t3x-is-err));
  background-size: 4px 100%;
}
[data-work-entry-id][data-tool-status="running"] {
  background-image: repeating-linear-gradient(180deg, var(--t3x-is-line) 0 3px, transparent 3px 7px);
  background-size: 3px 100%;
}
[data-assistant-outputs] {
  background-color: ${fill("var(--t3x-is-clay-pale)")} !important;
  background-image: var(--t3x-is-stamp);
  background-repeat: no-repeat;
  background-position: right 44px top 6px;
  background-size: 34px 34px;
  border: 2px solid var(--t3x-is-line) !important;
  border-radius: 20px 8px 20px 8px !important;
  box-shadow: 0 3px 0 var(--t3x-is-clay) !important;
}

[data-slot="composer-host"] {
  background: ${fill("var(--t3x-is-cream)")} !important;
  border: 2px solid var(--t3x-is-line) !important;
  border-radius: 24px !important;
  box-shadow: 0 4px 0 var(--t3x-is-sage) !important;
}
[data-slot="composer-host"]:focus-within { border-color: #a8532f !important; }

/* Buttons are keys with a pressed edge; the shadow is the edge, so the focus ring is an outline. */
[data-slot="button"] {
  border: 2px solid var(--t3x-is-line) !important;
  border-radius: 12px !important;
  box-shadow: 0 2px 0 var(--t3x-is-line) !important;
}
[data-slot="button"]:focus-visible { outline: 2px solid #a8532f; outline-offset: 2px; }
[data-slot="button"]:active { box-shadow: inset 0 2px 0 var(--t3x-is-edge) !important; transform: translateY(2px); }
/* Inputs and selects are pills with room for the text. A text field draws its box on input-control (and
   a group of fields draws its own); only the search fields in the sidebars have none, so there the pill is the field itself. */
[data-slot="input-control"] {
  border-color: var(--t3x-is-edge-dark);
  border-radius: 999px;
  padding-inline: 6px;
}
[data-slot="input-control"]:has([data-slot="input"][type="search"], [data-slot="input"][role="combobox"]) {
  padding-inline: 0;
}
[data-slot="input"][type="search"], [data-slot="input"][role="combobox"] {
  border: 2px solid var(--t3x-is-edge) !important;
  border-radius: 999px !important;
  padding-inline: 16px !important;
}
/* The font picker and other dropdown buttons in settings; the sidebar's and the branch picker's use the same slot. */
[data-settings-page-scroll] [data-slot="combobox-trigger"] {
  border: 2px solid var(--t3x-is-edge) !important;
  border-radius: 999px !important;
  padding-inline: 16px !important;
}
[data-slot="select-trigger"] {
  border: 2px solid var(--t3x-is-edge) !important;
  border-radius: 999px !important;
  padding-inline: 16px !important;
}
[data-slot="textarea"] {
  border: 2px solid var(--t3x-is-edge) !important;
  border-radius: 18px !important;
  padding-inline: 14px !important;
}
[data-slot="badge"] { border: 1px solid var(--t3x-is-line) !important; border-radius: 999px !important; }
${POPUPS} {
  border: 2px solid var(--t3x-is-line) !important;
  border-radius: 22px 8px 22px 8px !important;
  box-shadow: 0 4px 0 var(--t3x-is-edge) !important;
}
[data-slot="dialog-header"] {
  padding-bottom: 12px;
  background-image: var(--t3x-is-wave);
  background-repeat: repeat-x;
  background-position: 0 100%;
  background-size: 16px 8px;
}
[data-slot="menu-item"], [data-slot="select-item"], [data-slot="combobox-item"] { border-radius: 12px !important; }
[data-slot="menu-item"][data-highlighted], [data-slot="select-item"][data-highlighted], [data-slot="combobox-item"][data-highlighted] { background: var(--t3x-is-sage) !important; }
[data-slot="tooltip-popup"] {
  border: 2px solid var(--t3x-is-line) !important;
  border-radius: 12px 4px 12px 4px !important;
}

/* The details card: leaf-cornered, outlined in green, with a sage band and wavy edge across its head. */
[data-thread-details-card] {
  background-color: ${fill("var(--t3x-is-cream)")} !important;
  background-image: var(--t3x-is-band) !important;
  background-repeat: repeat-x !important;
  background-position: 0 0 !important;
  background-size: 16px 10px !important;
  border: 2px solid var(--t3x-is-line) !important;
  border-radius: 22px 8px 22px 8px !important;
  box-shadow: 0 4px 0 var(--t3x-is-sage) !important;
}
[data-thread-details-card] * { border-style: dotted; border-color: var(--t3x-is-margin); }

.messages-timeline-scroll::-webkit-scrollbar { width: 12px; }
.messages-timeline-scroll::-webkit-scrollbar-thumb { background: var(--t3x-is-edge); border-radius: 999px; border: 3px solid transparent; background-clip: padding-box; }
svg.lucide { stroke-width: 2.25; stroke-linecap: round; stroke-linejoin: round; }

/* Chat tabs and tiled panes: pill tabs on a dotted line, the open one a cream pill with a green outline, the current pane framed in leaf green. Twelve panes would be crowded with five ornaments each, so a pane keeps two. */
[data-chat-tab-strip] { border-bottom: 2px dotted var(--t3x-is-margin); }
[data-chat-tab] { border: 2px solid transparent; border-radius: 999px; background: transparent; }
[data-chat-tab]:hover { background: var(--t3x-is-pale); }
[data-chat-tab][aria-selected="true"] { background: var(--t3x-is-cream); border-color: var(--t3x-is-line); box-shadow: inset 0 -2px 0 var(--t3x-is-clay); }
/* Small buttons in a tab or a pane's title bar are flat: a key with a pressed edge is too heavy at this size. */
[data-chat-tab] [data-slot="button"], [data-chat-tile-controls] [data-slot="button"] {
  border: 0 !important;
  border-radius: 999px !important;
  box-shadow: none !important;
  background: transparent !important;
  transform: none !important;
}
[data-chat-tab] [data-slot="button"]:hover, [data-chat-tile-controls] [data-slot="button"]:hover { background: var(--t3x-is-sage) !important; }
[data-chat-tile][data-chat-tile-active="true"] [data-chat-header] { background-color: var(--t3x-is-pale); }
[data-chat-tile][data-chat-tile-active="false"] [data-chat-header] { background-color: transparent; }
[data-chat-tile-ring] { inset: 2px; z-index: 30; box-shadow: inset 0 0 0 2px var(--t3x-is-line); }
:root [data-chat-tile] [data-workspace-area="conversation"] {
  background-image: var(--t3x-is-o-leaf), var(--t3x-is-o-flower), radial-gradient(circle at 8% 6%, var(--t3x-is-pale) 0, transparent 34%);
  background-repeat: no-repeat;
  background-position: 15% 27%, 83% 15%, 0 0;
  background-size: clamp(18px, 3%, 38px) auto, clamp(20px, 3.2%, 42px) auto, auto;
}
[data-chat-tiles-grid] [data-right-panel-divider-line] { background: none; border: 0 dotted var(--t3x-is-margin); }
[data-chat-tiles-grid] [data-right-panel-divider][aria-orientation="vertical"] [data-right-panel-divider-line] { width: 0; border-left-width: 3px; }
[data-chat-tiles-grid] [data-right-panel-divider][aria-orientation="horizontal"] [data-right-panel-divider-line] { height: 0; border-top-width: 3px; }
[data-chat-tiles-grid] [data-right-panel-divider]:hover [data-right-panel-divider-line] { border-color: var(--t3x-is-line); }
[data-chat-tile] [data-slot="composer-context-strip"] { padding-top: 0.5rem; }
[data-chat-tile] [data-slot="composer-host"] { box-shadow: 0 3px 0 var(--t3x-is-sage) !important; }
/* The popover is wider than its viewport by the border beyond 1px, which clips the list on the right. */
[data-context-meter-details] { margin-right: 2px; }
[data-context-breakdown] { border-top: 2px dotted var(--t3x-is-margin); }
[data-context-breakdown-bar] { height: 0.75rem; border: 2px solid var(--t3x-is-edge); border-radius: 999px; }
`;

export const ISLAND_SEED: ThemePresetSeed = {
  id: "studio-island",
  label: "Island",
  appearance: "light",
  palette: {
    canvas: "#fbf3df",
    accent: "#a8532f",
    colors: {
      surface: "#fff8e8",
      surfaceRaised: "#fdf6e3",
      surfaceOverlay: "#fffdf5",
      secondary: "#f1e4c8",
      secondaryForeground: "#2a3c30",
      muted: "#f1e4c8",
      mutedForeground: "#41564a",
      accentForeground: "#fff8e8",
      accentSurface: "#f2d9c4",
      accentSurfaceForeground: "#2a3c30",
      toolbarControl: "#fdf6e3",
      toolbarControlHover: "#f1e4c8",
      text: "#263a2c",
      textMuted: "#46594b",
      secondaryLabel: "#41564a",
      placeholder: "#435a49",
      border: "#cfc3a4",
      input: "#cfc3a4",
      focus: "#3f5a4a",
      messageSurface: "#fff8e8",
      messageForeground: "#2a3c30",
      messageAction: "#a8532f",
      messageActionForeground: "#fff8e8",
      messageActionHover: "#8f4524",
      warningForeground: "#7a4a00",
      sidebar: "#cfe0c4",
      sidebarForeground: "#2f4436",
      sidebarMutedForeground: "#2e4034",
      sidebarControlSurface: "#dcead2",
      sidebarRowHover: "#dcead2",
      sidebarRowActive: "#fff8e8",
      sidebarRowSelected: "#fff8e8",
      sidebarBorder: "#3f5a4a",
      codeBackground: "#f4ecd8",
      codeForeground: "#2a3c30",
    },
  },
  variant: {
    canvas: "#1f2a24",
    accent: "#e59a74",
    colors: {
      surface: "#243029",
      surfaceRaised: "#2a382f",
      surfaceOverlay: "#2e3d34",
      secondary: "#33443a",
      secondaryForeground: "#f1ead6",
      muted: "#2a382f",
      mutedForeground: "#b9c8b9",
      accentForeground: "#1f2a24",
      accentSurface: "#4a3a30",
      accentSurfaceForeground: "#f1ead6",
      toolbarControl: "#2a382f",
      toolbarControlHover: "#33443a",
      text: "#f1ead6",
      textMuted: "#b9c8b9",
      secondaryLabel: "#b9c8b9",
      placeholder: "#9fb09f",
      errorForeground: "#ffb4a8",
      border: "#3c5446",
      input: "#4d6a59",
      focus: "#8fb59a",
      messageSurface: "#2c3b32",
      messageForeground: "#f1ead6",
      messageAction: "#e59a74",
      messageActionForeground: "#1f2a24",
      messageActionHover: "#f0ab88",
      sidebar: "#2a3a30",
      sidebarForeground: "#f1ead6",
      sidebarMutedForeground: "#b9c8b9",
      sidebarControlSurface: "#33443a",
      sidebarRowHover: "#33443a",
      sidebarRowActive: "#2c3b32",
      sidebarRowSelected: "#2c3b32",
      sidebarBorder: "#8fb59a",
      codeBackground: "#1b241f",
      codeForeground: "#f1ead6",
    },
  },
  look: {
    fontUi: SANS,
    fontCode: MONO,
    radius: 20,
    shadow: 60,
    density: 102,
    chatWidth: "comfortable",
  },
  css: CSS,
};
