/** What `Kits` does, over the stores. */

import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as Kit from "@thomasfosterau/effect-biz/catalogue/Kit";
import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
import { Kitting } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import { reachable, unitsIn } from "./reads.js";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  {
    products: CatalogueStores.from("products"),
    units: CatalogueStores.from("units"),
    inventory: Effect.service(InventoryUsage.InventoryUsage),
  },
  { concurrency: 1 },
);

const whole = new Rounding.RoundingPolicy({ mode: "floor", scale: 0 });

const serviceOf = ({
  products,
  units,
  inventory,
}: Effect.Success<typeof dependencies>): Kits.Implementation => {
  return {
    explode: Effect.fnUntraced(function* ({ variantId, quantity, selections = [] }) {
      const known = yield* unitsIn(units);
      const found = yield* reachable(products, [variantId]);
      return yield* Effect.fromResult(
        Kitting.explode(found, known, variantId, quantity, selections),
      );
    }),
    available: Effect.fnUntraced(function* (variantId, selections = []) {
      const known = yield* unitsIn(units);
      const found = yield* reachable(products, [variantId]);
      const { baseUnit, kit } = yield* Effect.fromResult(Kitting.productIn(found, variantId));
      const lines = yield* Effect.fromResult(
        Kitting.explode(
          found,
          known,
          variantId,
          new Quantity.Quantity({ amount: Decimal.one, unit: baseUnit }),
          selections,
        ),
      );
      const stocked = Array.filter(lines, (line) =>
        Option.exists(HashMap.get(found, line.variantId), ({ kind }) => kind === "stocked"),
      );
      const needs = Array.fromIterable(HashMap.entries(Kit.needsOf(stocked)));
      const free = yield* inventory.available(Array.map(needs, ([id]) => id));

      const enoughFor = Array.map(needs, ([id, need]) => {
        const amount = Option.getOrElse(HashMap.get(free, id), () => Decimal.zero);
        return Option.isNone(kit)
          ? amount
          : Option.getOrElse(Decimal.divide(amount, need, whole), () => Decimal.zero);
      });
      return Array.isReadonlyArrayNonEmpty(enoughFor)
        ? Option.some(Array.min(enoughFor, BigDecimal.Order))
        : Option.none();
    }),
  };
};

/** What `Kits` calls. */
export const kits = Effect.map(dependencies, serviceOf);
