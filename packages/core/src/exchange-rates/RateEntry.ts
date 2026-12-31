/**
 * A rate entry: an exchange rate that a tenant uses, as it was entered.
 *
 * An entry never changes. A rate that was wrong is corrected by entering it
 * again: of the entries for a pair of currencies and a day, the last counts,
 * and a document that converted at an earlier one still finds it here.
 *
 * See {@link unsaid} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as Id from "../Id.js";

/** The kind of entity a rate entry is: what errors, events and policies name. */
export const ENTITY = "RateEntry";

/** The id of a rate entry. */
export const RateEntryId = Id.make("RateEntryId");

/** The id of a rate entry. */
export type RateEntryId = typeof RateEntryId.Type;

/** The source of a rate that somebody entered, unless they name another. */
export const byHand = "manual";

const Source = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(100));

const { from, to, rate, on } = ExchangeRate.ExchangeRate.fields;

/** An exchange rate, as it was entered. */
export class RateEntry extends Schema.Class<RateEntry, { readonly brand: unique symbol }>(
  "@effect-biz/exchange-rates/RateEntry/RateEntry",
)({
  /** Its id. */
  id: RateEntryId,
  /** The currency converted from. */
  from,
  /** The currency converted to. */
  to,
  /** How many of `to` one of `from` is worth. */
  rate,
  /** The day it is of. */
  on,
  /** Who says so: `"RBA"`, `"manual"`. */
  source: Source,
  /** Which entry it is for its currencies and its day, from 1: the last one counts. */
  sequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  /** Who entered it and when. */
  audit: Audit.AuditFields,
}) {}

/** The exchange rate that an entry is of. */
export const rateOf = (entry: RateEntry): ExchangeRate.ExchangeRate =>
  new ExchangeRate.ExchangeRate({
    from: entry.from,
    to: entry.to,
    rate: entry.rate,
    on: entry.on,
    source: entry.source,
  });

const differs = Schema.makeFilter(
  (pair: { readonly from: Currency.CurrencyCode; readonly to: Currency.CurrencyCode }) =>
    pair.from !== pair.to || "A currency has no rate to itself",
  {
    identifier: "TwoCurrencies",
    title: "Two currencies",
    description: "Two currencies that are not the same",
    expected: "two different currencies",
  },
);

/** A rate to enter by hand. */
export const EnterInput = Schema.Struct({
  /** The currency converted from. */
  from,
  /** The currency converted to. */
  to,
  /** How many of `to` one of `from` is worth. */
  rate,
  /** The day it is of. */
  on,
  /** Who says so: `"manual"` unless given. */
  source: Schema.optionalKey(Source),
}).check(differs);

/** A rate to enter by hand. */
export type EnterInput = typeof EnterInput.Type;

/** Which rate is wanted. */
export const RateInput = Schema.Struct({ from, to, on });

/** Which rate is wanted. */
export type RateInput = typeof RateInput.Type;

/** Which day's published rates to import. */
export const ImportInput = Schema.Struct({
  /** The day. */
  on: CalendarDate.CalendarDate,
});

/** Which day's published rates to import. */
export type ImportInput = typeof ImportInput.Type;

/** What an import came to. */
export const Imported = Schema.Struct({
  /** The rates that are new, or not what their source said before. */
  entered: Schema.Array(RateEntry),
  /** How many the source had said already. */
  unchanged: Schema.Int,
});

/** What an import came to. */
export type Imported = typeof Imported.Type;

const bySequence = O.mapInput(O.Number, ({ sequence }: RateEntry) => sequence);

/** Whether an entry is for some currencies and a day. */
const isFor =
  (wanted: ExchangeRate.Request) =>
  (entry: RateEntry): boolean =>
    entry.from === wanted.from && entry.to === wanted.to && entry.on === wanted.on;

/** The sequence of the next entry for some currencies and a day. */
export const nextSequence = (
  entries: ReadonlyArray<RateEntry>,
  wanted: ExchangeRate.Request,
): number =>
  Array.reduce(Array.filter(entries, isFor(wanted)), 0, (last, { sequence }) =>
    Math.max(last, sequence),
  ) + 1;

/**
 * The published rates that are news, given the entries there are: those that
 * their source has not said, or said otherwise. What somebody entered in the
 * meantime does not make an old rate news, so importing a day again leaves a
 * correction in place.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
 * import * as RateEntry from "@thomasfosterau/effect-biz/exchange-rates/RateEntry";
 * import * as Rate from "@thomasfosterau/effect-biz/Rate";
 *
 * const published = new ExchangeRate.ExchangeRate({
 *   from: Currency.make("AUD"),
 *   to: Currency.make("USD"),
 *   rate: new Rate.Rate({ value: Decimal.make("0.6512") }),
 *   on: CalendarDate.CalendarDate.make("2026-06-30"),
 *   source: "RBA",
 * });
 *
 * console.log(RateEntry.unsaid([], [published]).length); // 1
 * ```
 */
export const unsaid = (
  entries: ReadonlyArray<RateEntry>,
  published: ReadonlyArray<ExchangeRate.ExchangeRate>,
): ReadonlyArray<ExchangeRate.ExchangeRate> =>
  Array.filter(published, (each) => {
    const said = Array.last(
      Array.sort(
        Array.filter(entries, (entry) => isFor(each)(entry) && entry.source === each.source),
        bySequence,
      ),
    );
    return !Option.exists(said, (entry) => BigDecimal.equals(entry.rate.value, each.rate.value));
  });
