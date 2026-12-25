/** The table of exchange rates, declared once. */

import * as RateEntry from "@thomasfosterau/effect-biz/exchange-rates/RateEntry";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { from, to, on, source, sequence, rate } = RateEntry.RateEntry.fields;

/** The table as it is now, for the repository. */
export const tables = Tables.make((declare) => {
  const entries = declare.entity("exchange_rates", RateEntry.RateEntryId, {
    from: declare.text(from).named("from_currency"),
    to: declare.text(to).named("to_currency"),
    rate: declare.json(rate),
    on: declare.text(on).named("rate_date"),
    source: declare.text(source),
    sequence: declare.integer(sequence),
  });
  return {
    entries,
    indexes: [
      ...declare.findIndexes(entries, { on: "text" }),
      // One entry has each place for its currencies and day: of two at once, one is decided again.
      declare.index(
        entries,
        "sequence_key",
        [entries.tenantId, entries.from, entries.to, entries.on, entries.sequence],
        { unique: true },
      ),
    ],
  };
});

/** The migrations that make it. */
export const module = Migrations.make({
  name: "exchange-rates",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_exchange_rates",
      declared: Effect.map(tables, ({ entries, indexes }) => [entries, ...indexes]),
    },
  ],
});
