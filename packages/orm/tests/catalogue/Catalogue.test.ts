/** The catalogue in SQLite, and what the statements of a quote come to. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Statement from "effect/sql/Statement";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import type * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";
import {
  as,
  AUD,
  day,
  decimal,
  money,
  newProduct,
  quantity,
  servicesOver,
  unit,
} from "./fixtures.ts";
import { batch, sqlite } from "../databases.ts";
import { everySuite, storesIn } from "./sql.ts";

everySuite({ name: sqlite.name, stores: storesIn(sqlite.database) });
everySuite({ name: batch.name, stores: storesIn(batch.database) });

/** What an effect gives, and how many SQL statements it ran. */
const counted = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const seen = yield* Ref.make(0);
    const result = yield* Effect.provideService(self, Statement.CurrentTransformer, (statement) =>
      Effect.as(
        Ref.update(seen, (count) => count + 1),
        statement,
      ),
    );

    return { result, statements: yield* Ref.get(seen) };
  });

layer(servicesOver(storesIn(sqlite.database)))("a quote on SQLite", (it) => {
  it.effect("reads the database as often for 100 lines as for one", () =>
    Effect.gen(function* () {
      const lists = yield* PriceLists.PriceLists;
      const items = yield* PriceListItems.PriceListItems;
      const retail = yield* lists.create({ name: "Retail", currency: AUD, isTaxInclusive: false });
      const lines = yield* Effect.forEach(
        Array.range(1, 100),
        Effect.fnUntraced(function* (count: number) {
          const { variantId } = yield* newProduct(`Product ${count}`);
          yield* items.create({
            priceListId: retail.id,
            targetKind: "variant",
            targetId: variantId,
            unit: unit("EA"),
            breaks: [{ from: decimal("0"), pricing: { _tag: "Fixed", price: money(`${count}`) } }],
          });

          return { variantId, quantity: quantity("1") };
        }),
        { concurrency: 1 },
      );
      const quoteOf = (wanted: Quote.Request["lines"]) =>
        counted(
          Pricing.Pricing.use((pricing) =>
            pricing.quote({ currency: AUD, on: day("2026-07-15"), lines: wanted }),
          ),
        );
      const [first, ...rest] = lines;
      const one = yield* quoteOf([first]);
      const hundred = yield* quoteOf([first, ...rest]);
      expect(hundred.result.lines).toHaveLength(100);
      expect([one.statements, hundred.statements]).toEqual([6, 6]);
    }).pipe(as("ana")),
  );
});
