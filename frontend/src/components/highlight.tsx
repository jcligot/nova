import { Fragment } from 'react';
import type { RangeTuple } from 'fuse.js';
import type { FuzzyRanges } from '@/lib/fuzzy';

interface HighlightProps {
  text: string;
  /** Fuse match ranges for the whole entry, keyed by matched text. */
  ranges?: FuzzyRanges;
  className?: string;
}

interface Segment {
  text: string;
  matched: boolean;
}

/**
 * Splits `text` on the match ranges Fuse reported for it.
 *
 * Fuse indices are INCLUSIVE on both ends (`[0, 3]` covers four characters),
 * and a token search reports one range per query word, in no particular order
 * and possibly overlapping. Sorting and merging first is what keeps the output
 * from producing nested or out-of-order `<mark>` elements.
 */
function toSegments(text: string, ranges: readonly RangeTuple[]): Segment[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const segments: Segment[] = [];
  let cursor = 0;

  for (const [start, end] of sorted) {
    if (end < cursor) continue; // fully covered by a previous range
    const from = Math.max(start, cursor);
    if (from > cursor) segments.push({ text: text.slice(cursor, from), matched: false });
    segments.push({ text: text.slice(from, end + 1), matched: true });
    cursor = end + 1;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), matched: false });
  return segments;
}

/**
 * Renders `text`, underlining the characters that matched the search.
 *
 * Falls back to plain text whenever there is nothing to highlight, so callers
 * can use it unconditionally instead of branching on the presence of a query.
 */
export function Highlight({ text, ranges, className }: HighlightProps) {
  const matches = ranges?.get(text);
  if (!matches || matches.length === 0) return <span className={className}>{text}</span>;

  return (
    <span className={className}>
      {toSegments(text, matches).map((segment, index) => (
        <Fragment key={index}>
          {segment.matched ? (
            <mark className="rounded-[2px] bg-primary/20 font-medium text-inherit">
              {segment.text}
            </mark>
          ) : (
            segment.text
          )}
        </Fragment>
      ))}
    </span>
  );
}
