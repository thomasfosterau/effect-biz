/**
 * The event recorded of rate entries, at version 1. Its payload carries ids,
 * the currencies and the day.
 *
 * See {@link Entered} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as RateEntry from "./RateEntry.js";

const { from, to, on, source } = RateEntry.RateEntry.fields;

const Payload = Schema.Struct({ rateEntryId: RateEntry.RateEntryId, from, to, on, source });

/** What the event says of an entry. */
export const payloadOf = (entry: RateEntry.RateEntry): typeof Payload.Type => ({
  rateEntryId: entry.id,
  from: entry.from,
  to: entry.to,
  on: entry.on,
  source: entry.source,
});

/**
 * A rate was entered, by hand or from a published source.
 *
 * @example
 * ```ts
 * import * as RateEntryEvent from "@thomasfosterau/effect-biz/exchange-rates/RateEntryEvent";
 *
 * console.log(RateEntryEvent.Entered.type); // "exchange-rates.rate-entry.entered"
 * ```
 */
export const Entered = DomainEvent.make("exchange-rates.rate-entry.entered", Payload);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Entered]);
