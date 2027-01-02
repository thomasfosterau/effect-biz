/** The tables of manufacturing, declared once. */

import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
import * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrderCost from "@thomasfosterau/effect-biz/manufacturing/WorkOrderCost";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { lower } from "@thomasfosterau/effect-orm/Functions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = BillOfMaterials.BillOfMaterials;

const { fields: routingFields } = Routing.Routing;
const { fields: centreFields } = WorkCentre.WorkCentre;
const { fields: orderFields } = WorkOrder.WorkOrder;

const declareBills = (declare: Tables.Declare) => {
  const day = () => declare.text(CalendarDate.CalendarDate).nullable();
  const boms = declare.entity("manufacturing_boms", BillOfMaterials.BillOfMaterialsId, {
    companyId: declare.id(fields.companyId),
    variantId: declare.id(fields.variantId),
    productId: declare.id(fields.productId),
    revision: declare.integer(BillOfMaterials.Revision),
    status: declare.text(BillOfMaterials.Status),
    quantity: declare.json(fields.quantity),
    isPhantom: declare.boolean(),
    components: declare.json(fields.components),
    byProducts: declare.json(fields.byProducts),
    note: declare.text(BillOfMaterials.Text).nullable(),
    validFrom: day(),
    validUntil: day(),
    extensions: declare.json(fields.extensions),
  });
  // Every variant that a bill may use, for where a variant is used.
  const uses = declare.table("manufacturing_bom_uses", {
    tenantId: declare.id(Tenancy.TenantId),
    bomId: declare.id(BillOfMaterials.BillOfMaterialsId),
    variantId: declare.id(fields.variantId),
  });
  return {
    boms,
    uses,
    indexes: [
      ...declare.findIndexes(boms, { variantId: "id", productId: "id", status: "text" }),
      declare.index(
        boms,
        "revision_key",
        [boms.tenantId, boms.companyId, boms.variantId, boms.revision],
        { unique: true },
      ),
      ...declare.extensionIndexes(boms, boms.extensions),
      declare.index(uses, "bom_idx", [uses.tenantId, uses.bomId]),
      declare.index(uses, "variant_idx", [uses.tenantId, uses.variantId]),
    ],
  };
};

const declareRoutings = (declare: Tables.Declare) => {
  const day = () => declare.text(CalendarDate.CalendarDate).nullable();
  const workCentres = declare.entity("manufacturing_work_centres", WorkCentre.WorkCentreId, {
    companyId: declare.id(Tenancy.CompanyId),
    code: declare.text(WorkCentre.Code),
    name: declare.text(centreFields.name),
    hoursPerDay: declare.decimal(),
    stations: declare.integer(centreFields.stations),
    efficiency: declare.json(WorkCentre.Efficiency),
    subdivision: declare.text(Schema.String).nullable(),
    rates: declare.json(WorkCentre.Rates),
    extensions: declare.json(centreFields.extensions),
  });
  const routings = declare.entity("manufacturing_routings", Routing.RoutingId, {
    companyId: declare.id(routingFields.companyId),
    variantId: declare.id(routingFields.variantId),
    productId: declare.id(routingFields.productId),
    revision: declare.integer(routingFields.revision),
    status: declare.text(routingFields.status),
    quantity: declare.json(routingFields.quantity),
    operations: declare.json(routingFields.operations),
    note: declare.text(BillOfMaterials.Text).nullable(),
    validFrom: day(),
    validUntil: day(),
    extensions: declare.json(routingFields.extensions),
  });
  // Every work centre that a routing uses, for what is done at one.
  const routingCentres = declare.table("manufacturing_routing_centres", {
    tenantId: declare.id(Tenancy.TenantId),
    routingId: declare.id(Routing.RoutingId),
    workCentreId: declare.id(WorkCentre.WorkCentreId),
  });
  return {
    workCentres,
    routings,
    routingCentres,
    indexes: [
      ...declare.findIndexes(workCentres, { name: "text" }),
      declare.index(
        workCentres,
        "code_key",
        [workCentres.tenantId, workCentres.companyId, lower(workCentres.code)],
        { unique: true },
      ),
      ...declare.extensionIndexes(workCentres, workCentres.extensions),
      ...declare.findIndexes(routings, { variantId: "id", productId: "id", status: "text" }),
      declare.index(
        routings,
        "revision_key",
        [routings.tenantId, routings.companyId, routings.variantId, routings.revision],
        { unique: true },
      ),
      ...declare.extensionIndexes(routings, routings.extensions),
      declare.index(routingCentres, "routing_idx", [
        routingCentres.tenantId,
        routingCentres.routingId,
      ]),
      declare.index(routingCentres, "work_centre_idx", [
        routingCentres.tenantId,
        routingCentres.workCentreId,
      ]),
    ],
  };
};

