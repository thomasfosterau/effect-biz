/**
 * Bills of materials, routings, work centres, work orders and planning runs over
 * JSON:API.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link handlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as BillOfMaterials from "./BillOfMaterials.js";
import type * as BillsOfMaterials from "./BillsOfMaterials.js";
import * as Explosion from "./Explosion.js";
import * as LeadTime from "./LeadTime.js";
import * as Forecast from "./Forecast.js";
import type * as Forecasts from "./Forecasts.js";
import * as LotSize from "./LotSize.js";
import type * as LotSizes from "./LotSizes.js";
import type * as Planning from "./Planning.js";
import * as PlanningRun from "./PlanningRun.js";
import * as RolledUpCost from "./RolledUpCost.js";
import * as Routing from "./Routing.js";
import type * as Routings from "./Routings.js";
import * as WorkCentre from "./WorkCentre.js";
import type * as WorkCentres from "./WorkCentres.js";
import * as WorkLoad from "./WorkLoad.js";
import * as WorkOrder from "./WorkOrder.js";
import * as WorkOrderCost from "./WorkOrderCost.js";
import type * as WorkOrders from "./WorkOrders.js";
import * as Internal from "./internal/api.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields } = BillOfMaterials.BillOfMaterials;

const BillResource = Resource.make("bills-of-materials", {
  id: BillOfMaterials.BillOfMaterialsId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    companyId: fields.companyId.pipe(equality),
    variantId: fields.variantId.pipe(equality),
    productId: fields.productId.pipe(equality),
    status: fields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const billOf = (each: BillOfMaterials.BillOfMaterials) => ({
  type: "bills-of-materials" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

/** The answer of every command: one schema for them all keeps the OpenAPI document small. */
const BillDocument = [
  MediaType.asJsonApi(
    BillResource.document().annotate({ identifier: "BillOfMaterialsDocument" }),
    200,
  ),
] as const;

/** The payload that changes a resource at a version. */
const updatePayload = <const Type extends string, Id extends Schema.Top, Input extends Schema.Top>(
  type: Type,
  id: Id,
  attributes: Input,
) =>
  Schema.Struct({
    data: Schema.Struct({
      type: Schema.Literal(type),
      id,
      attributes,
      meta: JsonApi.VersionPayload.fields.meta,
    }),
  });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

const billsQuery = JsonApiQuery.schema(BillResource, {
  filter: true,
  sort: ["revision"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
    componentVariantId: Schema.optionalKey(fields.variantId),
  },
});

