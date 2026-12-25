/** What the lines of quotations and orders have in common. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as BizError from "../../BizError.js";
import type * as Line from "../Line.js";

/** The line of a document with this id. */
export const lineOf = <L extends { readonly id: Line.LineId }>(
  { lines }: { readonly lines: ReadonlyArray<L> },
  id: Line.LineId,
): Effect.Effect<L, BizError.NotFound> =>
  Effect.fromOption(
    Array.findFirst(lines, (line) => line.id === id),
    () => new BizError.NotFound({ entity: "SalesLine", id }),
  );

/** Whether lines to add, or a change to one, set a price by hand. */
export const setsPrice = (inputs: ReadonlyArray<Line.LineInput>): boolean =>
  Array.some(
    inputs,
    ({ variantId, unitPrice }) => variantId !== undefined && unitPrice !== undefined,
  );
