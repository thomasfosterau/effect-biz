/** The repositories of manufacturing: they check no policy or rule and record no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import { RoutingRules, Rules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
import * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrderCost from "@thomasfosterau/effect-biz/manufacturing/WorkOrderCost";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import { conditions, when } from "../../sql/internal/conditions.js";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import * as Statements from "../../Statements.js";
import { tables } from "./tables.js";

const tools = Effect.fnUntraced(function* () {
  const declared = yield* tables;
  const { uses, routingCentres } = declared;
  const db = yield* Effect.orDie(
    Client.make(Database.make("manufacturing", { uses, routingCentres })),
  );

  return { declared, db, ...(yield* conditions) };
});

const revisionFields = {
  companyId: "id",
  variantId: "id",
  productId: "id",
  status: "text",
  revision: "number",
} as const;

const makeBillStore = Effect.fnUntraced(function* () {
  const {
    declared: { boms, uses },
    db,
    sql,
    among,
  } = yield* tools();
  const usesTable = sql(Table.qualifiedName(uses));
  const bills = yield* Repository.make({
    table: boms,
    entity: Entity.make(BillOfMaterials.ENTITY, BillOfMaterials.BillOfMaterials),
    filterable: revisionFields,
    alongside: (bill, tenantId) =>
      Effect.gen(function* () {
        const cleared = sql`DELETE FROM ${usesTable} WHERE tenant_id = ${tenantId} AND bom_id = ${bill.id}`;
        const written = yield* Statements.insertAll(
          uses,
          Array.map(Rules.usedBy(bill), (variantId) => ({ tenantId, bomId: bill.id, variantId })),
          (some) => db.insert(uses).values(some),
        );

        return Array.map([cleared, ...written], (statement) => ({ statement }));
      }),
  });

  return {
    ...bills,
    find: (query: BillOfMaterials.BillOfMaterialsQuery, request: Page.Request = {}) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
        bills.findWhere(
          query,
          request,
          when(
            Option.fromUndefinedOr(query.componentVariantIds),
            (ids) =>
              sql`id IN (SELECT bom_id FROM ${usesTable} WHERE tenant_id = ${tenantId} AND ${among("variant_id", ids)})`,
          ),
        ),
      ),
  };
});

/** The stored bills of materials. */
export const billStore = makeBillStore();

const makeRoutingStore = Effect.fnUntraced(function* () {
  const {
    declared: { routings: table, routingCentres },
    db,
    sql,
    among,
  } = yield* tools();
  const centresTable = sql(Table.qualifiedName(routingCentres));
  const routings = yield* Repository.make({
    table,
    entity: Entity.make(Routing.ENTITY, Routing.Routing),
    filterable: revisionFields,
    alongside: (routing, tenantId) =>
      Effect.gen(function* () {
        const cleared = sql`DELETE FROM ${centresTable} WHERE tenant_id = ${tenantId} AND routing_id = ${routing.id}`;
        const written = yield* Statements.insertAll(
          routingCentres,
          Array.map(RoutingRules.centresOf(routing), (workCentreId) => ({
            tenantId,
            routingId: routing.id,
            workCentreId,
          })),
          (some) => db.insert(routingCentres).values(some),
        );

        return Array.map([cleared, ...written], (statement) => ({ statement }));
      }),
  });

  return {
    ...routings,
    find: (query: Routing.RoutingQuery, request: Page.Request = {}) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
        routings.findWhere(
          query,
          request,
          when(
            Option.fromUndefinedOr(query.workCentreIds),
            (ids) =>
              sql`id IN (SELECT routing_id FROM ${centresTable} WHERE tenant_id = ${tenantId} AND ${among("work_centre_id", ids)})`,
          ),
        ),
      ),
  };
});

/** The stored routings. */
export const routingStore = makeRoutingStore();

/** What the module itself also asks of its work centres. */
interface WorkCentresQuery extends Query.Query<WorkCentre.WorkCentre> {
  /** This is their code, whatever its case. */
  readonly named?: WorkCentre.Code;
}

const makeWorkCentreStore = Effect.fnUntraced(function* () {
  const {
    declared: { workCentres: table },
    sql,
  } = yield* tools();
  const centres = yield* Repository.make({
    table,
    entity: Entity.make(WorkCentre.ENTITY, WorkCentre.WorkCentre),
    filterable: { companyId: "id", code: "text", name: "text" },
    searchable: ["code", "name"],
  });

  return {
    ...centres,
    find: (query: WorkCentresQuery, request: Page.Request = {}) =>
      centres.findWhere(
        query,
        request,
        Option.toArray(
          Option.map(
            Option.fromUndefinedOr(query.named),
            (code) => sql`lower(${sql(table.code.name)}) = lower(${code})`,
          ),
        ),
      ),
  };
});

/** The stored work centres. */
export const workCentreStore = makeWorkCentreStore();

const makeWorkOrderStore = Effect.fnUntraced(function* () {
  const { workOrders: table } = yield* tables;
  const { inside } = yield* conditions;
  const orders = yield* Repository.make({
    table,
    entity: Entity.make(WorkOrder.ENTITY, WorkOrder.WorkOrder),
    filterable: {
      companyId: "id",
      number: "text",
      status: "text",
      variantId: "id",
      productId: "id",
      warehouseId: "id",
      startsOn: "text",
      dueOn: "text",
    },
    searchable: ["number"],
  });

  return {
    ...orders,
    find: (query: WorkOrder.WorkOrderQuery, request: Page.Request = {}) =>
      orders.findWhere(
        query,
        request,
        when(Option.fromUndefinedOr(query.originIds), (ids) => inside("origin", ["id"], ids)),
      ),
  };
});

/** The stored work orders. */
export const workOrderStore = makeWorkOrderStore();

/** The stored costs of work orders, which are never written again. */
export const workOrderCostStore = Effect.flatMap(tables, ({ costs }) =>
  Repository.make({
    table: costs,
    entity: Entity.make(WorkOrderCost.ENTITY, WorkOrderCost.WorkOrderCost),
    filterable: { companyId: "id", workOrderId: "id", kind: "text" },
  }),
);
