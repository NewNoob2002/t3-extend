// fork: shared environment switcher header control for sidebar footer popovers (limits & resources).
import type { EnvironmentId } from "@t3tools/contracts";
import { CheckIcon, ChevronDownIcon, ServerIcon } from "lucide-react";
import { useState } from "react";

import { useT } from "../hooks/useT";
import { cn } from "../lib/utils";
import type { FooterLimitEnvironment } from "./footerLimits.logic";

export function FooterEnvironmentSwitcher({
  environments,
  activeEnvironmentId,
  scopeEnvironmentId = null,
  fallbackLabel,
  onSelectEnvironment,
}: {
  readonly environments: readonly FooterLimitEnvironment[];
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly scopeEnvironmentId?: EnvironmentId | null;
  readonly fallbackLabel: string | null;
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
}) {
  const t = useT();
  const [menuOpen, setMenuOpen] = useState(false);

  if (environments.length <= 1) {
    const label = environments[0]?.label ?? fallbackLabel;
    return label ? (
      <span className="min-w-0 truncate text-2xs text-muted-foreground">{label}</span>
    ) : null;
  }

  const current =
    environments.find((env) => env.environmentId === activeEnvironmentId) ?? environments[0]!;

  return (
    <div className="relative min-w-0 max-w-full">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={t("Switch environment")}
        onClick={() => setMenuOpen((open) => !open)}
        className="flex max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs font-medium text-muted-foreground transition-colors outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ServerIcon className="size-3 shrink-0" aria-hidden />
        <span className="truncate">{current.label}</span>
        <ChevronDownIcon
          className={cn("size-3 shrink-0 transition-transform", menuOpen && "rotate-180")}
          aria-hidden
        />
      </button>
      {menuOpen ? (
        <div
          role="menu"
          aria-label={t("Environments")}
          className="absolute top-full left-0 z-30 mt-1 flex max-h-48 min-w-40 max-w-56 flex-col gap-0.5 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
        >
          {environments.map((env) => {
            const selected = env.environmentId === current.environmentId;
            const isCurrentScope =
              scopeEnvironmentId !== null && env.environmentId === scopeEnvironmentId;
            return (
              <button
                key={env.environmentId}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  onSelectEnvironment(env.environmentId);
                  setMenuOpen(false);
                }}
                className={cn(
                  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-start text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  selected
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <ServerIcon className="size-3 shrink-0 opacity-75" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{env.label}</span>
                {isCurrentScope && !selected ? (
                  <span className="shrink-0 text-3xs text-muted-foreground/75">{t("Current")}</span>
                ) : null}
                {selected ? (
                  <CheckIcon className="size-3 shrink-0 text-foreground" aria-hidden />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
