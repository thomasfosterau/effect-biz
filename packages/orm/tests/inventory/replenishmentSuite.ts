import { expect } from "vite-plus/test";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as InventorySubscriber from "../../src/inventory/InventorySubscriber.ts";
import * as ReplenishmentEvent from "@thomasfosterau/effect-biz/inventory/ReplenishmentEvent";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import {
  amountOf,
  decimal,
  handleAll,
  need,
  newShelf,
  quantity,
  receive,
  refusalOf,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const quantityIn = Schema.decodeUnknownOption(ReplenishmentEvent.Needed.payload);

/** What was signalled since the last call, once the subscriber has looked. */
const signals = Effect.fnUntraced(function* () {
  yield* handleAll(yield* InventorySubscriber.evaluateRules);

  const { Needed, Satisfied } = ReplenishmentEvent;
  return Array.map(yield* takeEvents({ Needed, Satisfied }), ({ type, payload }) =>
    type === Needed.type
      ? Option.match(quantityIn(payload), {
          onNone: () => "unreadable",
          onSome: ({ quantity: needed }) => amountOf(needed),
        })
      : "satisfied",
  );
});

export const replenishmentSuite = <E>(storage: Storage<E>): void =>
  suite("ReplenishmentRules", storage, (test) => {
    test("too little is signalled once, until there is enough on its way", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const rules = yield* ReplenishmentRules.ReplenishmentRules;
        const arrivals = yield* Arrivals.Arrivals;
        const rule = {
          warehouseId: sydney.id,
          variantId: mug.variantId,
          policy: { _tag: "MinMax", min: decimal("5"), max: decimal("20") },
          safetyStock: decimal("1"),
        } as const;
        yield* receive(sydney, mug, "10");
        yield* rules.create(rule);
        expect(yield* refusalOf(rules.create(rule))).toBe("AlreadyExists");
        expect(yield* signals()).toEqual([]);
        yield* need(sydney, mug, "A", "6");
        expect(yield* signals()).toEqual(["17"]);
        yield* need(sydney, mug, "B", "2");
        expect(yield* signals()).toEqual([]);
        yield* arrivals.expect({
          companyId: yield* Tenancy.currentCompany,
          supply: "purchase-order",
          documentId: "PO-1",
          lines: [
            {
              lineId: "1",
              variantId: mug.variantId,
              warehouseId: sydney.id,
              quantity: quantity("17"),
            },
          ],
        });
        expect(yield* signals()).toEqual(["satisfied"]);
        expect(yield* rules.evaluate()).toEqual([]);
      }));

    test("a season has its own amounts, which the schedule notices", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const rules = yield* ReplenishmentRules.ReplenishmentRules;
        const reorder = (point: string) =>
          ({ _tag: "ReorderPoint", point: decimal(point), quantity: decimal("6") }) as const;
        yield* receive(sydney, mug, "10");
        const { id } = yield* rules.create({
          warehouseId: sydney.id,
          variantId: mug.variantId,
          policy: reorder("2"),
          seasons: [{ from: "06-01", to: "08-31", policy: reorder("50") }],
        });
        expect(yield* rules.evaluate()).toEqual([]);
        yield* rules.update(id, {
          seasons: [{ from: "11-01", to: "02-28", policy: reorder("16") }],
        });
        const [open] = yield* rules.evaluate({ warehouseId: sydney.id });
        expect(Option.map(open?.signal ?? Option.none(), (each) => each.quantity)).toEqual(
          Option.some(decimal("12")),
        );
      }));
  });
