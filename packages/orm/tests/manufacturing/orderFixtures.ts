import * as Auth from "@thomasfosterau/effect-auth";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Array from "effect/Array";
import * as Layer from "effect/Layer";
import { inCompanyWith } from "../../../core/tests/sales/fixtures.ts";
import * as Manufacturing from "../../src/manufacturing/Manufacturing.ts";
import * as OrderProvider from "../../src/manufacturing/WorkOrders.ts";
import type { Database } from "../databases.ts";
import { numbered, servicesOver } from "../inventory/fixtures.ts";
import { storesIn } from "../inventory/sql.ts";
import { calendars, tenEach } from "./fixtures.ts";

const { eq, isType } = Auth.Policy;

/** What runs orders may ask inventory for these things and nothing else. */
const runner = Array.map(
  [
    Warehouses.actions.action("read"),
    Reservations.actions.action("request"),
    Reservations.actions.action("release"),
    Arrivals.actions.action("expect"),
  ],
  (id) =>
    Auth.Policy.permit({
      id: `orders-${id}`,
      principal: eq(Auth.System.ref(WorkOrders.NAME)),
      action: eq(Auth.Entity.ref("Action", id)),
    }),
);

/** Lee runs orders, and may do nothing with the stock. */
export const lee = Auth.Policy.permit({
  id: "lee-runs-orders",
  principal: eq(Auth.Entity.ref("User", "lee")),
  resource: isType(WorkOrder.ENTITY),
});

/** Work orders with manufacturing and inventory beneath them, kept in a database. */
export const servicesOn = <E>(
  database: Layer.Layer<Database, E>,
  policies: ReadonlyArray<Auth.Policy.DeclarativePolicy> = [...runner, lee],
) =>
  OrderProvider.layer.pipe(
    Layer.provideMerge(Manufacturing.layer),
    Layer.provide([tenEach, calendars]),
    Layer.provideMerge(
      servicesOver(
        storesIn(database, [Manufacturing.module]),
        undefined,
        [WorkOrders.actions, BillsOfMaterials.actions, Routings.actions, WorkCentres.actions],
        policies,
      ),
    ),
  );

/** Runs a case as Ana, for a new company that numbers its work orders. */
export const inCompany = inCompanyWith([...numbered, ["WO", WorkOrder.documentType]]);
