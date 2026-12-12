import type { ThemePresetSeed } from "../presets";
import { fill } from "./fill";

// fork: Sketchbook. Drawing paper with pencil-grey edges, a dot grid and a few doodles. Every
// floating card is a sheet of paper (corners, tape, a hard shadow). There are no ruled lines and no
// red pen, so it does not read as Manuscript. The hand face is only for headings. Ornaments are
// static gradients and data: SVGs.
const SANS =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
const MONO = '"Cascadia Code", Menlo, "SF Mono", Consolas, "Courier New", monospace';

const HAND =
  '"Bradley Hand", "Segoe Print", "Kaiti SC", "STKaiti", "KaiTi", "Comic Sans MS", cursive';

const svg = (width: number, height: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}' viewBox='0 0 ${width} ${height}'>${body}</svg>`,
  )}")`;

const scribble = (color: string) =>
  svg(
    48,
    6,
    `<path d='M0 3 Q6 0.6 12 3 T24 3 T36 3 T48 3' fill='none' stroke='${color}' stroke-width='1.3' stroke-linecap='round'/>`,
  );

// Doodles, one small picture each. They are placed in the chat by percentages, a few at a
// time and none beside another, so a narrow pane gets the same handful, scaled down.
const doodle = (color: string, rotate: number, body: string) =>
  svg(
    36,
    36,
    `<g transform='rotate(${rotate} 18 18)' fill='none' stroke='${color}' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'>${body}</g>`,
  );
const DOODLES = {
  star: (color: string) =>
    doodle(
      color,
      -12,
      "<path d='M18 4 L22 14 L33 15 L25 22 L27 32 L18 27 L9 32 L11 22 L3 15 L14 14Z'/>",
    ),
  spiral: (color: string) =>
    doodle(
      color,
      20,
      "<path d='M18 18 a2 2 0 1 1 4 0 a5 5 0 1 1 -10 0 a8 8 0 1 1 16 0 a11 11 0 1 1 -22 0'/>",
    ),
  cross: (color: string) => doodle(color, 8, "<path d='M8 8 L28 28 M28 8 L8 28'/>"),
  arrow: (color: string) =>
    doodle(color, -24, "<path d='M3 22 Q9 12 15 22 T27 22 M22 15 L30 22 L22 29'/>"),
  dots: (color: string) =>
    doodle(
      color,
      14,
      "<circle cx='8' cy='24' r='2'/><circle cx='18' cy='16' r='2'/><circle cx='28' cy='8' r='2'/>",
    ),
};

const POPUPS = `[data-slot="dialog-popup"], [data-slot="command-dialog-popup"], [data-slot="popover-popup"], [data-slot="menu-popup"],
[data-slot="select-popup"], [data-slot="combobox-surface"], [data-slot="alert-dialog-popup"], [data-slot="toast-popup"]`;

