/**
 * Which of the records on a ticket its customer sees: the order, the return
 * or the serial number that it is about.
 *
 * This module knows nothing of those records, so it shows a customer none of
 * them until the host says which are theirs, with a {@link Check} of each
 * module that holds some.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import type * as BizError from "../BizError.js";
import type { CallContext } from "../internal/crud.js";
import type * as TimelineSource from "../party/TimelineSource.js";

/**
 * Says which of some records the current customer may see, and nothing of the
 * others: one it does not know is not theirs, and nor is one that is gone.
 */
export type Check = (
  records: Array.NonEmptyReadonlyArray<TimelineSource.RecordRef>,
) => Effect.Effect<ReadonlyArray<TimelineSource.RecordRef>, BizError.Unavailable, CallContext>;

/** What the host says of the records on tickets: that a customer sees none, unless {@link layer} is given. */
export const Visible: Context.Reference<Check> = Context.Reference<Check>(
  "@effect-biz/service/TicketRecords/Visible",
  { defaultValue: () => () => Effect.succeed([]) },
);

/**
 * Shows a customer each record that one of these checks says they may see.
 * Give it to the layer of whoever provides the tickets.
 *
 * @example
 * ```ts
 * import { Array, Effect } from "effect";
 * import * as TicketRecords from "@thomasfosterau/effect-biz/service/TicketRecords";
 *
 * // Anybody may see a product; the other modules' checks go beside this one.
 * const products: TicketRecords.Check = (records) =>
 *   Effect.succeed(Array.filter(records, ({ type }) => type === "ProductVariant"));
 * const records = TicketRecords.layer(Effect.succeed([products]));
 *
 * const shown = Effect.flatMap(TicketRecords.Visible, (visible) =>
 *   visible([
 *     { type: "ProductVariant", id: "blue-kettle" },
 *     { type: "SalesOrder", id: "so-1042" },
 *   ]),
 * ).pipe(Effect.provide(records));
 * console.log(Effect.isEffect(shown)); // true
 * ```
 */
export const layer = <E, R>(
  checks: Effect.Effect<ReadonlyArray<Check>, E, R>,
): Layer.Layer<never, E, R> =>
  Layer.effect(
    Visible,
    Effect.map(
      checks,
      (each): Check =>
        (records) =>
          Effect.map(
            Effect.forEach(each, (check) => check(records), { concurrency: 1 }),
            (shown) =>
              Array.filter(records, (record) =>
                Array.some(Array.flatten(shown), Equal.equals(record)),
              ),
          ),
    ),
  );
