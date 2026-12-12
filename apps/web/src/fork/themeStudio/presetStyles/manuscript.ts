import type { ThemePresetSeed } from "../presets";
import { fill } from "./fill";

// fork: Manuscript. Lined paper with a red margin; replies in a typewriter face, the user's
// own messages in red pen. The tilt is small and only on the user's bubble.
const TYPEWRITER =
  '"American Typewriter", "Courier New", Courier, "Songti SC", "SimSun", monospace';
const HAND =
  '"Bradley Hand", "Segoe Print", "Kaiti SC", "STKaiti", "KaiTi", "Comic Sans MS", cursive';

const CSS = `:root { --t3x-pen: #b0281e; --t3x-paper-line: #b9d0e6; --t3x-margin-line: #d9605a; }

[data-workspace-area="conversation"] {
  background-image:
    linear-gradient(90deg, transparent 26px, var(--t3x-margin-line) 26px, var(--t3x-margin-line) 28px, transparent 28px),
    repeating-linear-gradient(transparent 0 27px, var(--t3x-paper-line) 27px 28px);
}
[data-slot="sidebar-inner"] { border-right: 1px solid #e3dccb; }
[data-thread-item] [data-sidebar-row] { border-radius: 2px !important; }
[data-thread-item] [data-sidebar-row][aria-current="page"] {
  background: #fff3a8 !important;
  transform: rotate(-0.6deg);
}

[data-chat-header] { border-bottom: 1px solid #d8cfba !important; }

[data-message-role="user"] [data-user-message-bubble] {
  background: transparent !important;
  color: var(--t3x-pen) !important;
  border: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  font-family: ${HAND};
  font-size: 1.18em;
  transform: rotate(-0.6deg);
  transform-origin: right center;
}
[data-message-role="user"] [data-user-message-bubble] * { color: inherit; }

.chat-markdown h1, .chat-markdown h2, .chat-markdown h3 {
  font-weight: 400;
  text-decoration: underline wavy var(--t3x-pen);
  text-underline-offset: 5px;
  text-decoration-thickness: 1px;
}
.chat-markdown a { color: var(--t3x-pen) !important; text-decoration: underline; }
.chat-markdown code { background: rgba(255, 243, 168, 0.6) !important; }
.chat-markdown .chat-markdown-codeblock code { background: transparent !important; }
.chat-markdown-codeblock {
  background: ${fill("rgba(255, 255, 255, 0.75)")} !important;
  border: 1px solid #d8cfba !important;
  border-radius: 2px !important;
}
.chat-markdown table { background: ${fill("rgba(251, 247, 236, 0.92)")}; }

[data-slot="composer-host"] {
  background: ${fill("rgba(251, 247, 236, 0.96)")} !important;
  border: 0 !important;
  border-bottom: 1px solid #2a2a2a !important;
  border-radius: 0 !important;
  box-shadow: none !important;
}
[data-slot="dialog-popup"], [data-slot="command-dialog-popup"], [data-slot="popover-popup"], [data-slot="menu-popup"],
[data-slot="select-popup"], [data-slot="combobox-surface"], [data-slot="alert-dialog-popup"] {
  border: 1px solid #d8cfba !important;
  box-shadow: 2px 3px 0 rgba(42, 42, 42, 0.18) !important;
}
svg.lucide { stroke-width: 1.5; stroke-linecap: round; }

/* Chat tabs and tiled panes: index tabs, the open one highlighted yellow like the open sidebar row, a red pen frame on the current pane. */
[data-chat-tab-strip] { border-bottom: 1px solid #d8cfba; }
[data-chat-tab] { border: 1px solid #d8cfba; border-radius: 2px; background: ${fill("rgba(251, 247, 236, 0.9)")}; }
[data-chat-tab]:hover { background: ${fill("rgba(255, 243, 168, 0.5)")}; }
[data-chat-tab][aria-selected="true"] { background: #fff3a8; border-color: #b9a98a; }
[data-chat-tile][data-chat-tile-active="true"] [data-chat-header] { background-color: rgba(255, 243, 168, 0.6); }
[data-chat-tile][data-chat-tile-active="false"] [data-chat-header] { background-color: transparent; }
[data-chat-tile-ring] { inset: 1px; z-index: 30; box-shadow: inset 0 0 0 2px var(--t3x-pen); }
[data-chat-tiles-grid] [data-right-panel-divider][aria-orientation="vertical"] [data-right-panel-divider-line] { width: 2px; background: var(--t3x-margin-line); }
[data-chat-tiles-grid] [data-right-panel-divider][aria-orientation="horizontal"] [data-right-panel-divider-line] { height: 2px; background: #b9a98a; }
[data-chat-tiles-grid] [data-right-panel-divider]:hover [data-right-panel-divider-line] { background: var(--t3x-pen); }
[data-chat-tile] [data-slot="composer-context-strip"] { border-top: 1px dashed #b9a98a; padding-top: 0.25rem; }
[data-context-breakdown] { border-top: 1px dashed #b9a98a; }
[data-context-breakdown-bar] { border: 1px solid #b9a98a; border-radius: 2px; }
`;

export const MANUSCRIPT_SEED: ThemePresetSeed = {
  id: "studio-manuscript",
  label: "Manuscript",
  appearance: "light",
  palette: {
    canvas: "#fbf7ec",
    accent: "#b0281e",
    colors: {
      surface: "#fbf7ec",
      surfaceRaised: "#f6f0df",
      surfaceOverlay: "#fbf7ec",
      secondary: "#f2ebd9",
      secondaryForeground: "#2a2a2a",
      muted: "#f2ebd9",
      accentSurface: "#f5e6c4",
      accentSurfaceForeground: "#2a2a2a",
      toolbarControl: "#f2ebd9",
      toolbarControlHover: "#e9e0c8",
      text: "#2a2a2a",
      textMuted: "#6a6252",
      secondaryLabel: "#6a6252",
      mutedForeground: "#6a6252",
      border: "#ddd4bf",
      input: "#cdc2a8",
      focus: "#b0281e",
      accentForeground: "#ffffff",
      warningForeground: "#8a3a00",
      sidebar: "#f2ebd9",
      sidebarForeground: "#2a2a2a",
      sidebarMutedForeground: "#6a6252",
      sidebarRowActive: "#fff3a8",
      sidebarRowSelected: "#fff3a8",
      sidebarBorder: "#e3dccb",
      codeBackground: "#f4eedd",
      codeForeground: "#2a2a2a",
    },
  },
  look: { fontUi: TYPEWRITER, fontCode: TYPEWRITER, radius: 2, shadow: 20, density: 100 },
  css: CSS,
};
