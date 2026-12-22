import { create } from "zustand";

// fork: per-device preference for how subscription limits render (circular rings vs horizontal
// progress bars). Shared between the sidebar footer popover and Usage > Limits.
const STORAGE_KEY = "t3extend:usage-limits-style:v1";

export type UsageLimitsDisplayStyle = "ring" | "bar";

const DEFAULT_STYLE: UsageLimitsDisplayStyle = "ring";

function parseUsageLimitsDisplayStyle(raw: string | null): UsageLimitsDisplayStyle {
  if (raw === "bar" || raw === "ring") return raw;
  try {
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed === "bar" || parsed === "ring") return parsed;
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        ((parsed as Record<string, unknown>).style === "bar" ||
          (parsed as Record<string, unknown>).style === "ring")
      ) {
        return (parsed as { style: UsageLimitsDisplayStyle }).style;
      }
    }
  } catch {}
  return DEFAULT_STYLE;
}

function readPersisted(): UsageLimitsDisplayStyle {
  try {
    return parseUsageLimitsDisplayStyle(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_STYLE;
  }
}

const useUsageLimitsDisplayStore = create<{ readonly style: UsageLimitsDisplayStyle }>(() => ({
  style: typeof window === "undefined" ? DEFAULT_STYLE : readPersisted(),
}));

export function useUsageLimitsDisplayStyle(): UsageLimitsDisplayStyle {
  return useUsageLimitsDisplayStore((state) => state.style);
}

export function setUsageLimitsDisplayStyle(style: UsageLimitsDisplayStyle) {
  if (useUsageLimitsDisplayStore.getState().style === style) return;
  useUsageLimitsDisplayStore.setState({ style });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ style }));
  } catch {}
}
