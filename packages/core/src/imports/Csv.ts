/**
 * Reads CSV as RFC 4180 writes it, and as spreadsheets do: with a byte order
 * mark, line breaks of any kind, and blank lines.
 *
 * See {@link parse} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as BizError from "../BizError.js";

/** What is between two cells. */
export const Delimiter = Schema.Literals([",", ";", "\t"]);

/** What is between two cells. */
export type Delimiter = typeof Delimiter.Type;

/** One record of a file. */
export interface Line {
  /** The line of the file it starts on, counted from 1: a quoted cell may run over several. */
  readonly number: number;
  /** Its cells, without the white space around each. */
  readonly cells: ReadonlyArray<string>;
}

/**
 * One cell and what ends it. A quote inside a cell that does not start with
 * one is a character like any other.
 */
const cellOf = (delimiter: Delimiter) => {
  const between = delimiter === "\t" ? "\\t" : delimiter;
  return new RegExp(
    `(?:"([^"]*(?:""[^"]*)*)"|((?!")[^${between}\\r\\n]*))(${between}|\\r\\n|\\n|\\r)`,
    "gy",
  );
};

const breaks = /\r\n|\n|\r/g;

const breaksIn = (text: string): number => Array.fromIterable(text.matchAll(breaks)).length;

const closed = /"[^"]*(?:""[^"]*)*"/y;

/** What is wrong where reading stopped, which is always at a quote. */
const malformed = (text: string, index: number): BizError.ValidationError => {
  const line = 1 + breaksIn(text.slice(0, index));
  closed.lastIndex = index;
  return BizError.invalid(
    ["content"],
    closed.test(text)
      ? `Line ${line} has text after a closing quote`
      : `The quote that opens on line ${line} is never closed`,
  );
};

/**
 * The records of a file, without those whose every cell is empty. What was
 * read is never in the error.
 *
 * @example
 * ```ts
 * import { Result } from "effect";
 * import * as Csv from "@thomasfosterau/effect-biz/imports/Csv";
 *
 * const file = '\uFEFFcode,name\r\nsales,"Sales, ""outside"""\r\n\r\n';
 *
 * console.log(Result.getOrThrow(Csv.parse(file)));
 * // [{ number: 1, cells: ["code", "name"] }, { number: 2, cells: ["sales", 'Sales, "outside"'] }]
 * ```
 */
export const parse = (
  content: string,
  delimiter: Delimiter = ",",
): Result.Result<ReadonlyArray<Line>, BizError.ValidationError> => {
  // What a file in another encoding, such as UTF-16, reads as.
  if (content.includes("\u0000")) {
    return Result.fail(BizError.invalid(["content"], "The file is not text in UTF-8"));
  }
  // `trimStart` would take out blank lines, which count, as well as the mark.
  const marked = content.startsWith("\uFEFF") ? content.slice(1) : content;
  const text = /[\r\n]$/.test(marked) || marked === "" ? marked : `${marked}\n`;
  const cells = Array.fromIterable(text.matchAll(cellOf(delimiter)));
  const end = Option.match(Array.last(cells), {
    onNone: () => 0,
    onSome: (match) => match.index + match[0].length,
  });
  if (end < text.length) return Result.fail(malformed(text, end));

  const [, placed] = Array.mapAccum(
    cells,
    { line: 1, start: 1 },
    ({ line, start }, [whole, quoted, plain = "", ending]) => {
      const next = line + breaksIn(whole);
      const cell = String.trim(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
      return [
        { line: next, start: ending === delimiter ? start : next },
        { start, cell },
      ];
    },
  );
  const lines = Array.isReadonlyArrayNonEmpty(placed)
    ? Array.map(
        Array.groupWith(placed, (one, other) => one.start === other.start),
        (group): Line => ({ number: group[0].start, cells: Array.map(group, ({ cell }) => cell) }),
      )
    : [];
  return Result.succeed(
    Array.filter(lines, ({ cells: each }) => Array.some(each, String.isNonEmpty)),
  );
};
