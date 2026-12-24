import { T, useGT, useMessages } from "gt-react";
import { searchMatchHintLabel } from "@t3tools/shared/paletteSearchCopy";
import {
  findSearchTokenRanges,
  splitSearchText,
  type SearchMatchHint,
  type SearchRange,
} from "@t3tools/shared/paletteSearch";
import { cn } from "~/lib/utils"; // fork:
import { textDirection } from "~/textDirection";

/** `text` with each range in semibold foreground. */
function HighlightedSearchText(props: {
  text: string;
  ranges: ReadonlyArray<SearchRange>;
  emphasize?: boolean; // fork: tinted match highlight for narrow Bot topic search
}) {
  return (
    <bdi dir={textDirection(props.text)}>
      {splitSearchText(props.text, props.ranges).map((part) =>
        part.highlighted ? (
          <mark
            className={
              props.emphasize
                ? "rounded-xs bg-warning/20 px-0.5 font-medium text-foreground" // fork:
                : "bg-transparent font-semibold text-foreground"
            }
            key={part.start}
          >
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </bdi>
  );
}

/** Why a row matched when its title does not show it: the field and its match. */
export function SearchMatchHintLine(props: { hint: SearchMatchHint }) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <span className="truncate text-xs text-muted-foreground/85">
      <span className="text-muted-foreground/70">
        {gt`${{ label: searchMatchHintLabel(props.hint.field, messages) }}:`}
      </span>{" "}
      <HighlightedSearchText text={props.hint.text} ranges={props.hint.ranges} />
    </span>
  );
}

export function ThreadSearchMatchExcerpt(props: {
  match: {
    readonly source: "user" | "assistant";
    readonly snippet: string;
    readonly query: string;
  };
  readonly multiline?: boolean; // fork: allow multi-line wrap in narrow Bot topic lists
  readonly emphasizeMatch?: boolean; // fork: tinted match highlight for Bot topic search
}) {
  const isUser = props.match.source === "user";
  return (
    <span
      className={cn(
        props.multiline ? "line-clamp-2 break-words" : "truncate", // fork:
        "text-xs text-muted-foreground/85",
      )}
    >
      <span className={isUser ? "text-info-foreground" : "text-success-foreground"}>
        {isUser ? <T>You:</T> : <T>Agent:</T>}
      </span>{" "}
      <HighlightedSearchText
        text={props.match.snippet}
        ranges={findSearchTokenRanges(props.match.snippet, props.match.query)}
        {...(props.emphasizeMatch ? { emphasize: true } : {})} // fork:
      />
    </span>
  );
}
