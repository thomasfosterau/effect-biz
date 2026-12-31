/** Which variants matter most: `a` the few that most of the value goes out as, `c` the many that little does. */

import { rowsOf } from "./books.js";
import type { InventoryStores } from "./stores.js";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";

/** A variant, what went out of it, and the class that puts it in. */
interface Classified {
  readonly variantId: Product.VariantId;
  readonly value: BigDecimal.BigDecimal;
  readonly class: "a" | "b" | "c";
}

/** The part of the value that is out before the next variant is of another class. */
const shares = { a: BigDecimal.fromStringUnsafe("0.8"), b: BigDecimal.fromStringUnsafe("0.95") };

type Ranked = Pick<Classified, "variantId" | "value">;

const mostFirst = O.combine(
  O.flip(O.mapInput(BigDecimal.Order, ({ value }: Ranked) => value)),
  O.mapInput(O.String, ({ variantId }: Ranked) => variantId),
);

/** Classes a company's variants by what went out of them since a moment, the most first. */
export const classify = Effect.fnUntraced(function* (
  entries: InventoryStores["Service"]["entries"],
  companyId: Tenancy.CompanyId,
  since: DateTime.Utc,
) {
  const out = yield* rowsOf((page) =>
    entries.find({ eq: { companyId, kind: "out" }, range: { postedAt: { gte: since } } }, page),
  );

  const byVariant = Array.reduce(
    out,
    HashMap.empty<Product.VariantId, BigDecimal.BigDecimal>(),
    (all, { variantId, total }) =>
      HashMap.modifyAt(all, variantId, (before) =>
        Option.some(
          BigDecimal.subtract(
            Option.getOrElse(before, () => Decimal.zero),
            total.amount,
          ),
        ),
      ),
  );
  const ranked = Array.sort(
    Array.map(Array.fromIterable(HashMap.entries(byVariant)), ([variantId, value]) => ({
      variantId,
      value,
    })),
    mostFirst,
  );
  const total = BigDecimal.sumAll(Array.map(ranked, ({ value }) => value));
  return Array.reduce(
    ranked,
    { before: Decimal.zero, all: Array.empty<Classified>() },
    ({ before, all }, each) => {
      const isWithin = (share: BigDecimal.BigDecimal) =>
        BigDecimal.isLessThan(before, BigDecimal.multiply(total, share));
      return {
        before: BigDecimal.sum(before, each.value),
        all: [
          ...all,
          { ...each, class: isWithin(shares.a) ? "a" : isWithin(shares.b) ? "b" : "c" } as const,
        ],
      };
    },
  ).all;
});
