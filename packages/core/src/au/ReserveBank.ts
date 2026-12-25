/**
 * The Reserve Bank of Australia's daily exchange rates, for
 * `exchange-rates/RateEntries` to import.
 *
 * It publishes what one Australian dollar is worth at 4 pm, Sydney time, on
 * each day its markets trade. {@link layer} has an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Csv from "effect/encoding/Csv";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as RateSource from "../exchange-rates/RateSource.js";

/** The source that every rate names. */
export const source = "RBA";

const SERVICE = "ReserveBank";

/** Table F11.1, of every day since the start of 2023. */
const TABLE = "https://www.rba.gov.au/statistics/tables/csv/f11.1-data.csv";

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The day a row is of, as the table writes it (`24-Dec-2026`); a row of notes has none. */
const dayOf = (row: Csv.Row): Option.Option<CalendarDate.CalendarDate> =>
  Option.gen(function* () {
    const [day, month, year] = Str.split(yield* Arr.head(row), "-");
    const index = yield* Arr.findFirstIndex(months, (name) => name === month);
    return yield* Schema.decodeOption(CalendarDate.CalendarDate)(
      `${year}-${Str.padStart(2, "0")(`${index + 1}`)}-${day}`,
    );
  });

/** The currency a column is of. The IMF's special drawing right has an ISO code of its own. */
const currencyOf = (unit: string): string => (unit === "SDR" ? "XDR" : unit);

const Rates = Schema.Array(ExchangeRate.ExchangeRate);

/** The rates in a day's row, given the units of its columns. */
const ratesIn = (units: Csv.Row, row: Csv.Row, on: CalendarDate.CalendarDate) =>
  Schema.decodeEffect(Rates)(
    Arr.flatMap(Arr.zip(Arr.drop(units, 1), Arr.drop(row, 1)), ([unit, value]) =>
      // The trade-weighted index is not a currency, and a currency that is no longer quoted is blank.
      unit === "Index" || value === ""
        ? []
        : [{ from: "AUD", to: currencyOf(unit), rate: { value }, on, source }],
    ),
  );

/** The table as it is now: the units of its columns, and a row for each day. */
const fetched = Effect.fn("ReserveBank.fetched")(function* (client: HttpClient.HttpClient) {
  const response = yield* client.get(TABLE);
  const text = yield* (yield* HttpClientResponse.filterStatusOk(response)).text;
  const rows = yield* Stream.make(text).pipe(
    Stream.pipeThroughChannel(Csv.decodeString({ ignoreEmptyLines: true })),
    Stream.runCollect,
  );
  const units = yield* Effect.fromOption(Arr.findFirst(rows, ([title]) => title === "Units"));
  const days = Arr.getSomes(
    Arr.map(rows, (row) => Option.map(dayOf(row), (day) => ({ day, row }))),
  );
  return { units, days, first: (yield* Effect.fromOption(Arr.head(days))).day };
});

const unavailable = Effect.mapError(() => new BizError.Unavailable({ service: SERVICE }));

const published = Effect.fn("ReserveBank.published")(function* (
  client: HttpClient.HttpClient,
  on: CalendarDate.CalendarDate,
) {
  const { units, days, first } = yield* unavailable(fetched(client));
  if (O.isLessThan(O.String)(on, first)) {
    return yield* new BizError.Unsupported({ service: SERVICE, feature: `rates before ${first}` });
  }
  return yield* Option.match(
    Arr.findFirst(days, ({ day }) => day === on),
    { onNone: () => Effect.succeed([]), onSome: ({ row }) => unavailable(ratesIn(units, row, on)) },
  );
});

/**
 * A `RateSource` that reads the Reserve Bank's table, with the host's
 * `HttpClient`. Every rate is from Australian dollars, and `RateEntries.rate`
 * also answers the other way round.
 *
 * A weekend, a public holiday and a day that is not published yet have no
 * rates, so import a day after 4.30 pm in Sydney. A day before the table
 * starts is `Unsupported`. A table that can't be fetched or read is
 * `Unavailable`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import * as ReserveBank from "@thomasfosterau/effect-biz/au/ReserveBank";
 *
 * // Provide it to the layer that stores the rates.
 * export const rates = ReserveBank.layer.pipe(Layer.provide(FetchHttpClient.layer));
 *
 * console.log(ReserveBank.source, Layer.isLayer(rates)); // "RBA" true
 * ```
 */
export const layer: Layer.Layer<RateSource.RateSource, never, HttpClient.HttpClient> = Layer.effect(
  RateSource.RateSource,
  Effect.map(HttpClient.HttpClient, (client) =>
    RateSource.RateSource.of({ published: (on) => published(client, on) }),
  ),
);