const CSS = `:root {
  --t3x-sk-ink: #2b2b2b;
  --t3x-sk-line: #7d776b;
  --t3x-sk-soft: #cfc6af;
  --t3x-sk-dot: #e3dbc5;
  --t3x-sk-paper: #fffdf6;
  --t3x-sk-note: #f7efdc;
  --t3x-sk-code: #f7efdc;
  --t3x-sk-shade: #d9d0ba;
  --t3x-sk-link: #2f5d8a;
  --t3x-sk-tape: #e8dba9;
  --t3x-sk-corner: #c7b995;
  --t3x-sk-err: #a8392f;
  --t3x-sk-scribble: ${scribble("#8d8777")};
  --t3x-sk-d-star: ${DOODLES.star("#ddd3b9")};
  --t3x-sk-d-spiral: ${DOODLES.spiral("#d8ceb4")};
  --t3x-sk-d-cross: ${DOODLES.cross("#ddd3b9")};
  --t3x-sk-d-arrow: ${DOODLES.arrow("#d8ceb4")};
  --t3x-sk-d-dots: ${DOODLES.dots("#ddd3b9")};
  --t3x-sk-wobble: 12px 5px 14px 6px / 6px 13px 5px 12px;
  --t3x-sk-wobble-sm: 7px 3px 8px 4px / 4px 8px 3px 7px;
  --t3x-sk-corners: linear-gradient(135deg, var(--t3x-sk-corner) 0 8px, transparent 8px), linear-gradient(315deg, var(--t3x-sk-corner) 0 8px, transparent 8px);
}
:root.dark {
  --t3x-sk-ink: #ebe7da;
  --t3x-sk-line: #8d8e92;
  --t3x-sk-soft: #4a4b50;
  --t3x-sk-dot: #35363b;
  --t3x-sk-paper: #26272b;
  --t3x-sk-note: #303136;
  --t3x-sk-code: #17181b;
  --t3x-sk-shade: #4a4b50;
  --t3x-sk-link: #8fb8e0;
  --t3x-sk-tape: #5b5638;
  --t3x-sk-corner: #5a5b61;
  --t3x-sk-err: #e0857b;
  --t3x-sk-scribble: ${scribble("#8d8e92")};
  --t3x-sk-d-star: ${DOODLES.star("#3d3e44")};
  --t3x-sk-d-spiral: ${DOODLES.spiral("#3a3b41")};
  --t3x-sk-d-cross: ${DOODLES.cross("#3d3e44")};
  --t3x-sk-d-arrow: ${DOODLES.arrow("#3a3b41")};
  --t3x-sk-d-dots: ${DOODLES.dots("#3d3e44")};
}

/* The page: a dot grid, with five doodles scattered over it behind the messages. Their sizes follow the pane's width, within limits. */
[data-workspace-area="conversation"] {
  background-image:
    var(--t3x-sk-d-star), var(--t3x-sk-d-spiral), var(--t3x-sk-d-cross), var(--t3x-sk-d-arrow), var(--t3x-sk-d-dots),
    radial-gradient(circle at 1px 1px, var(--t3x-sk-dot) 1px, transparent 1.4px);
  background-repeat: no-repeat, no-repeat, no-repeat, no-repeat, no-repeat, repeat;
  background-position: 17% 21%, 84% 38%, 29% 58%, 71% 64%, 56% 11%, 0 0;
  background-size:
    clamp(18px, 3.2%, 40px) auto, clamp(18px, 2.6%, 34px) auto, clamp(16px, 2.2%, 28px) auto,
    clamp(22px, 3.6%, 46px) auto, clamp(18px, 2.8%, 36px) auto, 22px 22px;
}
[data-slot="sidebar-inner"] { border-right: 1.5px solid var(--t3x-sk-soft); }
[data-chat-header] {
  border-bottom: 0 !important;
  background-image: var(--t3x-sk-scribble);
  background-repeat: repeat-x;
  background-position: 0 100%;
  background-size: 48px 6px;
}
/* The bottom bar is washi tape over a dashed line. */
[data-slot="sidebar-footer"] {
  border-top: 1.5px dashed var(--t3x-sk-soft);
  background-image: repeating-linear-gradient(135deg, var(--t3x-sk-tape) 0 5px, transparent 5px 10px);
  background-repeat: no-repeat;
  background-size: 100% 5px;
}

[data-thread-item] [data-sidebar-row] { border-radius: var(--t3x-sk-wobble-sm) !important; }
[data-thread-item] [data-sidebar-row][aria-current="page"] {
  background: repeating-linear-gradient(135deg, var(--t3x-sk-shade) 0 1px, transparent 1px 4px) !important;
  border: 1px solid var(--t3x-sk-line);
}

/* Messages: a dotted pencil margin beside the reply, dashes where the app draws a rule. */
[data-message-role="assistant"] .chat-markdown {
  padding-left: 10px;
  border-left: 2px dotted var(--t3x-sk-soft);
}
/* Rules in the chat turn to dashes and take the pencil color; a card with its own meaning (warning, error) keeps its color. */
.messages-timeline-scroll { --contrast-border: var(--t3x-sk-soft); }
.messages-timeline-scroll :where(div) { border-style: dashed; }
.chat-markdown td { border-bottom-style: dashed; border-color: var(--t3x-sk-soft); }
[data-message-role="user"] [data-user-message-bubble] {
  background: ${fill("var(--t3x-sk-note)")} !important;
  border: 1.5px solid var(--t3x-sk-line) !important;
  border-radius: var(--t3x-sk-wobble) !important;
  box-shadow: 2px 2px 0 var(--t3x-sk-shade) !important;
}
.chat-markdown a { color: var(--t3x-sk-link) !important; text-decoration: underline; text-underline-offset: 3px; }
.chat-markdown h1, .chat-markdown h2, .chat-markdown h3 {
  font-family: ${HAND};
  font-weight: 700;
  padding-bottom: 5px;
  background-image: var(--t3x-sk-scribble);
  background-repeat: repeat-x;
  background-position: 0 100%;
  background-size: 48px 6px;
}
.chat-markdown h1::before, .chat-markdown h2::before {
  content: "";
  content: "" / "";
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 8px;
  border: 1.5px solid var(--t3x-sk-line);
  border-radius: 2px 1px 3px 1px;
  transform: rotate(18deg);
}
.chat-markdown-codeblock {
  background: ${fill("var(--t3x-sk-code)")} !important;
  border: 1px dashed var(--t3x-sk-line) !important;
  border-radius: 4px 2px 5px 3px !important;
}
.chat-markdown-codeblock-header {
  border-bottom: 1px dashed var(--t3x-sk-line);
  background-image: repeating-linear-gradient(135deg, var(--t3x-sk-shade) 0 1px, transparent 1px 5px);
}
.chat-markdown table {
  border: 1.5px solid var(--t3x-sk-line);
  border-collapse: separate;
  border-spacing: 0;
  border-radius: var(--t3x-sk-wobble-sm);
  overflow: hidden;
}
.chat-markdown th { background: var(--t3x-sk-note); border-bottom: 1.5px solid var(--t3x-sk-line); }
.chat-markdown :is(th, td) { padding: 4px 10px !important; }

/* Tool and thinking rows have a pencil stroke down the left, drawn inside the row because the chat lane clips
   anything outside it: dashed for a plain row, dotted while it runs, a solid red stroke when it failed. */
[data-work-entry-id] {
  padding-left: 10px;
  background-image: repeating-linear-gradient(180deg, var(--t3x-sk-line) 0 6px, transparent 6px 10px);
  background-repeat: no-repeat;
  background-size: 2px 100%;
  border-radius: var(--t3x-sk-wobble-sm);
}
[data-work-entry-id][data-tool-status="error"] {
  background-image: linear-gradient(var(--t3x-sk-err), var(--t3x-sk-err));
  background-size: 3px 100%;
}
[data-work-entry-id][data-tool-status="running"] {
  background-image: repeating-linear-gradient(180deg, var(--t3x-sk-ink) 0 2px, transparent 2px 5px);
  background-size: 3px 100%;
}

/* The note pasted under a reply: paper, dashed edge, a strip of tape. */
[data-assistant-outputs] {
  position: relative;
  background: ${fill("var(--t3x-sk-note)")} !important;
  border: 1.5px dashed var(--t3x-sk-line) !important;
  border-radius: var(--t3x-sk-wobble) !important;
  box-shadow: 2px 2px 0 var(--t3x-sk-shade) !important;
}
[data-assistant-outputs]::before {
  content: "";
  content: "" / "";
  position: absolute;
  top: -9px;
  right: 28px;
  width: 54px;
  height: 16px;
  background: var(--t3x-sk-tape);
  transform: rotate(3deg);
  pointer-events: none;
}

[data-slot="composer-host"] {
  background: ${fill("var(--t3x-sk-paper)")} !important;
  border: 1.5px solid var(--t3x-sk-line) !important;
  border-radius: var(--t3x-sk-wobble) !important;
  box-shadow: 3px 3px 0 var(--t3x-sk-shade) !important;
}
[data-slot="composer-host"]:focus-within { border-color: var(--t3x-sk-link) !important; }

[data-slot="button"], [data-slot="input"], [data-slot="textarea"], [data-slot="select-trigger"] {
  border-radius: var(--t3x-sk-wobble-sm) !important;
}
[data-slot="badge"] { border-radius: var(--t3x-sk-wobble-sm) !important; }
[data-settings-page-scroll] [data-slot="combobox-trigger"] { border-radius: var(--t3x-sk-wobble-sm) !important; }

/* Every floating layer is a sheet of paper: pencil edge, hard shadow, photo corners top left and bottom right. */
${POPUPS} {
  border: 1.5px solid var(--t3x-sk-line) !important;
  border-radius: var(--t3x-sk-wobble) !important;
  box-shadow: 3px 3px 0 var(--t3x-sk-shade) !important;
  background-image: var(--t3x-sk-corners) !important;
  background-repeat: no-repeat !important;
  background-position: top left, bottom right !important;
  background-size: 14px 14px, 14px 14px !important;
}
[data-slot="dialog-popup"]::before, [data-slot="command-dialog-popup"]::before {
  content: "";
  content: "" / "";
  position: absolute;
  top: -4px;
  left: 50%;
  width: 72px;
  height: 14px;
  margin-left: -36px;
  background: var(--t3x-sk-tape);
  transform: rotate(-1.5deg);
  pointer-events: none;
}
[data-slot="dialog-header"] {
  padding-bottom: 8px;
  background-image: var(--t3x-sk-scribble);
  background-repeat: repeat-x;
  background-position: 0 100%;
  background-size: 48px 6px;
}
[data-slot="menu-item"][data-highlighted], [data-slot="select-item"][data-highlighted], [data-slot="combobox-item"][data-highlighted] {
  background: repeating-linear-gradient(135deg, var(--t3x-sk-shade) 0 1px, transparent 1px 4px) !important;
  outline: 1px solid var(--t3x-sk-line);
  outline-offset: -1px;
}
/* A tooltip is a sticky note. */
[data-slot="tooltip-popup"] {
  background: var(--t3x-sk-note) !important;
  color: var(--t3x-sk-ink) !important;
  border: 1px dashed var(--t3x-sk-line) !important;
  border-radius: var(--t3x-sk-wobble-sm) !important;
  box-shadow: 2px 2px 0 var(--t3x-sk-shade) !important;
}
[data-slot="dialog-backdrop"] { background-image: repeating-linear-gradient(135deg, var(--t3x-sk-shade) 0 1px, transparent 1px 7px); }

/* The details card: a card taped to the page, with dashed rules between its blocks. */
[data-thread-details-card] {
  position: relative;
  background-color: ${fill("var(--t3x-sk-paper)")} !important;
  background-image: var(--t3x-sk-corners) !important;
  background-repeat: no-repeat !important;
  background-position: top left, bottom right !important;
  background-size: 14px 14px, 14px 14px !important;
  border: 1.5px solid var(--t3x-sk-line) !important;
  border-radius: var(--t3x-sk-wobble) !important;
  box-shadow: 3px 3px 0 var(--t3x-sk-shade) !important;
}
[data-thread-details-card]::before {
  content: "";
  content: "" / "";
  position: absolute;
  top: -5px;
  left: 50%;
  width: 56px;
  height: 14px;
  margin-left: -28px;
  background: var(--t3x-sk-tape);
  transform: rotate(-2deg);
  pointer-events: none;
}
[data-thread-details-card] * { border-style: dashed; border-color: var(--t3x-sk-soft); }

.messages-timeline-scroll::-webkit-scrollbar { width: 10px; }
.messages-timeline-scroll::-webkit-scrollbar-thumb { background: var(--t3x-sk-soft); border-radius: 5px 3px 6px 4px; }
svg.lucide { stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }

/* Chat tabs and tiled panes: tabs are paper notes, the open one shaded; the current pane gets a dashed pencil frame inside its edge. Twelve panes would be crowded with five doodles each, so a pane keeps two. */
[data-chat-tab-strip] { border-bottom: 1.5px dashed var(--t3x-sk-soft); }
[data-chat-tab] { border: 1.5px solid transparent; border-radius: var(--t3x-sk-wobble-sm); background: transparent; }
[data-chat-tab]:hover { border: 1.5px dashed var(--t3x-sk-line); }
[data-chat-tab][aria-selected="true"] { background: ${fill("var(--t3x-sk-note)")}; border: 1.5px solid var(--t3x-sk-line); box-shadow: inset -2px -2px 0 var(--t3x-sk-shade); }
[data-chat-tab] [data-slot="button"], [data-chat-tile-controls] [data-slot="button"] { border-radius: 50% !important; }
[data-chat-tile][data-chat-tile-active="true"] [data-chat-header] { background-color: ${fill("var(--t3x-sk-note)")}; }
[data-chat-tile][data-chat-tile-active="false"] [data-chat-header] { background-color: transparent; }
[data-chat-tile-ring] { z-index: 30; outline: 2px dashed var(--t3x-sk-line); outline-offset: -4px; box-shadow: none; }
:root [data-chat-tile] [data-workspace-area="conversation"] {
  background-image: var(--t3x-sk-d-star), var(--t3x-sk-d-arrow), radial-gradient(circle at 1px 1px, var(--t3x-sk-dot) 1px, transparent 1.4px);
  background-repeat: no-repeat, no-repeat, repeat;
  background-position: 17% 21%, 71% 64%, 0 0;
  background-size: clamp(18px, 3.2%, 40px) auto, clamp(22px, 3.6%, 46px) auto, 22px 22px;
}
[data-chat-tiles-grid] [data-right-panel-divider-line] { background: none; border: 0 dashed var(--t3x-sk-line); }
[data-chat-tiles-grid] [data-right-panel-divider][aria-orientation="vertical"] [data-right-panel-divider-line] { width: 0; border-left-width: 1.5px; }
[data-chat-tiles-grid] [data-right-panel-divider][aria-orientation="horizontal"] [data-right-panel-divider-line] { height: 0; border-top-width: 1.5px; }
[data-chat-tiles-grid] [data-right-panel-divider]:hover [data-right-panel-divider-line] { border-color: var(--t3x-sk-link); }
[data-chat-tile] [data-slot="composer-context-strip"] { border-top: 1.5px dashed var(--t3x-sk-soft); padding-top: 0.25rem; }
/* The popover is wider than its viewport by the border beyond 1px, which clips the list on the right. */
[data-context-meter-details] { margin-right: 1px; }
[data-context-breakdown] { border-top: 1.5px dashed var(--t3x-sk-line); }
[data-context-breakdown-bar] { height: 0.75rem; border: 1.5px solid var(--t3x-sk-line); border-radius: var(--t3x-sk-wobble-sm); }
`;

