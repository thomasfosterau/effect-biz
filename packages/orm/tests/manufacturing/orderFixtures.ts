import * as Auth from "@thomasfosterau/effect-auth";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import type * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import type * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as Forecast from "@thomasfosterau/effect-biz/manufacturing/Forecast";
import * as Forecasts from "@thomasfosterau/effect-biz/manufacturing/Forecasts";
import * as LotSize from "@thomasfosterau/effect-biz/manufacturing/LotSize";
import * as LotSizes from "@thomasfosterau/effect-biz/manufacturing/LotSizes";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import type * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { percent } from "../../../core/tests/catalogue/fixtures.ts";
import { inCompanyWith } from "../sales/fixtures.ts";
import * as Manufacturing from "../../src/manufacturing/Manufacturing.ts";
import * as PlanProvider from "../../src/manufacturing/Planning.ts";
import * as OrderProvider from "../../src/manufacturing/WorkOrders.ts";
import type { Database } from "../databases.ts";
import * as LookUp from "../../src/LookUp.ts";
import {
  amountOf,
  configure,
  day,
  decimal,
  newProduct,
  newWarehouse,
  numbered,
  quantity,
  servicesOver,
} from "../inventory/fixtures.ts";
import { storesIn } from "../inventory/sql.ts";
import { calendars, newCentre, newMade, tenEach } from "./fixtures.ts";

const { eq, isType } = Auth.Policy;

/** Lets a part of manufacturing ask inventory for these things and nothing else. */
const asking = (name: string, actions: ReadonlyArray<string>) =>
  Array.map(actions, (id) =>
    Auth.Policy.permit({
      id: `${name}-${id}`,
      principal: eq(Auth.System.ref(name)),
      action: eq(Auth.Entity.ref("Action", id)),
    }),
  );

/** What runs orders. */
export const runner = asking(WorkOrders.NAME, [
  Warehouses.actions.action("read"),
  Reservations.actions.action("request"),
  Reservations.actions.action("release"),
  Arrivals.actions.action("expect"),
  Arrivals.actions.action("read"),
  Reservations.actions.action("read"),
  Stock.actions.action("post"),
  Valuations.actions.action("read"),
]);

/** What plans. */
export const planner = LookUp.policies([PlanProvider.lookUp]);

/** Lee runs orders, and may do nothing with the stock. */
export const lee = Auth.Policy.permit({
  id: "lee-runs-orders",
  principal: eq(Auth.Entity.ref("User", "lee")),
  resource: isType(WorkOrder.ENTITY),
});

/** Lee plans too. */
export const leePlans = Array.map([PlanningRun.ENTITY, Forecast.ENTITY, LotSize.ENTITY], (entity) =>
  Auth.Policy.permit({
    id: `lee-plans-${entity}`,
    principal: eq(Auth.Entity.ref("User", "lee")),
    resource: isType(entity),
  }),
);

/** Work orders and planning runs with manufacturing and inventory beneath them, kept in a database. */
export const servicesOn = <E>(
  database: Layer.Layer<Database, E>,
  policies: ReadonlyArray<Auth.Policy.DeclarativePolicy> = [
    ...runner,
    ...planner,
    lee,
    ...leePlans,
  ],
  /** Other modules on the same database: their tables, and what they authorise. */
  beside: {
    readonly modules: Parameters<typeof storesIn>[1];
    readonly catalogues: NonNullable<Parameters<typeof servicesOver>[2]>;
  } = { modules: [], catalogues: [] },
) =>
  PlanProvider.layer.pipe(
    Layer.provideMerge(OrderProvider.layer),
    Layer.provideMerge(Manufacturing.layer),
    Layer.provide([tenEach, calendars]),
    Layer.provideMerge(
      servicesOver(
        storesIn(database, [Manufacturing.module, PlanProvider.module, ...(beside.modules ?? [])]),
        undefined,
        [
          Planning.actions,
          Forecasts.actions,
          LotSizes.actions,
          WorkOrders.actions,
          BillsOfMaterials.actions,
          Routings.actions,
          WorkCentres.actions,
          ...beside.catalogues,
        ],
        [...LookUp.policies([Manufacturing.lookUp]), ...policies],
      ),
    ),
  );