/** What a question about the company's bills is refused with. */
const questionErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.BusinessRuleViolation,
] as const;

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `BillsOfMaterials`. */
export const BillGroup = Group.make("manufacturing")
  .add(
    Endpoint.create(BillResource, {
      identifier: "bill-of-materials.create",
      payload: JsonApi.createPayload("bills-of-materials", BillOfMaterials.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(BillResource, {
      identifier: "bill-of-materials.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(BillResource, {
      identifier: "bill-of-materials.list",
      query: billsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(BillResource, {
      identifier: "bill-of-materials.update",
      payload: updatePayload(
        "bills-of-materials",
        BillOfMaterials.BillOfMaterialsId,
        BillOfMaterials.UpdateInput,
      ),
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.revise", {
      path: "/bills-of-materials/:id/revise",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.activate", {
      path: "/bills-of-materials/:id/activate",
      payload: JsonApi.actionPayload({ ...BillOfMaterials.ActivateInput.fields, version }),
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.retire", {
      path: "/bills-of-materials/:id/retire",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.archive", {
      path: "/bills-of-materials/:id/archive",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.restore", {
      path: "/bills-of-materials/:id/restore",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(BillResource, "bill-of-materials.explode", {
      path: "/bills-of-materials/explode",
      payload: JsonApi.actionPayload(Explosion.ExplodeInput.fields),
      success: JsonApi.actionPayload(Explosion.Explosion.fields),
      error: questionErrors,
    }),
    Endpoint.collectionAction(BillResource, "bill-of-materials.where-used", {
      path: "/bills-of-materials/where-used",
      payload: JsonApi.actionPayload(Explosion.WhereUsedInput.fields),
      success: JsonApi.actionPayload(Explosion.WhereUsed.fields),
      error: questionErrors,
    }),
    Endpoint.collectionAction(BillResource, "bill-of-materials.roll-up-cost", {
      path: "/bills-of-materials/roll-up-cost",
      payload: JsonApi.actionPayload(Explosion.CostInput.fields),
      success: JsonApi.actionPayload(RolledUpCost.RolledUpCost.fields),
      error: questionErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const billDocument = Effect.map((bill: BillOfMaterials.BillOfMaterials) =>
  Handlers.data(billOf(bill)),
);

/**
 * The handlers of {@link BillGroup}, over `BillsOfMaterials`. The host
 * implements the group in its own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as ManufacturingHttpApi from "@thomasfosterau/effect-biz/manufacturing/HttpApi";
 *
 * // The host's API: its other groups, then this one.
 * const HostApi = HttpApi.make("host").add(ManufacturingHttpApi.BillGroup);
 *
 * // Give it the service with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const ManufacturingLive = HttpApiBuilder.group(HostApi, "manufacturing", (handlers) =>
 *   handlers.handleAll(ManufacturingHttpApi.handlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/bills-of-materials/{id}/retire"]?.post?.operationId); // "manufacturing.bill-of-materials.retire"
 * ```
 */
export const handlers: JsonApi.HandlersOf<
  typeof BillGroup,
  BillsOfMaterials.BillsOfMaterials | Api.CallerServices
> = {
  "bill-of-materials.create": ({ payload }) =>
    Internal.withBills((bills) => bills.create(payload.data.attributes)).pipe(billDocument),
  "bill-of-materials.get": ({ params }) =>
    Internal.withBills((bills) => bills.get(params.id)).pipe(billDocument),
  "bill-of-materials.list": ({ query }) =>
    Effect.gen(function* () {
      const { componentVariantId } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListBills, query);
      const page = yield* Internal.findBills({
        ...request,
        ...(componentVariantId !== undefined && { componentVariantIds: [componentVariantId] }),
      });

      return JsonApi.collectionOf(
        page,
        billOf,
        "/bills-of-materials",
        JsonApiQuery.canonicalPairs(billsQuery)(query),
      );
    }),
  "bill-of-materials.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withBills((bills) => bills.update(params.id, data.attributes, data.meta.version)),
    ).pipe(billDocument),
  "bill-of-materials.revise": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.revise(params.id, meta.version)).pipe(billDocument),
  "bill-of-materials.activate": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) =>
      bills.activate(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(billDocument),
  "bill-of-materials.retire": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.retire(params.id, meta.version)).pipe(billDocument),
  "bill-of-materials.archive": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.archive(params.id, meta.version)).pipe(billDocument),
  "bill-of-materials.restore": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.restore(params.id, meta.version)).pipe(billDocument),
  "bill-of-materials.explode": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withBills((bills) => bills.explode(meta)),
      (explosion) => ({ meta: explosion }),
    ),
  "bill-of-materials.where-used": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withBills((bills) => bills.whereUsed(meta)),
      (uses) => ({ meta: uses }),
    ),
  "bill-of-materials.roll-up-cost": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withBills((bills) => bills.rollUpCost(meta)),
      (cost) => ({ meta: cost }),
    ),
};

const { fields: routingFields } = Routing.Routing;

const RoutingResource = Resource.make("routings", {
  id: Routing.RoutingId,
  attributes: {
    ...Struct.omit(routingFields, ["id", "audit"]),
    companyId: routingFields.companyId.pipe(equality),
    variantId: routingFields.variantId.pipe(equality),
    productId: routingFields.productId.pipe(equality),
    status: routingFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const routingOf = (each: Routing.Routing) => ({
  type: "routings" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const RoutingDocument = [
  MediaType.asJsonApi(RoutingResource.document().annotate({ identifier: "RoutingDocument" }), 200),
] as const;

const routingsQuery = JsonApiQuery.schema(RoutingResource, {
  filter: true,
  sort: ["revision"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
    workCentreId: Schema.optionalKey(WorkCentre.WorkCentreId),
  },
});

/** Every command and query of `Routings`. */
export const RoutingGroup = Group.make("routings")
  .add(
    Endpoint.create(RoutingResource, {
      identifier: "routing.create",
      payload: JsonApi.createPayload("routings", Routing.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(RoutingResource, { identifier: "routing.get", error: JsonApi.NotFound }),
    Endpoint.list(RoutingResource, {
      identifier: "routing.list",
      query: routingsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(RoutingResource, {
      identifier: "routing.update",
      payload: updatePayload("routings", Routing.RoutingId, Routing.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(RoutingResource, "routing.revise", {
      path: "/routings/:id/revise",
      payload: JsonApi.VersionPayload,
      success: RoutingDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RoutingResource, "routing.activate", {
      path: "/routings/:id/activate",
      payload: JsonApi.actionPayload({ ...BillOfMaterials.ActivateInput.fields, version }),
      success: RoutingDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RoutingResource, "routing.retire", {
      path: "/routings/:id/retire",
      payload: JsonApi.VersionPayload,
      success: RoutingDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RoutingResource, "routing.archive", {
      path: "/routings/:id/archive",
      payload: JsonApi.VersionPayload,
      success: RoutingDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RoutingResource, "routing.restore", {
      path: "/routings/:id/restore",
      payload: JsonApi.VersionPayload,
      success: RoutingDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(RoutingResource, "routing.lead-time", {
      path: "/routings/lead-time",
      payload: Schema.Struct({ meta: LeadTime.Job }),
      success: JsonApi.actionPayload(LeadTime.LeadTime.fields),
      error: questionErrors,
    }),
    Endpoint.collectionAction(RoutingResource, "routing.load", {
      path: "/routings/load",
      payload: Schema.Struct({ meta: WorkLoad.LoadInput }),
      success: JsonApi.actionPayload(WorkLoad.WorkLoad.fields),
      error: questionErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const { fields: centreFields } = WorkCentre.WorkCentre;

const WorkCentreResource = Resource.make("work-centres", {
  id: WorkCentre.WorkCentreId,
  attributes: {
    ...Struct.omit(centreFields, ["id", "audit"]),
    companyId: centreFields.companyId.pipe(equality),
    code: centreFields.code.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const workCentreOf = (each: WorkCentre.WorkCentre) => ({
  type: "work-centres" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const WorkCentreDocument = [
  MediaType.asJsonApi(
    WorkCentreResource.document().annotate({ identifier: "WorkCentreDocument" }),
    200,
  ),
] as const;

const workCentresQuery = JsonApiQuery.schema(WorkCentreResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: JsonApi.listParameters,
});

/** Every command and query of `WorkCentres`. */
export const WorkCentreGroup = Group.make("work-centres")
  .add(
    Endpoint.create(WorkCentreResource, {
      identifier: "work-centre.create",
      payload: JsonApi.createPayload("work-centres", WorkCentre.CreateInput),
      idempotency: true,
      error: [...ruleErrors, JsonApi.AlreadyExists] as const,
    }),
    Endpoint.get(WorkCentreResource, { identifier: "work-centre.get", error: JsonApi.NotFound }),
    Endpoint.list(WorkCentreResource, {
      identifier: "work-centre.list",
      query: workCentresQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(WorkCentreResource, {
      identifier: "work-centre.update",
      payload: updatePayload("work-centres", WorkCentre.WorkCentreId, WorkCentre.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(WorkCentreResource, "work-centre.archive", {
      path: "/work-centres/:id/archive",
      payload: JsonApi.VersionPayload,
      success: WorkCentreDocument,
      error: ruleErrors,
    }),
    Endpoint.action(WorkCentreResource, "work-centre.restore", {
      path: "/work-centres/:id/restore",
      payload: JsonApi.VersionPayload,
      success: WorkCentreDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const routingDocument = Effect.map((each: Routing.Routing) => Handlers.data(routingOf(each)));

/** The handlers of {@link RoutingGroup}. */
export const routingHandlers: JsonApi.HandlersOf<
  typeof RoutingGroup,
  Routings.Routings | Api.CallerServices
> = {
  "routing.create": ({ payload }) =>
    Internal.withRoutings((routings) => routings.create(payload.data.attributes)).pipe(
      routingDocument,
    ),
  "routing.get": ({ params }) =>
    Internal.withRoutings((routings) => routings.get(params.id)).pipe(routingDocument),
  "routing.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListRoutings, query);
      const page = yield* Internal.findRoutings({
        ...request,
        ...(query.workCentreId !== undefined && { workCentreIds: [query.workCentreId] }),
      });

      return JsonApi.collectionOf(
        page,
        routingOf,
        "/routings",
        JsonApiQuery.canonicalPairs(routingsQuery)(query),
      );
    }),
  "routing.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withRoutings((routings) =>
        routings.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(routingDocument),
  "routing.revise": ({ params, payload: { meta } }) =>
    Internal.withRoutings((routings) => routings.revise(params.id, meta.version)).pipe(
      routingDocument,
    ),
  "routing.activate": ({ params, payload: { meta } }) =>
    Internal.withRoutings((routings) =>
      routings.activate(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(routingDocument),
  "routing.retire": ({ params, payload: { meta } }) =>
    Internal.withRoutings((routings) => routings.retire(params.id, meta.version)).pipe(
      routingDocument,
    ),
  "routing.archive": ({ params, payload: { meta } }) =>
    Internal.withRoutings((routings) => routings.archive(params.id, meta.version)).pipe(
      routingDocument,
    ),
  "routing.restore": ({ params, payload: { meta } }) =>
    Internal.withRoutings((routings) => routings.restore(params.id, meta.version)).pipe(
      routingDocument,
    ),
  "routing.lead-time": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withRoutings((routings) => routings.leadTime(meta)),
      (time) => ({ meta: time }),
    ),
  "routing.load": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withRoutings((routings) => routings.load(meta)),
      (load) => ({ meta: load }),
    ),
};

const workCentreDocument = Effect.map((each: WorkCentre.WorkCentre) =>
  Handlers.data(workCentreOf(each)),
);

/** The handlers of {@link WorkCentreGroup}. */
export const workCentreHandlers: JsonApi.HandlersOf<
  typeof WorkCentreGroup,
  WorkCentres.WorkCentres | Api.CallerServices
> = {
  "work-centre.create": ({ payload }) =>
    Internal.withWorkCentres((centres) => centres.create(payload.data.attributes)).pipe(
      workCentreDocument,
    ),
  "work-centre.get": ({ params }) =>
    Internal.withWorkCentres((centres) => centres.get(params.id)).pipe(workCentreDocument),
  "work-centre.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListWorkCentres, query);
      const page = yield* Internal.findWorkCentres(request);

      return JsonApi.collectionOf(
        page,
        workCentreOf,
        "/work-centres",
        JsonApiQuery.canonicalPairs(workCentresQuery)(query),
      );
    }),
  "work-centre.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withWorkCentres((centres) =>
        centres.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(workCentreDocument),
  "work-centre.archive": ({ params, payload: { meta } }) =>
    Internal.withWorkCentres((centres) => centres.archive(params.id, meta.version)).pipe(
      workCentreDocument,
    ),
  "work-centre.restore": ({ params, payload: { meta } }) =>
    Internal.withWorkCentres((centres) => centres.restore(params.id, meta.version)).pipe(
      workCentreDocument,
    ),
};

const { fields: orderFields } = WorkOrder.WorkOrder;

const WorkOrderResource = Resource.make("work-orders", {
  id: WorkOrder.WorkOrderId,
  attributes: {
    ...Struct.omit(orderFields, ["id", "audit"]),
    companyId: orderFields.companyId.pipe(equality),
    number: orderFields.number.pipe(equality),
    status: orderFields.status.pipe(equality),
    variantId: orderFields.variantId.pipe(equality),
    productId: orderFields.productId.pipe(equality),
    warehouseId: orderFields.warehouseId.pipe(equality),
    startsOn: orderFields.startsOn.pipe(range),
    dueOn: orderFields.dueOn.pipe(range),
  },
  meta: JsonApi.Meta,
});

const workOrderOf = (each: WorkOrder.WorkOrder) => ({
  type: "work-orders" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const WorkOrderDocument = [
  MediaType.asJsonApi(
    WorkOrderResource.document().annotate({ identifier: "WorkOrderDocument" }),
    200,
  ),
] as const;

const workOrdersQuery = JsonApiQuery.schema(WorkOrderResource, {
  filter: true,
  sort: ["number", "startsOn", "dueOn"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
    originId: Schema.optionalKey(Schema.NonEmptyString),
  },
});

/** Every command and query of `WorkOrders`. */
export const WorkOrderGroup = Group.make("work-orders")
  .add(
    Endpoint.create(WorkOrderResource, {
      identifier: "work-order.create",
      payload: JsonApi.createPayload("work-orders", WorkOrder.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(WorkOrderResource, { identifier: "work-order.get", error: JsonApi.NotFound }),
    Endpoint.list(WorkOrderResource, {
      identifier: "work-order.list",
      query: workOrdersQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(WorkOrderResource, {
      identifier: "work-order.update",
      payload: updatePayload("work-orders", WorkOrder.WorkOrderId, WorkOrder.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(WorkOrderResource, "work-order.release", {
      path: "/work-orders/:id/release",
      payload: JsonApi.VersionPayload,
      success: WorkOrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(WorkOrderResource, "work-order.consume", {
      path: "/work-orders/:id/consume",
      payload: JsonApi.actionPayload({ ...WorkOrder.ConsumeInput.fields, version }),
      success: WorkOrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(WorkOrderResource, "work-order.report", {
      path: "/work-orders/:id/report",
      payload: JsonApi.actionPayload({ ...WorkOrder.ReportInput.fields, version }),
      success: WorkOrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(WorkOrderResource, "work-order.produce", {
      path: "/work-orders/:id/produce",
      payload: JsonApi.actionPayload({ ...WorkOrder.ProduceInput.fields, version }),
      success: WorkOrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(WorkOrderResource, "work-order.complete", {
      path: "/work-orders/:id/complete",
      payload: JsonApi.VersionPayload,
      success: WorkOrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(WorkOrderResource, "work-order.cost", {
      path: "/work-orders/:id/cost",
      success: JsonApi.actionPayload(WorkOrderCost.Report.fields),
      error: ruleErrors,
    }),
    Endpoint.action(WorkOrderResource, "work-order.close", {
      path: "/work-orders/:id/close",
      payload: JsonApi.VersionPayload,
      success: WorkOrderDocument,
      error: ruleErrors,
    }),
    Endpoint.action(WorkOrderResource, "work-order.cancel", {
      path: "/work-orders/:id/cancel",
      payload: JsonApi.actionPayload({
        reason: Schema.optionalKey(BillOfMaterials.Text),
        version,
      }),
      success: WorkOrderDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const workOrderDocument = Effect.map((each: WorkOrder.WorkOrder) =>
  Handlers.data(workOrderOf(each)),
);

/** The handlers of {@link WorkOrderGroup}. */
export const workOrderHandlers: JsonApi.HandlersOf<
  typeof WorkOrderGroup,
  WorkOrders.WorkOrders | Api.CallerServices
> = {
  "work-order.create": ({ payload }) =>
    Internal.withWorkOrders((orders) => orders.create(payload.data.attributes)).pipe(
      workOrderDocument,
    ),
  "work-order.get": ({ params }) =>
    Internal.withWorkOrders((orders) => orders.get(params.id)).pipe(workOrderDocument),
  "work-order.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListWorkOrders, query);
      const page = yield* Internal.findWorkOrders({
        ...request,
        ...(query.originId !== undefined && { originIds: [query.originId] }),
      });

      return JsonApi.collectionOf(
        page,
        workOrderOf,
        "/work-orders",
        JsonApiQuery.canonicalPairs(workOrdersQuery)(query),
      );
    }),
  "work-order.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withWorkOrders((orders) =>
        orders.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(workOrderDocument),
  "work-order.release": ({ params, payload: { meta } }) =>
    Internal.withWorkOrders((orders) => orders.release(params.id, meta.version)).pipe(
      workOrderDocument,
    ),
  "work-order.consume": ({ params, payload }) =>
    Internal.withWorkOrders((orders) => {
      const { version: at, ...input } = payload.meta;
      return orders.consume(params.id, input, at);
    }).pipe(workOrderDocument),
  "work-order.report": ({ params, payload }) =>
    Internal.withWorkOrders((orders) => {
      const { version: at, ...input } = payload.meta;
      return orders.report(params.id, input, at);
    }).pipe(workOrderDocument),
  "work-order.produce": ({ params, payload }) =>
    Internal.withWorkOrders((orders) => {
      const { version: at, ...input } = payload.meta;
      return orders.produce(params.id, input, at);
    }).pipe(workOrderDocument),
  "work-order.complete": ({ params, payload: { meta } }) =>
    Internal.withWorkOrders((orders) => orders.complete(params.id, meta.version)).pipe(
      workOrderDocument,
    ),
  "work-order.cost": ({ params }) =>
    Effect.map(
      Internal.withWorkOrders((orders) => orders.cost(params.id)),
      (meta) => ({ meta }),
    ),
  "work-order.close": ({ params, payload: { meta } }) =>
    Internal.withWorkOrders((orders) => orders.close(params.id, meta.version)).pipe(
      workOrderDocument,
    ),
  "work-order.cancel": ({ params, payload: { meta } }) =>
    Internal.withWorkOrders((orders) => orders.cancel(params.id, meta.reason, meta.version)).pipe(
      workOrderDocument,
    ),
};

const { fields: runFields } = PlanningRun.PlanningRun;

const PlanningRunResource = Resource.make("planning-runs", {
  id: PlanningRun.PlanningRunId,
  attributes: {
    ...Struct.omit(runFields, ["id", "audit"]),
    companyId: runFields.companyId.pipe(equality),
    warehouseId: runFields.warehouseId.pipe(equality),
    on: runFields.on.pipe(range),
  },
  meta: JsonApi.Meta,
});

const PlanningRunDocument = [
  MediaType.asJsonApi(
    PlanningRunResource.document().annotate({ identifier: "PlanningRunDocument" }),
    200,
  ),
] as const;

const planningRunOf = (each: PlanningRun.PlanningRun) => ({
  type: "planning-runs" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const planningRunsQuery = JsonApiQuery.schema(PlanningRunResource, {
  filter: true,
  sort: ["on"],
  page: JsonApi.page,
  parameters: JsonApi.listParameters,
});

const { fields: lineFields } = PlanningRun.PlanLine;

const PlanLineResource = Resource.make("plan-lines", {
  id: PlanningRun.PlanLineId,
  attributes: {
    ...Struct.omit(lineFields, ["id", "audit"]),
    kind: lineFields.kind.pipe(equality),
    variantId: lineFields.variantId.pipe(equality),
    productId: lineFields.productId.pipe(equality),
    isLate: lineFields.isLate.pipe(equality),
    actBy: lineFields.actBy.pipe(range),
  },
  meta: JsonApi.Meta,
});

const planLineOf = (each: PlanningRun.PlanLine) => ({
  type: "plan-lines" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const planLinesQuery = JsonApiQuery.schema(PlanLineResource, {
  filter: true,
  sort: ["actBy"],
  page: JsonApi.page,
  parameters: JsonApi.listParameters,
});

/** Every command and query of `Planning`. */
export const PlanningGroup = Group.make("planning-runs")
  .add(
    Endpoint.create(PlanningRunResource, {
      identifier: "planning-run.run",
      payload: JsonApi.createPayload("planning-runs", PlanningRun.RunInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.action(PlanningRunResource, "planning-run.apply", {
      path: "/planning-runs/:id/apply",
      payload: JsonApi.actionPayload({}),
      success: PlanningRunDocument,
      error: ruleErrors,
    }),
    Endpoint.get(PlanningRunResource, { identifier: "planning-run.get", error: JsonApi.NotFound }),
    Endpoint.list(PlanningRunResource, {
      identifier: "planning-run.list",
      query: planningRunsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.list(PlanLineResource, {
      identifier: "plan-line.list",
      path: "/planning-runs/:id/lines",
      params: { id: PlanningRun.PlanningRunId },
      query: planLinesQuery,
      error: [JsonApi.NotFound, JsonApi.InvalidQuery] as const,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const planningRunDocument = Effect.map((each: PlanningRun.PlanningRun) =>
  Handlers.data(planningRunOf(each)),
);

/** The handlers of {@link PlanningGroup}. */
export const planningHandlers: JsonApi.HandlersOf<
  typeof PlanningGroup,
  Planning.Planning | Api.CallerServices
> = {
  "planning-run.run": ({ payload }) =>
    Internal.withPlanning((planning) => planning.run(payload.data.attributes)).pipe(
      planningRunDocument,
    ),
  "planning-run.apply": ({ params }) =>
    Internal.withPlanning((planning) => planning.apply(params.id)).pipe(planningRunDocument),
  "planning-run.get": ({ params }) =>
    Internal.withPlanning((planning) => planning.get(params.id)).pipe(planningRunDocument),
  "planning-run.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPlanningRuns, query);
      const page = yield* Internal.findPlanningRuns(request);

      return JsonApi.collectionOf(
        page,
        planningRunOf,
        "/planning-runs",
        JsonApiQuery.canonicalPairs(planningRunsQuery)(query),
      );
    }),
  "plan-line.list": ({ params, query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPlanLines, query);
      const page = yield* Internal.findPlanLines({ ...request, id: params.id });

      return JsonApi.collectionOf(
        page,
        planLineOf,
        `/planning-runs/${params.id}/lines`,
        JsonApiQuery.canonicalPairs(planLinesQuery)(query),
      );
    }),
};

const { fields: forecastFields } = Forecast.Forecast;

const ForecastResource = Resource.make("forecasts", {
  id: Forecast.ForecastId,
  attributes: {
    ...Struct.omit(forecastFields, ["id", "audit"]),
    companyId: forecastFields.companyId.pipe(equality),
    warehouseId: forecastFields.warehouseId.pipe(equality),
    variantId: forecastFields.variantId.pipe(equality),
    productId: forecastFields.productId.pipe(equality),
    from: forecastFields.from.pipe(range),
    until: forecastFields.until.pipe(range),
  },
  meta: JsonApi.Meta,
});

const forecastOf = (each: Forecast.Forecast) => ({
  type: "forecasts" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const ForecastDocument = [
  MediaType.asJsonApi(
    ForecastResource.document().annotate({ identifier: "ForecastDocument" }),
    200,
  ),
] as const;

const forecastsQuery = JsonApiQuery.schema(ForecastResource, {
  filter: true,
  sort: ["from", "until"],
  page: JsonApi.page,
  parameters: JsonApi.listParameters,
});

/** Every command and query of `Forecasts`. */
export const ForecastGroup = Group.make("forecasts")
  .add(
    Endpoint.create(ForecastResource, {
      identifier: "forecast.create",
      payload: JsonApi.createPayload("forecasts", Forecast.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(ForecastResource, { identifier: "forecast.get", error: JsonApi.NotFound }),
    Endpoint.list(ForecastResource, {
      identifier: "forecast.list",
      query: forecastsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ForecastResource, {
      identifier: "forecast.update",
      payload: updatePayload("forecasts", Forecast.ForecastId, Forecast.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(ForecastResource, "forecast.archive", {
      path: "/forecasts/:id/archive",
      payload: JsonApi.VersionPayload,
      success: ForecastDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ForecastResource, "forecast.restore", {
      path: "/forecasts/:id/restore",
      payload: JsonApi.VersionPayload,
      success: ForecastDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const forecastDocument = Effect.map((each: Forecast.Forecast) => Handlers.data(forecastOf(each)));

/** The handlers of {@link ForecastGroup}. */
export const forecastHandlers: JsonApi.HandlersOf<
  typeof ForecastGroup,
  Forecasts.Forecasts | Api.CallerServices
> = {
  "forecast.create": ({ payload }) =>
    Internal.withForecasts((forecasts) => forecasts.create(payload.data.attributes)).pipe(
      forecastDocument,
    ),
  "forecast.get": ({ params }) =>
    Internal.withForecasts((forecasts) => forecasts.get(params.id)).pipe(forecastDocument),
  "forecast.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListForecasts, query);
      const page = yield* Internal.findForecasts(request);

      return JsonApi.collectionOf(
        page,
        forecastOf,
        "/forecasts",
        JsonApiQuery.canonicalPairs(forecastsQuery)(query),
      );
    }),
  "forecast.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withForecasts((forecasts) =>
        forecasts.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(forecastDocument),
  "forecast.archive": ({ params, payload: { meta } }) =>
    Internal.withForecasts((forecasts) => forecasts.archive(params.id, meta.version)).pipe(
      forecastDocument,
    ),
  "forecast.restore": ({ params, payload: { meta } }) =>
    Internal.withForecasts((forecasts) => forecasts.restore(params.id, meta.version)).pipe(
      forecastDocument,
    ),
};

const { fields: lotSizeFields } = LotSize.LotSize;

const LotSizeResource = Resource.make("lot-sizes", {
  id: LotSize.LotSizeId,
  attributes: {
    ...Struct.omit(lotSizeFields, ["id", "audit"]),
    companyId: lotSizeFields.companyId.pipe(equality),
    warehouseId: lotSizeFields.warehouseId.pipe(equality),
    variantId: lotSizeFields.variantId.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const lotSizeOf = (each: LotSize.LotSize) => ({
  type: "lot-sizes" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const LotSizeDocument = [
  MediaType.asJsonApi(LotSizeResource.document().annotate({ identifier: "LotSizeDocument" }), 200),
] as const;

const lotSizesQuery = JsonApiQuery.schema(LotSizeResource, {
  filter: true,
  sort: [],
  page: JsonApi.page,
  parameters: JsonApi.listParameters,
});

/** Every command and query of `LotSizes`. */
export const LotSizeGroup = Group.make("lot-sizes")
  .add(
    Endpoint.create(LotSizeResource, {
      identifier: "lot-size.create",
      payload: JsonApi.createPayload("lot-sizes", LotSize.CreateInput),
      idempotency: true,
      error: [...ruleErrors, JsonApi.AlreadyExists] as const,
    }),
    Endpoint.get(LotSizeResource, { identifier: "lot-size.get", error: JsonApi.NotFound }),
    Endpoint.list(LotSizeResource, {
      identifier: "lot-size.list",
      query: lotSizesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(LotSizeResource, {
      identifier: "lot-size.update",
      payload: updatePayload("lot-sizes", LotSize.LotSizeId, LotSize.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(LotSizeResource, "lot-size.archive", {
      path: "/lot-sizes/:id/archive",
      payload: JsonApi.VersionPayload,
      success: LotSizeDocument,
      error: ruleErrors,
    }),
    Endpoint.action(LotSizeResource, "lot-size.restore", {
      path: "/lot-sizes/:id/restore",
      payload: JsonApi.VersionPayload,
      success: LotSizeDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const lotSizeDocument = Effect.map((each: LotSize.LotSize) => Handlers.data(lotSizeOf(each)));

/** The handlers of {@link LotSizeGroup}. */
export const lotSizeHandlers: JsonApi.HandlersOf<
  typeof LotSizeGroup,
  LotSizes.LotSizes | Api.CallerServices
> = {
  "lot-size.create": ({ payload }) =>
    Internal.withLotSizes((lotSizes) => lotSizes.create(payload.data.attributes)).pipe(
      lotSizeDocument,
    ),
  "lot-size.get": ({ params }) =>
    Internal.withLotSizes((lotSizes) => lotSizes.get(params.id)).pipe(lotSizeDocument),
  "lot-size.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListLotSizes, query);
      const page = yield* Internal.findLotSizes(request);

      return JsonApi.collectionOf(
        page,
        lotSizeOf,
        "/lot-sizes",
        JsonApiQuery.canonicalPairs(lotSizesQuery)(query),
      );
    }),
  "lot-size.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withLotSizes((lotSizes) =>
        lotSizes.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(lotSizeDocument),
  "lot-size.archive": ({ params, payload: { meta } }) =>
    Internal.withLotSizes((lotSizes) => lotSizes.archive(params.id, meta.version)).pipe(
      lotSizeDocument,
    ),
  "lot-size.restore": ({ params, payload: { meta } }) =>
    Internal.withLotSizes((lotSizes) => lotSizes.restore(params.id, meta.version)).pipe(
      lotSizeDocument,
    ),
};