export const SKETCHBOOK_SEED: ThemePresetSeed = {
  id: "studio-sketchbook",
  label: "Sketchbook",
  appearance: "light",
  palette: {
    canvas: "#fffdf6",
    accent: "#3b3f45",
    colors: {
      surface: "#fffdf6",
      surfaceRaised: "#faf5e8",
      surfaceOverlay: "#fffdf6",
      secondary: "#f1ead8",
      secondaryForeground: "#2b2b2b",
      muted: "#f1ead8",
      mutedForeground: "#5c5c5c",
      accentForeground: "#fffdf6",
      accentSurface: "#ece3cd",
      accentSurfaceForeground: "#2b2b2b",
      toolbarControl: "#faf5e8",
      toolbarControlHover: "#f1ead8",
      text: "#2b2b2b",
      textMuted: "#5c5c5c",
      secondaryLabel: "#5c5c5c",
      placeholder: "#6b665c",
      border: "#cfc6af",
      input: "#7d776b",
      focus: "#2f5d8a",
      messageSurface: "#f7efdc",
      messageForeground: "#2b2b2b",
      messageAction: "#3b3f45",
      messageActionForeground: "#fffdf6",
      messageActionHover: "#2b2b2b",
      warningForeground: "#7a4400",
      sidebar: "#f7f1e1",
      sidebarForeground: "#2b2b2b",
      sidebarMutedForeground: "#454545",
      sidebarRowHover: "#efe6d2",
      sidebarRowActive: "#e9dfc7",
      sidebarRowSelected: "#e9dfc7",
      sidebarBorder: "#cfc6af",
      codeBackground: "#f6f0e2",
      codeForeground: "#2b2b2b",
    },
  },
  variant: {
    canvas: "#26272b",
    accent: "#e8e4d8",
    colors: {
      surface: "#26272b",
      surfaceRaised: "#2e2f34",
      surfaceOverlay: "#303136",
      secondary: "#35363b",
      secondaryForeground: "#ebe7da",
      muted: "#303136",
      mutedForeground: "#b4b1a6",
      accentForeground: "#26272b",
      accentSurface: "#3a3b41",
      accentSurfaceForeground: "#ebe7da",
      toolbarControl: "#2e2f34",
      toolbarControlHover: "#3a3b41",
      text: "#ebe7da",
      textMuted: "#b4b1a6",
      secondaryLabel: "#b4b1a6",
      placeholder: "#a09d93",
      border: "#4a4b50",
      input: "#8d8e92",
      focus: "#8fb8e0",
      messageSurface: "#303136",
      messageForeground: "#ebe7da",
      messageAction: "#e8e4d8",
      messageActionForeground: "#26272b",
      messageActionHover: "#ffffff",
      sidebar: "#212226",
      sidebarForeground: "#ebe7da",
      sidebarMutedForeground: "#b4b1a6",
      sidebarRowHover: "#2e2f34",
      sidebarRowActive: "#3a3b41",
      sidebarRowSelected: "#3a3b41",
      sidebarBorder: "#4a4b50",
      codeBackground: "#202125",
      codeForeground: "#ebe7da",
    },
  },
  look: {
    fontUi: SANS,
    fontCode: MONO,
    radius: 8,
    shadow: 0,
    density: 100,
    chatWidth: "comfortable",
  },
  css: CSS,
};
