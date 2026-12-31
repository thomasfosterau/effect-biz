import { expect } from "vite-plus/test";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import * as ValuationEvent from "@thomasfosterau/effect-biz/inventory/ValuationEvent";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import {
  amountOf,
  configure,
  first,
  inside,
  issue,
  money,
  newProduct,
  newShelf,
  newWarehouse,
  post,
  quantity,
  receive,
  refusalOf,
  show,
  some,
  takeEvents,
  worthOf,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const USD = Currency.make("USD");

export const valuationsSuite = <E>(storage: Storage<E>): void =>
  suite("Valuations", storage, (test) => {
    test("nothing is posted until the company has said how its stock is valued", () =>
      Effect.gen(function* () {
        const sydney = yield* newWarehouse("SYD");
        const mug = yield* newProduct("Mug");
        expect(yield* refusalOf(receive(sydney, mug, "1"))).toBe(
          "inventory.valuation-method-unset",
        );
      }));

    test("each move in or out is valued once in base currency, and one within is not", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "10", "4");
        yield* receive(sydney, mug, "10", "4", { unitCost: money("4", USD) });
        yield* issue(sydney, mug, "15");
        yield* post("transfer", [
          {
            variantId: mug.variantId,
            quantity: quantity("1"),
            from: inside(sydney),
            to: inside(sydney, "quality"),
          },
        ]);
        const events = yield* takeEvents(ValuationEvent);
        expect(Array.map(events, ({ payload }) => payload)).toMatchObject([
          { entries: [{ total: { amount: "40", currency: "AUD" } }] },
          { entries: [{ total: { amount: "60", currency: "AUD" } }] },
          { entries: [{ total: { amount: "-70", currency: "AUD" } }] },
        ]);
        expect(yield* worthOf(mug)).toBe("5 worth 30");
      }));

    test("a report says what stock was worth at a moment", () =>
      Effect.gen(function* () {
        const valuations = yield* Valuations.Valuations;
        const companyId = yield* Tenancy.currentCompany;
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "10", "4");
        const at = yield* DateTime.now;
        yield* TestClock.adjust("1 day");
        yield* issue(sydney, mug, "4");
        expect(amountOf({ amount: (yield* valuations.report({ companyId, at })).total })).toBe(
          "40",
        );
        expect(amountOf({ amount: (yield* valuations.report({ companyId })).total })).toBe("24");
      }));

    test("a landed cost goes to what is left, and what is of goods gone is an expense", () =>
      Effect.gen(function* () {
        const valuations = yield* Valuations.Valuations;
        const { sydney, mug } = yield* newShelf();
        const plate = yield* newProduct("Plate");
        const mugs = yield* receive(sydney, mug, "10", "4");
        const plates = yield* receive(sydney, plate, "30", "2");
        yield* issue(sydney, mug, "5");
        const entries = yield* valuations.land({
          companyId: yield* Tenancy.currentCompany,
          postingIds: [mugs.id, plates.id],
          cost: money("40"),
          basis: "quantity",
        });
        expect(
          Array.map(
            entries,
            ({ total, variance }) => `${show(total)}, ${show(variance)}`,
          ).toSorted(),
        ).toEqual(["30 AUD, 0 AUD", "5 AUD, 5 AUD"]);
        expect(yield* worthOf(mug)).toBe("5 worth 25");
        expect(yield* worthOf(plate)).toBe("30 worth 90");
      }));

    test("the method changes only by a revaluation, which says why and leaves its mark", () =>
      Effect.gen(function* () {
        const valuations = yield* Valuations.Valuations;
        const settings = yield* InventorySettings.InventorySettings;
        const companyId = yield* Tenancy.currentCompany;
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "10", "4");
        yield* receive(sydney, mug, "10", "6");
        expect(yield* refusalOf(configure({ valuation: { method: "average" } }))).toBe(
          "inventory.valuation-in-use",
        );
        const toStandard = { companyId, method: "standard" as const, reason: "New policy" };
        expect(yield* refusalOf(valuations.revalue(toStandard))).toBe(
          "inventory.standard-cost-unset",
        );
        yield* valuations.setStandard({ companyId, variantId: mug.variantId, cost: money("7") });
        expect(yield* worthOf(mug)).toBe("20 worth 100");
        expect(yield* valuations.revalue(toStandard)).toBe(1);
        expect(yield* worthOf(mug)).toBe("20 worth 140");
        expect(yield* valuations.revalue(toStandard)).toBe(0);
        const { items } = yield* valuations.entries({ eq: { kind: "revaluation" } });
        expect(show(first(items).total)).toBe("40 AUD");
        const { revaluations } = some(yield* settings.get);
        expect(first(revaluations).reason).toBe("New policy");
      }));
  });
