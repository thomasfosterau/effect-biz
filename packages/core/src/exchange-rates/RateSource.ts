/**
 * The port that publishes exchange rates: a central bank, a bank or a
 * subscription. `./RateEntries` asks it for a day's rates when it is told to
 * import them, and keeps what it says.
 *
 * See {@link RateSource} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import type * as ExchangeRate from "../ExchangeRate.js";

/** What a {@link RateSource} does. */
export interface Service {
  /**
   * The rates published for a day: none for a day that has none, such as a
   * Sunday. Each says that it is of that day, and who published it.
   */
  readonly published: (
    on: CalendarDate.CalendarDate,
  ) => Effect.Effect<
    ReadonlyArray<ExchangeRate.ExchangeRate>,
    BizError.Unavailable | BizError.Unsupported
  >;
}

/**
 * The port that publishes exchange rates.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as RateSource from "@thomasfosterau/effect-biz/exchange-rates/RateSource";
 *
 * const program = RateSource.RateSource.use((source) =>
 *   source.published(CalendarDate.CalendarDate.make("2026-06-30")),
 * );
 *
 * const rates = Effect.runSync(program.pipe(Effect.provide(RateSource.layer([]))));
 * console.log(rates.length); // 0
 * ```
 */
export class RateSource extends Context.Service<RateSource, Service>()(
  "@effect-biz/exchange-rates/RateSource/RateSource",
) {}

/** A source of the rates given, for tests. */
export const layer = (rates: ReadonlyArray<ExchangeRate.ExchangeRate>): Layer.Layer<RateSource> =>
  Layer.succeed(
    RateSource,
    RateSource.of({
      published: (day) => Effect.succeed(Array.filter(rates, ({ on }) => on === day)),
    }),
  );

/** No source: every rate is entered by hand, and an import is `Unsupported`. */
export const layerNone: Layer.Layer<RateSource> = Layer.succeed(
  RateSource,
  RateSource.of({
    published: () =>
      Effect.fail(new BizError.Unsupported({ service: "RateSource", feature: "imports" })),
  }),
);