const mark = (declare: Tables.Declare) => declare.json(StockRecord.Mark).nullable();

/** What is kept of the work that was done for an order. */
const declareWork = (declare: Tables.Declare) => ({
  progress: declare.json(WorkOrder.Progress).nullable(),
  completed: mark(declare),
});

/** What is kept of an order once what it cost is settled. */
const declareClosing = (declare: Tables.Declare) => ({
  ...declareWork(declare),
  closed: mark(declare),
});

const declareCosts = (declare: Tables.Declare) => {
  const costs = declare.entity("manufacturing_work_order_costs", WorkOrderCost.WorkOrderCostId, {
    companyId: declare.id(Tenancy.CompanyId),
    workOrderId: declare.id(WorkOrder.WorkOrderId),
    kind: declare.text(WorkOrderCost.Kind),
    lines: declare.json(WorkOrderCost.WorkOrderCost.fields.lines),
  });
  return { costs, indexes: declare.findIndexes(costs, { workOrderId: "id" }) };
};

const declareWorkOrders = <Added extends object>(declare: Tables.Declare, added: Added) => {
  const workOrders = declare.entity("manufacturing_work_orders", WorkOrder.WorkOrderId, {
    companyId: declare.id(orderFields.companyId),
    number: declare.text(orderFields.number),
    variantId: declare.id(orderFields.variantId),
    productId: declare.id(orderFields.productId),
    quantity: declare.json(orderFields.quantity),
    warehouseId: declare.id(orderFields.warehouseId),
    status: declare.text(orderFields.status),
    origin: declare.json(WorkOrder.Origin).nullable(),
    startsOn: declare.text(CalendarDate.CalendarDate),
    dueOn: declare.text(CalendarDate.CalendarDate),
    billOfMaterialsId: declare.id(BillOfMaterials.BillOfMaterialsId).nullable(),
    routingId: declare.id(Routing.RoutingId).nullable(),
    choices: declare.json(orderFields.choices),
    plan: declare.json(WorkOrder.Plan).nullable(),
    note: declare.text(BillOfMaterials.Text).nullable(),
    released: mark(declare),
    cancelled: mark(declare),
    extensions: declare.json(orderFields.extensions),
    ...added,
  });
  return {
    workOrders,
    indexes: [
      ...declare.findIndexes(workOrders, {
        status: "text",
        variantId: "id",
        startsOn: "text",
        dueOn: "text",
      }),
      declare.index(
        workOrders,
        "number_key",
        [workOrders.tenantId, workOrders.companyId, workOrders.number],
        { unique: true },
      ),
      ...declare.extensionIndexes(workOrders, workOrders.extensions),
    ],
  };
};

/** What the first version declares, which never changes. */
const first = Tables.make((declare) => {
  const { boms, uses, indexes } = declareBills(declare);
  return [boms, uses, ...indexes];
});

const second = Tables.make((declare) => {
  const { workCentres, routings, routingCentres, indexes } = declareRoutings(declare);
  return [workCentres, routings, routingCentres, ...indexes];
});

const third = Tables.make((declare) => {
  const { workOrders, indexes } = declareWorkOrders(declare, {});
  return [workOrders, ...indexes];
});

const fourth = Tables.make((declare) => {
  const { workOrders, indexes } = declareWorkOrders(declare, declareWork(declare));
  return [workOrders, ...indexes];
});

const fifth = Tables.make((declare) => {
  const { workOrders, indexes } = declareWorkOrders(declare, declareClosing(declare));
  const { costs, indexes: costIndexes } = declareCosts(declare);
  return [workOrders, costs, ...indexes, ...costIndexes];
});

const upToSecond = Effect.zipWith(first, second, (before, added) => [...before, ...added]);

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const { boms, uses } = declareBills(declare);
  const { workCentres, routings, routingCentres } = declareRoutings(declare);
  const { workOrders } = declareWorkOrders(declare, declareClosing(declare));
  const { costs } = declareCosts(declare);
  return { boms, uses, workCentres, routings, routingCentres, workOrders, costs };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "manufacturing",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_manufacturing", declared: first },
    { id: "0002_create_routings", declared: upToSecond },
    {
      id: "0003_create_work_orders",
      declared: Effect.zipWith(upToSecond, third, (before, added) => [...before, ...added]),
    },
    {
      id: "0004_add_work_done",
      declared: Effect.zipWith(upToSecond, fourth, (before, added) => [...before, ...added]),
    },
    {
      id: "0005_create_work_order_costs",
      declared: Effect.zipWith(upToSecond, fifth, (before, added) => [...before, ...added]),
    },
  ],
});
