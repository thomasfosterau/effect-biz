import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as BillsOfMaterials from "../../src/manufacturing/BillsOfMaterials.ts";
import * as Forecasts from "../../src/manufacturing/Forecasts.ts";
import * as LotSizes from "../../src/manufacturing/LotSizes.ts";
import * as Planning from "../../src/manufacturing/Planning.ts";
import * as Routings from "../../src/manufacturing/Routings.ts";
import * as WorkCentres from "../../src/manufacturing/WorkCentres.ts";
import * as WorkOrders from "../../src/manufacturing/WorkOrders.ts";
import { as } from "../catalogue/fixtures.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, signIn, user } from "./Api.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-makes",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [
        BillsOfMaterials.actions,
        Routings.actions,
        WorkCentres.actions,
        WorkOrders.actions,
        Planning.actions,
        Forecasts.actions,
        LotSizes.actions,
      ],
    }),
  }),
);

const services = Layer.mergeAll(
  Layer.effect(
    BillsOfMaterials.BillsOfMaterials,
    Effect.flatMap(
      implementationOf<BillsOfMaterials.Implementation>("BillsOfMaterials"),
      BillsOfMaterials.make,
    ),
  ),
  Layer.effect(
    Routings.Routings,
    Effect.flatMap(implementationOf<Routings.Implementation>("Routings"), Routings.make),
  ),
  Layer.effect(
    WorkCentres.WorkCentres,
    Effect.flatMap(implementationOf<WorkCentres.Implementation>("WorkCentres"), WorkCentres.make),
  ),
  Layer.effect(
    WorkOrders.WorkOrders,
    Effect.flatMap(implementationOf<WorkOrders.Implementation>("WorkOrders"), WorkOrders.make),
  ),
  Layer.effect(
    Planning.Planning,
    Effect.flatMap(implementationOf<Planning.Implementation>("Planning"), Planning.make),
  ),
  Layer.effect(
    Forecasts.Forecasts,
    Effect.flatMap(implementationOf<Forecasts.Implementation>("Forecasts"), Forecasts.make),
  ),
  Layer.effect(
    LotSizes.LotSizes,
    Effect.flatMap(implementationOf<LotSizes.Implementation>("LotSizes"), LotSizes.make),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(hostOver(services), { buildPerTest: true })("manufacturing over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "forecasts.forecast.archive": "Forecasts.archive",
          "forecasts.forecast.create": "Forecasts.create",
          "forecasts.forecast.get": "Forecasts.get",
          "forecasts.forecast.list": "Forecasts.find",
          "forecasts.forecast.restore": "Forecasts.restore",
          "forecasts.forecast.update": "Forecasts.update",
          "lot-sizes.lot-size.archive": "LotSizes.archive",
          "lot-sizes.lot-size.create": "LotSizes.create",
          "lot-sizes.lot-size.get": "LotSizes.get",
          "lot-sizes.lot-size.list": "LotSizes.find",
          "lot-sizes.lot-size.restore": "LotSizes.restore",
          "lot-sizes.lot-size.update": "LotSizes.update",
          "manufacturing.bill-of-materials.activate": "BillsOfMaterials.activate",
          "manufacturing.bill-of-materials.archive": "BillsOfMaterials.archive",
          "manufacturing.bill-of-materials.create": "BillsOfMaterials.create",
          "manufacturing.bill-of-materials.explode": "BillsOfMaterials.explode",
          "manufacturing.bill-of-materials.get": "BillsOfMaterials.get",
          "manufacturing.bill-of-materials.list": "BillsOfMaterials.find",
          "manufacturing.bill-of-materials.restore": "BillsOfMaterials.restore",
          "manufacturing.bill-of-materials.retire": "BillsOfMaterials.retire",
          "manufacturing.bill-of-materials.revise": "BillsOfMaterials.revise",
          "manufacturing.bill-of-materials.roll-up-cost": "BillsOfMaterials.rollUpCost",
          "manufacturing.bill-of-materials.update": "BillsOfMaterials.update",
          "manufacturing.bill-of-materials.where-used": "BillsOfMaterials.whereUsed",
          "planning-runs.plan-line.list": "Planning.lines",
          "planning-runs.planning-run.apply": "Planning.apply",
          "planning-runs.planning-run.get": "Planning.get",
          "planning-runs.planning-run.list": "Planning.find",
          "planning-runs.planning-run.run": "Planning.run",
          "routings.routing.activate": "Routings.activate",
          "routings.routing.archive": "Routings.archive",
          "routings.routing.create": "Routings.create",
          "routings.routing.get": "Routings.get",
          "routings.routing.lead-time": "Routings.leadTime",
          "routings.routing.list": "Routings.find",
          "routings.routing.load": "Routings.load",
          "routings.routing.restore": "Routings.restore",
          "routings.routing.retire": "Routings.retire",
          "routings.routing.revise": "Routings.revise",
          "routings.routing.update": "Routings.update",
          "work-centres.work-centre.archive": "WorkCentres.archive",
          "work-centres.work-centre.create": "WorkCentres.create",
          "work-centres.work-centre.get": "WorkCentres.get",
          "work-centres.work-centre.list": "WorkCentres.find",
          "work-centres.work-centre.restore": "WorkCentres.restore",
          "work-centres.work-centre.update": "WorkCentres.update",
          "work-orders.work-order.cancel": "WorkOrders.cancel",
          "work-orders.work-order.close": "WorkOrders.close",
          "work-orders.work-order.complete": "WorkOrders.complete",
          "work-orders.work-order.consume": "WorkOrders.consume",
          "work-orders.work-order.cost": "WorkOrders.cost",
          "work-orders.work-order.create": "WorkOrders.create",
          "work-orders.work-order.get": "WorkOrders.get",
          "work-orders.work-order.list": "WorkOrders.find",
          "work-orders.work-order.produce": "WorkOrders.produce",
          "work-orders.work-order.release": "WorkOrders.release",
          "work-orders.work-order.report": "WorkOrders.report",
          "work-orders.work-order.update": "WorkOrders.update",
        }
      `);
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn(user("lee"));
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );
});
