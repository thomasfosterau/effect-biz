import type * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import {
  amountOf,
  configure,
  decimal,
  newProduct,
  newWarehouse,
  quantity,
} from "../inventory/fixtures.ts";
import { newSupplier, sells } from "../purchasing/fixtures.ts";
import { newCentre, newMade } from "./fixtures.ts";
import { billFor, routingFor } from "./orderFixtures.ts";

/** Tables of a top and four legs, of which a day cuts ten and another puts them together. */
export const newWorkshop = Effect.fnUntraced(function* () {
  yield* configure();
  const warehouse = yield* newWarehouse("SYD");
  const table = yield* newMade("Table");
  const top = yield* newProduct("Top");
  const leg = yield* newProduct("Leg");
  const supplier = yield* newSupplier("Timber Pty Ltd");
  const other = yield* newSupplier("Mill Pty Ltd");
  yield* sells(supplier, top, "40", { leadTimeDays: 5, isPreferred: true });
  yield* sells(other, top, "30", { leadTimeDays: 9 });
  yield* sells(supplier, leg, "4", { leadTimeDays: 3 });
  const saw = yield* newCentre("SAW");
  const bench = yield* newCentre("BENCH");
  const bill = yield* billFor(table, [
    { variantId: top.variantId, quantity: quantity("1"), operation: "CUT" },
    { variantId: leg.variantId, quantity: quantity("4"), operation: "ASSEMBLE" },
  ]);
  yield* routingFor(table, [
    { code: "CUT", workCentreId: saw, runMinutes: decimal("480") },
    { code: "ASSEMBLE", workCentreId: bench, runMinutes: decimal("480") },
  ]);
  const names = HashMap.make([table, "table"], [top.variantId, "top"], [leg.variantId, "leg"]);
  /** Plans the warehouse, and gives each line as a planner would read it, the soonest first. */
  const plan = Effect.fnUntraced(function* (query: PlanningRun.PlanLineQuery = {}) {
    const planning = yield* Planning.Planning;
    const { id } = yield* planning.run({ warehouseId: warehouse.id });
    const { items } = yield* planning.lines(id, { sort: [{ field: "actBy" }], ...query });

    return Array.map(items, ({ actBy, kind, quantity: amount, variantId, neededOn, isLate }) =>
      [
        `${actBy.slice(5)} ${kind} ${amountOf(amount)}`,
        Option.getOrElse(HashMap.get(names, variantId), () => "something else"),
        ...Option.toArray(Option.map(neededOn, (on) => `for ${on.slice(5)}`)),
        ...(isLate ? ["late"] : []),
      ].join(" "),
    );
  });

  return { warehouse, table, top, leg, bill, plan, supplier };
});
