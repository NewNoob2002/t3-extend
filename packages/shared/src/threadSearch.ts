// A typed straight apostrophe or double quote finds a curly one: iOS keyboards type "’" and "“”".
const foldCharacters = (text: string) =>
  text.replace(/ς/g, "σ").replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

function foldThreadSearchCase(text: string): string {
  const lowered = foldCharacters(text.toLowerCase());
  if (lowered.length === text.length) return lowered;

  let folded = "";
  for (const character of text) {
    // Lowercasing İ adds a combining dot. Drop that expansion to preserve source offsets.
    const loweredCharacter = foldCharacters(character.toLowerCase()).replace("i\u0307", "i");
    folded += loweredCharacter.length === character.length ? loweredCharacter : character;
  }
  return folded;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Whitespace in the query matches any run of whitespace, as search snippets collapse it.
function scanThreadSearchOccurrences(
  text: string,
  query: string,
  offsets?: number[],
  lengths?: number[],
  // fork: locate a selected occurrence without allocating arrays for every hit.
  selected?: { occurrence: number; offset: number },
): number {
  if (text.length === 0 || query.length === 0) return 0;

  const foldedText = foldThreadSearchCase(text);
  const foldedQuery = foldThreadSearchCase(query);
  const words = foldedQuery.split(/\s+/);
  if (words.length > 1) {
    let count = 0;
    // A leading run starts only where whitespace starts, so a miss scans each run once, not from every offset in it.
    const anchor = words[0] === "" ? "(?<!\\s)" : "";
    const pattern = new RegExp(anchor + words.map(escapeRegExp).join("\\s+"), "g");
    for (const match of foldedText.matchAll(pattern)) {
      if (match[0].length === 0) continue;
      if (selected && count === selected.occurrence) {
        selected.offset = match.index;
        return count + 1;
      }
      offsets?.push(match.index);
      lengths?.push(match[0].length);
      count += 1;
    }
    return count;
  }

  let count = 0;
  let cursor = 0;
  while (cursor <= foldedText.length - foldedQuery.length) {
    const offset = foldedText.indexOf(foldedQuery, cursor);
    if (offset === -1) break;
    if (selected && count === selected.occurrence) {
      selected.offset = offset;
      return count + 1;
    }
    offsets?.push(offset);
    lengths?.push(foldedQuery.length);
    count += 1;
    cursor = offset + foldedQuery.length;
  }
  return count;
}

export function countThreadSearchOccurrences(text: string, query: string): number {
  return scanThreadSearchOccurrences(text, query);
}

/** Each match's offset in `text`; `lengths` receives each match's length alongside. */
export function findThreadSearchOccurrences(
  text: string,
  query: string,
  lengths?: number[],
): number[] {
  const offsets: number[] = [];
  scanThreadSearchOccurrences(text, query, offsets, lengths);
  return offsets;
}

// fork: return a bounded excerpt even if a match spans a very long whitespace run.
export function threadFindSnippet(segments: Iterable<string>, query: string, occurrence: number) {
  const selected = { occurrence, offset: -1 };
  for (const text of segments) {
    const count = scanThreadSearchOccurrences(text, query, undefined, undefined, selected);
    if (selected.offset === -1) {
      selected.occurrence -= count;
      continue;
    }
    const start = Math.max(0, selected.offset - 70);
    const end = selected.offset + 286;
    const body = text.slice(start, end).replace(/\s+/g, " ").trim();
    return (start > 0 ? "…" : "") + body + (end < text.length ? "…" : "");
  }
  return undefined;
}
