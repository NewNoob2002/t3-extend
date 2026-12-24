import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from "lucide-react";
// fork: thread search scope
import type { ThreadFindState } from "./threadFindStore";
import { useT } from "~/hooks/useT";
import { Menu, MenuTrigger, MenuPopup, MenuRadioGroup, MenuRadioItem } from "../ui/menu";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { cn } from "~/lib/utils";
import {
  formatThreadFindCount,
  nextThreadFindAnnouncement,
  type ThreadFindAnnouncement,
} from "./threadFind";
import { THREAD_DETAILS_CARD_GAP } from "./threadDetailsCardLayout";

interface ThreadFindBarProps {
  // fork: thread search scope
  readonly tools?: boolean;
  readonly toolSource?: ThreadFindState["toolSource"];
  readonly submitted?: boolean;
  readonly onSourceChange?: (source: ThreadFindState["toolSource"]) => void;
  readonly onSubmit?: () => void;
  readonly open: boolean;
  readonly query: string;
  readonly matchCount: number;
  readonly counting?: boolean;
  readonly status: "loading" | "error" | null;
  readonly onRetry: () => void;
  readonly activeIndex: number;
  /** Bumped by each user search or step; background refreshes keep it. */
  readonly navigationId: number;
  /** Whether the label shows the outcome of `navigationId`: a count or a failure. */
  readonly settled: boolean;
  readonly focusRequestId: number;
  readonly onQueryChange: (query: string) => void;
  readonly stepRef: Ref<(delta: 1 | -1) => void>;
  readonly onStep: (delta: 1 | -1) => void;
  readonly onClose: () => void;
}

export const THREAD_FIND_BAR_RESERVED_HEIGHT = 36 + THREAD_DETAILS_CARD_GAP;

export function ThreadFindBar(props: ThreadFindBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const gt = useGT();
  const t = useT();
  // fork: compact 2-char Chinese labels in the scope trigger keep room for the search input.
  const scopeTriggerLabel =
    props.toolSource === "command"
      ? t("Commands", undefined, "find scope")
      : props.toolSource === "result"
        ? t("Tool results", undefined, "find scope")
        : t("Messages", undefined, "find scope");
  const scopeLabel =
    props.toolSource === "command"
      ? t("Commands")
      : props.toolSource === "result"
        ? t("Tool results")
        : t("Messages", undefined, "find scope");
  const needsSubmit = !!props.toolSource && !props.submitted;
  useImperativeHandle(props.open ? props.stepRef : null, () => props.onStep, [props.onStep]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses and selects the input DOM node when the bar opens or a find shortcut fires
  useEffect(() => {
    if (!props.open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each find shortcut bumps the request id, so an already-open bar refocuses and reselects its query.
    props.focusRequestId,
    props.open,
  ]);

  const hasQuery = !needsSubmit && props.query.trim().length > 0;
  const noResults = hasQuery && !props.status && props.matchCount === 0;
  let label = "";
  if (hasQuery) {
    label = props.counting ? "1/…" : formatThreadFindCount(props.activeIndex, props.matchCount);
  }
  if (props.status === "loading") label = gt`Searching…`;
  if (props.status === "error") label = gt`Search failed`;
  const [storedAnnouncement, setAnnouncement] = useState<ThreadFindAnnouncement | null>(null);
  const announcement = nextThreadFindAnnouncement(storedAnnouncement, {
    navigationId: props.navigationId,
    text: label,
    settled: props.settled || props.status === "loading",
    provisional: props.status !== null,
  });
  if (announcement !== storedAnnouncement) setAnnouncement(announcement);

  if (!props.open) return null;

  const navigationDisabled =
    props.matchCount === 0 || props.status === "loading" || props.counting === true;
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    if (needsSubmit && props.query.trim()) props.onSubmit?.();
    else props.onStep(event.shiftKey ? -1 : 1);
  };

  return (
    <div
      data-thread-find-bar
      className="absolute top-3 right-3 z-40 w-[min(var(--thread-details-panel-width),calc(100%-1.5rem))] transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none"
    >
      <InputGroup
        variant="popover"
        size="lg"
        onContextMenu={(event) => event.stopPropagation()}
        role="search"
        aria-label={gt`Find in thread`}
        aria-busy={props.status === "loading" || props.counting === true}
        className="w-full"
      >
        {/* fork: keep the selected scope visible, including when the query is populated. */}
        {props.tools ? (
          <InputGroupAddon align="inline-start" inset="pill">
            <Menu>
              <MenuTrigger
                render={<Button variant="ghost" size="xs" />}
                aria-label={t("Search in {source}", { source: scopeLabel })}
              >
                <span className="max-w-20 truncate">{scopeTriggerLabel}</span>
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="start" finalFocus={inputRef}>
                <MenuRadioGroup
                  value={props.toolSource ?? "message"}
                  onValueChange={(source) =>
                    props.onSourceChange?.(
                      source === "command" || source === "result" ? source : undefined,
                    )
                  }
                >
                  <MenuRadioItem value="message" closeOnClick>
                    {t("Messages", undefined, "find scope")}
                  </MenuRadioItem>
                  <MenuRadioItem value="command" closeOnClick>
                    {t("Commands")}
                  </MenuRadioItem>
                  <MenuRadioItem value="result" closeOnClick>
                    {t("Tool results")}
                  </MenuRadioItem>
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
          </InputGroupAddon>
        ) : null}
        <InputGroupInput
          ref={inputRef}
          type="search"
          size="sm"
          value={props.query}
          aria-label={gt`Find in thread`}
          placeholder={gt`Find in thread`}
          maxLength={200}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => props.onQueryChange(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        <InputGroupAddon align="inline-end" inset="pill">
          <span aria-live="polite" className="sr-only">
            {announcement.text}
          </span>
          {props.toolSource && !props.status ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={t("Search")}
              disabled={!props.query.trim()}
              onClick={props.onSubmit}
            >
              <SearchIcon />
            </Button>
          ) : null}
          {!needsSubmit ? (
            <span
              aria-hidden
              className={cn(
                "min-w-10 text-center text-xs tabular-nums",
                noResults ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {label}
            </span>
          ) : null}
          {props.status === "error" ? (
            <Button size="xs" variant="ghost" onClick={props.onRetry}>
              <T>Retry</T>
            </Button>
          ) : null}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Previous match`}
            disabled={navigationDisabled}
            onClick={() => props.onStep(-1)}
          >
            <ChevronUpIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Next match`}
            disabled={navigationDisabled}
            onClick={() => props.onStep(1)}
          >
            <ChevronDownIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Close find`}
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
