/**
 * What a module contributes to a party's timeline: its orders, its
 * shipments, its tickets.
 *
 * A module exports a {@link TimelineSource} over its own store, and the host
 * hands every source to whatever shows the timeline (the CRM package's
 * `./Timeline`), so neither imports the other.
 *
 * See {@link fromEntries} for an example.
 *
 * @module
 */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import type * as Party from "./Party.js";

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** A record something is about, whichever module or outside system holds it. */
export const RecordRef = Schema.Struct({
  /** The kind of record: `"Order"`. */
  type: Text,
  /** Its id there. */
  id: Text,
  /** The outside system that holds it, when it is not the host's own: `"zendesk"`. */
  system: Schema.optionalKey(Text),
});

/** A record something is about. */
export type RecordRef = typeof RecordRef.Type;

/** What happened, with the prefix of its module: `"sales.order-confirmed"`. */
export const EntryType = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9]*(-[a-z0-9]+)*(\.[a-z][a-z0-9]*(-[a-z0-9]+)*)+$/),
);

/** What happened, with the prefix of its module. */
export type EntryType = typeof EntryType.Type;

/** One thing that happened with a party. */
export class TimelineEntry extends Schema.Class<TimelineEntry, { readonly brand: unique symbol }>(
  "@effect-biz-party/TimelineSource/TimelineEntry",
)({
  /** Its id, which no other entry of its source has. */
  id: Text,
  /** What happened. */
  type: EntryType,
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** A line to show: `"Order SO-1042 confirmed"`. */
  title: Text,
  /** What more there is to read. */
  detail: Schema.OptionFromNullOr(Text),
  /** The record to open. */
  record: Schema.OptionFromNullOr(RecordRef),
}) {}

/** Which entries a source is asked for. Every condition must hold. */
export interface Request {
  /** Entries of any of these parties: the one asked for, and those merged into it, whose ids older records keep. */
  readonly partyIds: Arr.NonEmptyReadonlyArray<Party.PartyId>;
  /** Only entries of these types; of every type when it is left out. */
  readonly types?: ReadonlyArray<string>;
  /** Only entries that happened within these bounds. */
  readonly at?: Query.Range<DateTime.Utc>;
  /** Only entries whose id sorts after this one. */
  readonly afterId?: string;
  /** The most entries to return. */
  readonly limit: number;
}

/** A module's part of a party's timeline. */
export interface TimelineSource {
  /** Its name, in kebab case, which no other source of the host has: `"sales"`. */
  readonly name: string;
  /**
   * The entries that match, for the current tenant: the latest first, and
   * those at the same time by ascending id. A source that returns them in
   * another order, or leaves one out below the limit, loses entries between
   * pages. It checks no policy: whatever shows the timeline has.
   */
  readonly read: (
    request: Request,
  ) => Effect.Effect<ReadonlyArray<TimelineEntry>, BizError.Unavailable, Tenancy.TenantContext>;
}

/** The order of a source's entries: the latest first, and those at the same time by id. */
export const Order: O.Order<TimelineEntry> = O.combine(
  O.mapInput(O.flip(DateTime.Order), ({ at }: TimelineEntry) => at),
  O.mapInput(O.String, ({ id }: TimelineEntry) => id),
);

const isWithin = (at: DateTime.Utc, { gt, gte, lt, lte }: Query.Range<DateTime.Utc>): boolean =>
  (gt === undefined || DateTime.isGreaterThan(at, gt)) &&
  (gte === undefined || DateTime.isGreaterThanOrEqualTo(at, gte)) &&
  (lt === undefined || DateTime.isLessThan(at, lt)) &&
  (lte === undefined || DateTime.isLessThanOrEqualTo(at, lte));

/**
 * A source over entries already in memory, each party's own: for a test, or
 * a module that holds few. It shows what every source must do.
 *
 * @example
 * ```ts
 * import { DateTime, Effect, Option } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 * import * as TimelineSource from "@thomasfosterau/effect-biz-party/TimelineSource";
 *
 * const acme = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const orders = TimelineSource.fromEntries("sales", (partyId) =>
 *   Effect.succeed(
 *     partyId === acme
 *       ? [
 *           new TimelineSource.TimelineEntry({
 *             id: "SO-1042",
 *             type: "sales.order-confirmed",
 *             at: DateTime.makeUnsafe("2026-03-02T01:00:00Z"),
 *             title: "Order SO-1042 confirmed",
 *             detail: Option.none(),
 *             record: Option.some({ type: "Order", id: "SO-1042" }),
 *           }),
 *         ]
 *       : [],
 *   ),
 * );
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ac");
 * const entries = Effect.runSync(
 *   orders.read({ partyIds: [acme], limit: 10 }).pipe(Tenancy.withTenant(tenant)),
 * );
 * console.log(entries.map(({ title }) => title)); // ["Order SO-1042 confirmed"]
 * ```
 */
export const fromEntries = (
  name: string,
  entriesOf: (
    partyId: Party.PartyId,
  ) => Effect.Effect<ReadonlyArray<TimelineEntry>, BizError.Unavailable, Tenancy.TenantContext>,
): TimelineSource => ({
  name,
  read: ({ partyIds, types, at = {}, afterId, limit }) =>
    Effect.map(Effect.forEach(partyIds, entriesOf, { concurrency: 1 }), (found) =>
      Arr.take(
        Arr.sort(
          Arr.filter(
            Arr.flatten(found),
            (entry) =>
              (types === undefined || types.includes(entry.type)) &&
              isWithin(entry.at, at) &&
              (afterId === undefined || entry.id > afterId),
          ),
          Order,
        ),
        limit,
      ),
    ),
});

/** Whether two references are to the same record. */
export const isSameRecord = (left: RecordRef, right: RecordRef): boolean =>
  left.type === right.type && left.id === right.id && left.system === right.system;