/** Runs a case as Ana, for a new company that numbers its work orders. */
export const inCompany = inCompanyWith([...numbered, ["WO", WorkOrder.documentType]]);

/** Puts a bill for one of a variant into effect. */
export const billFor = Effect.fnUntraced(function* (
  variantId: Product.VariantId,
  components: BillOfMaterials.Components,
  input: Partial<BillOfMaterials.CreateInput> = {},
) {
  const bills = yield* BillsOfMaterials.BillsOfMaterials;
  const { id } = yield* bills.create({
    variantId,
    quantity: quantity("1"),
    components,
    ...input,
  });
  return yield* bills.activate(id, { from: day("1970-01-01") });
});

/** Puts a routing for ten of a variant into effect. */
export const routingFor = Effect.fnUntraced(function* (
  variantId: Product.VariantId,
  operations: Routing.Operations,
) {
  const routings = yield* Routings.Routings;
  const { id } = yield* routings.create({ variantId, quantity: quantity("10"), operations });
  return yield* routings.activate(id, { from: day("1970-01-01") });
});

/** What the company waits for of a variant: how much, by when, and whether it still does. */
export const expectedOf = Effect.fnUntraced(function* (variantId: Product.VariantId) {
  const arrivals = yield* Arrivals.Arrivals;
  const { items } = yield* arrivals.find({ eq: { variantId } });

  return Array.map(
    items,
    (each) =>
      `${amountOf({ amount: IncomingStock.openOf(each) })} on ${Option.getOrElse(each.expectedOn, () => "no day")}`,
  );
});

/**
 * A table of a top, four legs, a bag of fixings that is never kept, which is
 * two screws and a washer, and varnish that nobody counts; sawdust comes of it.
 */
export const newTable = Effect.fnUntraced(function* (
  /** What an hour costs at the saw, and at the bench. */
  rates: { readonly saw?: WorkCentre.RatesInput; readonly bench?: WorkCentre.RatesInput } = {},
) {
  yield* configure();
  const warehouse = yield* newWarehouse("SYD");
  const table = yield* newMade("Table");
  const fixings = yield* newMade("Fixings");
  const top = yield* newProduct("Top");
  const leg = yield* newProduct("Leg");
  const screw = yield* newProduct("Screw");
  const varnish = yield* newProduct("Varnish", { kind: "consumable" });
  const sawdust = yield* newProduct("Sawdust");
  const chair = yield* newProduct("Chair");
  const saw = yield* newCentre("SAW", { rates: rates.saw ?? {} });
  const bench = yield* newCentre("BENCH", { rates: rates.bench ?? {} });
  yield* billFor(
    fixings,
    [{ variantId: screw.variantId, quantity: quantity("2"), scrap: percent("10") }],
    { isPhantom: true },
  );
  const bill = yield* billFor(
    table,
    [
      { variantId: top.variantId, quantity: quantity("1"), operation: "CUT" },
      { variantId: leg.variantId, quantity: quantity("4"), operation: "ASSEMBLE" },
      { variantId: fixings, quantity: quantity("1"), operation: "ASSEMBLE" },
      { variantId: varnish.variantId, quantity: quantity("1") },
    ],
    {
      byProducts: [
        { variantId: sawdust.variantId, quantity: quantity("2"), costShare: percent("0") },
      ],
    },
  );
  const routing = yield* routingFor(table, [
    { code: "CUT", workCentreId: saw, runMinutes: decimal("480"), instructions: "Mind the grain" },
    {
      code: "ASSEMBLE",
      workCentreId: bench,
      setupMinutes: decimal("60"),
      runMinutes: decimal("420"),
    },
  ]);

  return { warehouse, table, fixings, top, leg, screw, varnish, sawdust, chair, bill, routing };
});
