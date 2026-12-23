import { describe, expectTypeOf } from "vite-plus/test";
import { it } from "@effect/vitest";
import type { Effect } from "effect";
import { Money, type PaymentsError, Price } from "@thomasfosterau/effect-biz/Payments";

type Recurring = NonNullable<Price.CreateParams["recurring"]>;

describe("Price.CreateParams (type level)", () => {
  // An options-bag member is `recurring?: T`, never `recurring?: T | undefined`:
  // under `exactOptionalPropertyTypes` a caller holding `undefined` omits the key.
  it("takes `recurring` only when present", () => {
    expectTypeOf<{
      product: string;
      currency: Money.Currency;
      unitAmount: number;
      recurring: Recurring;
    }>().toExtend<Price.CreateParams>();
    expectTypeOf<{
      product: string;
      currency: Money.Currency;
      unitAmount: number;
      recurring: undefined;
    }>().not.toExtend<Price.CreateParams>();

    const create = (recurring?: Recurring) =>
      recurring === undefined
        ? Price.create({
            product: "prod_1",
            currency: Money.Currency.make("usd"),
            unitAmount: 1000,
          })
        : Price.create({
            product: "prod_1",
            currency: Money.Currency.make("usd"),
            unitAmount: 1000,
            recurring,
          });
    expectTypeOf(create).returns.toEqualTypeOf<
      Effect.Effect<Price.Price, PaymentsError, Price.Prices>
    >();
  });

  it("still accepts a call without `recurring`", () => {
    expectTypeOf<{
      product: string;
      currency: Money.Currency;
      unitAmount: number;
    }>().toExtend<Price.CreateParams>();
  });
});
