/**
 * Where a cell is in a record that takes several rows: a field of its second
 * line is `"1.quantity"`, and a field of the record itself goes by its name.
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";

/** A field of one line of a record. */
export const slotOf = (index: number, field: string): string => `${index}.${field}`;

/** The line and the field that a slot is of; no line where it is a field of the record. */
export const placeOf = (
  slot: string,
): { readonly index: Option.Option<number>; readonly field: string } => {
  const [, index, field] = /^(\d+)\.(.*)$/.exec(slot) ?? [];
  return index === undefined || field === undefined
    ? { index: Option.none(), field: slot }
    : { index: Option.some(Number(index)), field };
};

/** The fields of one line, by their own names, out of all that is known by slot. */
export const atLine = <A>(
  all: Readonly<Record<string, A>>,
  index: number,
): Readonly<Record<string, A>> =>
  Record.fromEntries(
    Array.flatMap(Record.toEntries(all), ([slot, value]) => {
      const place = placeOf(slot);
      return Option.contains(place.index, index) ? [[place.field, value] as const] : [];
    }),
  );

/** How many lines there are. */
export const countLines = (all: Readonly<Record<string, unknown>>): number =>
  Array.reduce(Record.keys(all), 0, (most, slot) =>
    Option.match(placeOf(slot).index, {
      onNone: () => most,
      onSome: (index) => Math.max(most, index + 1),
    }),
  );
