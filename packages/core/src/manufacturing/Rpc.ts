/**
 * Bills of materials, routings, work centres, work orders and planning runs over
 * `effect/rpc`: the same commands and queries as over HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as BillOfMaterials from "./BillOfMaterials.js";
import * as Explosion from "./Explosion.js";
import * as LeadTime from "./LeadTime.js";
import * as Forecast from "./Forecast.js";
import * as LotSize from "./LotSize.js";
import * as PlanningRun from "./PlanningRun.js";
import * as RolledUpCost from "./RolledUpCost.js";
import * as Routing from "./Routing.js";
import * as WorkCentre from "./WorkCentre.js";
import * as WorkLoad from "./WorkLoad.js";
import * as WorkOrder from "./WorkOrder.js";
import * as WorkOrderCost from "./WorkOrderCost.js";
import * as Internal from "./internal/api.js";

const error = Api.Errors;

const success = BillOfMaterials.BillOfMaterials;

const id = BillOfMaterials.BillOfMaterialsId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `BillsOfMaterials`. */
export const BillRpcs = RpcGroup.make(
  Rpc.make("bill-of-materials.create", { payload: BillOfMaterials.CreateInput, success, error }),
  Rpc.make("bill-of-materials.get", { payload: { id }, success, error }),
  Rpc.make("bill-of-materials.list", {
    payload: Internal.SearchBills,
    success: Api.page(success),
    error,
  }),
  Rpc.make("bill-of-materials.update", {
    payload: { id, input: BillOfMaterials.UpdateInput, version },
    success,
    error,
  }),
  Rpc.make("bill-of-materials.revise", { payload: { id, version }, success, error }),
  Rpc.make("bill-of-materials.activate", {
    payload: { id, input: BillOfMaterials.ActivateInput, version },
    success,
    error,
  }),
  Rpc.make("bill-of-materials.retire", { payload: { id, version }, success, error }),
  Rpc.make("bill-of-materials.archive", { payload: { id, version }, success, error }),
  Rpc.make("bill-of-materials.restore", { payload: { id, version }, success, error }),
  Rpc.make("bill-of-materials.explode", {
    payload: Explosion.ExplodeInput,
    success: Explosion.Explosion,
    error,
  }),
  Rpc.make("bill-of-materials.where-used", {
    payload: Explosion.WhereUsedInput,
    success: Explosion.WhereUsed,
    error,
  }),
  Rpc.make("bill-of-materials.roll-up-cost", {
    payload: Explosion.CostInput,
    success: RolledUpCost.RolledUpCost,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("manufacturing.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link BillRpcs}, over `BillsOfMaterials`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as ManufacturingRpc from "@thomasfosterau/effect-biz/manufacturing/Rpc";
 *
 * // Give it the service, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(ManufacturingRpc.BillRpcs).pipe(
 *   Layer.provide(ManufacturingRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(ManufacturingRpc.BillRpcs.requests.has("manufacturing.bill-of-materials.activate")); // true
 * ```
 */
export const layer = BillRpcs.toLayer({
  "manufacturing.bill-of-materials.create": (input) =>
    Internal.withBills((bills) => bills.create(input)),
  "manufacturing.bill-of-materials.get": (payload) =>
    Internal.withBills((bills) => bills.get(payload.id)),
  "manufacturing.bill-of-materials.list": Internal.findBills,
  "manufacturing.bill-of-materials.update": (payload) =>
    Internal.withBills((bills) => bills.update(payload.id, payload.input, payload.version)),
  "manufacturing.bill-of-materials.revise": (payload) =>
    Internal.withBills((bills) => bills.revise(payload.id, payload.version)),
  "manufacturing.bill-of-materials.activate": (payload) =>
    Internal.withBills((bills) => bills.activate(payload.id, payload.input, payload.version)),
  "manufacturing.bill-of-materials.retire": (payload) =>
    Internal.withBills((bills) => bills.retire(payload.id, payload.version)),
  "manufacturing.bill-of-materials.archive": (payload) =>
    Internal.withBills((bills) => bills.archive(payload.id, payload.version)),
  "manufacturing.bill-of-materials.restore": (payload) =>
    Internal.withBills((bills) => bills.restore(payload.id, payload.version)),
  "manufacturing.bill-of-materials.explode": (input) =>
    Internal.withBills((bills) => bills.explode(input)),
  "manufacturing.bill-of-materials.where-used": (input) =>
    Internal.withBills((bills) => bills.whereUsed(input)),
  "manufacturing.bill-of-materials.roll-up-cost": (input) =>
    Internal.withBills((bills) => bills.rollUpCost(input)),
});

/** Every command and query of `Routings`. */
export const RoutingRpcs = RpcGroup.make(
  Rpc.make("routing.create", { payload: Routing.CreateInput, success: Routing.Routing, error }),
  Rpc.make("routing.get", {
    payload: { id: Routing.RoutingId },
    success: Routing.Routing,
    error,
  }),
  Rpc.make("routing.list", {
    payload: Internal.SearchRoutings,
    success: Api.page(Routing.Routing),
    error,
  }),
  Rpc.make("routing.update", {
    payload: { id: Routing.RoutingId, input: Routing.UpdateInput, version },
    success: Routing.Routing,
    error,
  }),
  Rpc.make("routing.revise", {
    payload: { id: Routing.RoutingId, version },
    success: Routing.Routing,
    error,
  }),
  Rpc.make("routing.activate", {
    payload: { id: Routing.RoutingId, input: BillOfMaterials.ActivateInput, version },
    success: Routing.Routing,
    error,
  }),
  Rpc.make("routing.retire", {
    payload: { id: Routing.RoutingId, version },
    success: Routing.Routing,
    error,
  }),
  Rpc.make("routing.archive", {
    payload: { id: Routing.RoutingId, version },
    success: Routing.Routing,
    error,
  }),
  Rpc.make("routing.restore", {
    payload: { id: Routing.RoutingId, version },
    success: Routing.Routing,
    error,
  }),
  Rpc.make("routing.lead-time", { payload: LeadTime.Job, success: LeadTime.LeadTime, error }),
  Rpc.make("routing.load", { payload: WorkLoad.LoadInput, success: WorkLoad.WorkLoad, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("routings.")
  .middleware(Api.RpcContext);

/** The handlers of {@link RoutingRpcs}, over `Routings`. */
export const layerRoutings = RoutingRpcs.toLayer({
  "routings.routing.create": (input) => Internal.withRoutings((routings) => routings.create(input)),
  "routings.routing.get": (payload) =>
    Internal.withRoutings((routings) => routings.get(payload.id)),
  "routings.routing.list": Internal.findRoutings,
  "routings.routing.update": (payload) =>
    Internal.withRoutings((routings) =>
      routings.update(payload.id, payload.input, payload.version),
    ),
  "routings.routing.revise": (payload) =>
    Internal.withRoutings((routings) => routings.revise(payload.id, payload.version)),
  "routings.routing.activate": (payload) =>
    Internal.withRoutings((routings) =>
      routings.activate(payload.id, payload.input, payload.version),
    ),
  "routings.routing.retire": (payload) =>
    Internal.withRoutings((routings) => routings.retire(payload.id, payload.version)),
  "routings.routing.archive": (payload) =>
    Internal.withRoutings((routings) => routings.archive(payload.id, payload.version)),
  "routings.routing.restore": (payload) =>
    Internal.withRoutings((routings) => routings.restore(payload.id, payload.version)),
  "routings.routing.lead-time": (input) =>
    Internal.withRoutings((routings) => routings.leadTime(input)),
  "routings.routing.load": (input) => Internal.withRoutings((routings) => routings.load(input)),
});

/** Every command and query of `WorkCentres`. */
export const WorkCentreRpcs = RpcGroup.make(
  Rpc.make("work-centre.create", {
    payload: WorkCentre.CreateInput,
    success: WorkCentre.WorkCentre,
    error,
  }),
  Rpc.make("work-centre.get", {
    payload: { id: WorkCentre.WorkCentreId },
    success: WorkCentre.WorkCentre,
    error,
  }),
  Rpc.make("work-centre.list", {
    payload: Internal.ListWorkCentres,
    success: Api.page(WorkCentre.WorkCentre),
    error,
  }),
  Rpc.make("work-centre.update", {
    payload: { id: WorkCentre.WorkCentreId, input: WorkCentre.UpdateInput, version },
    success: WorkCentre.WorkCentre,
    error,
  }),
  Rpc.make("work-centre.archive", {
    payload: { id: WorkCentre.WorkCentreId, version },
    success: WorkCentre.WorkCentre,
    error,
  }),
  Rpc.make("work-centre.restore", {
    payload: { id: WorkCentre.WorkCentreId, version },
    success: WorkCentre.WorkCentre,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("work-centres.")
  .middleware(Api.RpcContext);

/** The handlers of {@link WorkCentreRpcs}, over `WorkCentres`. */
export const layerWorkCentres = WorkCentreRpcs.toLayer({
  "work-centres.work-centre.create": (input) =>
    Internal.withWorkCentres((centres) => centres.create(input)),
  "work-centres.work-centre.get": (payload) =>
    Internal.withWorkCentres((centres) => centres.get(payload.id)),
  "work-centres.work-centre.list": Internal.findWorkCentres,
  "work-centres.work-centre.update": (payload) =>
    Internal.withWorkCentres((centres) =>
      centres.update(payload.id, payload.input, payload.version),
    ),
  "work-centres.work-centre.archive": (payload) =>
    Internal.withWorkCentres((centres) => centres.archive(payload.id, payload.version)),
  "work-centres.work-centre.restore": (payload) =>
    Internal.withWorkCentres((centres) => centres.restore(payload.id, payload.version)),
});

/** Every command and query of `WorkOrders`. */
export const WorkOrderRpcs = RpcGroup.make(
  Rpc.make("work-order.create", {
    payload: WorkOrder.CreateInput,
    success: WorkOrder.WorkOrder,
    error,
  }),
  Rpc.make("work-order.get", {
    payload: { id: WorkOrder.WorkOrderId },
    success: WorkOrder.WorkOrder,
    error,
  }),
  Rpc.make("work-order.list", {
    payload: Internal.SearchWorkOrders,
    success: Api.page(WorkOrder.WorkOrder),
    error,
  }),
  Rpc.make("work-order.update", {
    payload: { id: WorkOrder.WorkOrderId, input: WorkOrder.UpdateInput, version },
    success: WorkOrder.WorkOrder,
    error,
  }),
  Rpc.make("work-order.release", {
    payload: { id: WorkOrder.WorkOrderId, version },
    success: WorkOrder.WorkOrder,
    error,
  }),
  Rpc.make("work-order.consume", {
    payload: { id: WorkOrder.WorkOrderId, input: WorkOrder.ConsumeInput, version },
    success: WorkOrder.WorkOrder,
    error,
  }),
  Rpc.make("work-order.report", {
    payload: { id: WorkOrder.WorkOrderId, input: WorkOrder.ReportInput, version },
    success: WorkOrder.WorkOrder,
    error,
  }),
  Rpc.make("work-order.produce", {
    payload: { id: WorkOrder.WorkOrderId, input: WorkOrder.ProduceInput, version },
    success: WorkOrder.WorkOrder,
    error,
  }),
  Rpc.make("work-order.complete", {
    payload: { id: WorkOrder.WorkOrderId, version },
    success: WorkOrder.WorkOrder,
    error,
  }),
  Rpc.make("work-order.cost", {
    payload: { id: WorkOrder.WorkOrderId },
    success: WorkOrderCost.Report,
    error,
  }),
  Rpc.make("work-order.close", {
    payload: { id: WorkOrder.WorkOrderId, version },
    success: WorkOrder.WorkOrder,
    error,
  }),
  Rpc.make("work-order.cancel", {
    payload: {
      id: WorkOrder.WorkOrderId,
      reason: Schema.optionalKey(BillOfMaterials.Text),
      version,
    },
    success: WorkOrder.WorkOrder,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("work-orders.")
  .middleware(Api.RpcContext);

/** The handlers of {@link WorkOrderRpcs}, over `WorkOrders`. */
export const layerWorkOrders = WorkOrderRpcs.toLayer({
  "work-orders.work-order.create": (input) =>
    Internal.withWorkOrders((orders) => orders.create(input)),
  "work-orders.work-order.get": (payload) =>
    Internal.withWorkOrders((orders) => orders.get(payload.id)),
  "work-orders.work-order.list": Internal.findWorkOrders,
  "work-orders.work-order.update": (payload) =>
    Internal.withWorkOrders((orders) => orders.update(payload.id, payload.input, payload.version)),
  "work-orders.work-order.release": (payload) =>
    Internal.withWorkOrders((orders) => orders.release(payload.id, payload.version)),
  "work-orders.work-order.consume": (payload) =>
    Internal.withWorkOrders((orders) => orders.consume(payload.id, payload.input, payload.version)),
  "work-orders.work-order.report": (payload) =>
    Internal.withWorkOrders((orders) => orders.report(payload.id, payload.input, payload.version)),
  "work-orders.work-order.produce": (payload) =>
    Internal.withWorkOrders((orders) => orders.produce(payload.id, payload.input, payload.version)),
  "work-orders.work-order.complete": (payload) =>
    Internal.withWorkOrders((orders) => orders.complete(payload.id, payload.version)),
  "work-orders.work-order.cost": (payload) =>
    Internal.withWorkOrders((orders) => orders.cost(payload.id)),
  "work-orders.work-order.close": (payload) =>
    Internal.withWorkOrders((orders) => orders.close(payload.id, payload.version)),
  "work-orders.work-order.cancel": (payload) =>
    Internal.withWorkOrders((orders) => orders.cancel(payload.id, payload.reason, payload.version)),
});

/** Every command and query of `Planning`. */
export const PlanningRpcs = RpcGroup.make(
  Rpc.make("planning-run.run", {
    payload: PlanningRun.RunInput,
    success: PlanningRun.PlanningRun,
    error,
  }),
  Rpc.make("planning-run.apply", {
    payload: { id: PlanningRun.PlanningRunId },
    success: PlanningRun.PlanningRun,
    error,
  }),
  Rpc.make("planning-run.get", {
    payload: { id: PlanningRun.PlanningRunId },
    success: PlanningRun.PlanningRun,
    error,
  }),
  Rpc.make("planning-run.list", {
    payload: Internal.ListPlanningRuns,
    success: Api.page(PlanningRun.PlanningRun),
    error,
  }),
  Rpc.make("plan-line.list", {
    payload: Internal.SearchPlanLines,
    success: Api.page(PlanningRun.PlanLine),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("planning-runs.")
  .middleware(Api.RpcContext);

/** The handlers of {@link PlanningRpcs}, over `Planning`. */
export const layerPlanning = PlanningRpcs.toLayer({
  "planning-runs.planning-run.run": (input) =>
    Internal.withPlanning((planning) => planning.run(input)),
  "planning-runs.planning-run.apply": (payload) =>
    Internal.withPlanning((planning) => planning.apply(payload.id)),
  "planning-runs.planning-run.get": (payload) =>
    Internal.withPlanning((planning) => planning.get(payload.id)),
  "planning-runs.planning-run.list": Internal.findPlanningRuns,
  "planning-runs.plan-line.list": Internal.findPlanLines,
});

/** Every command and query of `Forecasts`. */
export const ForecastRpcs = RpcGroup.make(
  Rpc.make("forecast.create", {
    payload: Forecast.CreateInput,
    success: Forecast.Forecast,
    error,
  }),
  Rpc.make("forecast.get", {
    payload: { id: Forecast.ForecastId },
    success: Forecast.Forecast,
    error,
  }),
  Rpc.make("forecast.list", {
    payload: Internal.ListForecasts,
    success: Api.page(Forecast.Forecast),
    error,
  }),
  Rpc.make("forecast.update", {
    payload: { id: Forecast.ForecastId, input: Forecast.UpdateInput, version },
    success: Forecast.Forecast,
    error,
  }),
  Rpc.make("forecast.archive", {
    payload: { id: Forecast.ForecastId, version },
    success: Forecast.Forecast,
    error,
  }),
  Rpc.make("forecast.restore", {
    payload: { id: Forecast.ForecastId, version },
    success: Forecast.Forecast,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("forecasts.")
  .middleware(Api.RpcContext);

/** The handlers of {@link ForecastRpcs}, over `Forecasts`. */
export const layerForecasts = ForecastRpcs.toLayer({
  "forecasts.forecast.create": (input) =>
    Internal.withForecasts((forecasts) => forecasts.create(input)),
  "forecasts.forecast.get": (payload) =>
    Internal.withForecasts((forecasts) => forecasts.get(payload.id)),
  "forecasts.forecast.list": Internal.findForecasts,
  "forecasts.forecast.update": (payload) =>
    Internal.withForecasts((forecasts) =>
      forecasts.update(payload.id, payload.input, payload.version),
    ),
  "forecasts.forecast.archive": (payload) =>
    Internal.withForecasts((forecasts) => forecasts.archive(payload.id, payload.version)),
  "forecasts.forecast.restore": (payload) =>
    Internal.withForecasts((forecasts) => forecasts.restore(payload.id, payload.version)),
});

/** Every command and query of `LotSizes`. */
export const LotSizeRpcs = RpcGroup.make(
  Rpc.make("lot-size.create", {
    payload: LotSize.CreateInput,
    success: LotSize.LotSize,
    error,
  }),
  Rpc.make("lot-size.get", {
    payload: { id: LotSize.LotSizeId },
    success: LotSize.LotSize,
    error,
  }),
  Rpc.make("lot-size.list", {
    payload: Internal.ListLotSizes,
    success: Api.page(LotSize.LotSize),
    error,
  }),
  Rpc.make("lot-size.update", {
    payload: { id: LotSize.LotSizeId, input: LotSize.UpdateInput, version },
    success: LotSize.LotSize,
    error,
  }),
  Rpc.make("lot-size.archive", {
    payload: { id: LotSize.LotSizeId, version },
    success: LotSize.LotSize,
    error,
  }),
  Rpc.make("lot-size.restore", {
    payload: { id: LotSize.LotSizeId, version },
    success: LotSize.LotSize,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("lot-sizes.")
  .middleware(Api.RpcContext);

/** The handlers of {@link LotSizeRpcs}, over `LotSizes`. */
export const layerLotSizes = LotSizeRpcs.toLayer({
  "lot-sizes.lot-size.create": (input) =>
    Internal.withLotSizes((lotSizes) => lotSizes.create(input)),
  "lot-sizes.lot-size.get": (payload) =>
    Internal.withLotSizes((lotSizes) => lotSizes.get(payload.id)),
  "lot-sizes.lot-size.list": Internal.findLotSizes,
  "lot-sizes.lot-size.update": (payload) =>
    Internal.withLotSizes((lotSizes) =>
      lotSizes.update(payload.id, payload.input, payload.version),
    ),
  "lot-sizes.lot-size.archive": (payload) =>
    Internal.withLotSizes((lotSizes) => lotSizes.archive(payload.id, payload.version)),
  "lot-sizes.lot-size.restore": (payload) =>
    Internal.withLotSizes((lotSizes) => lotSizes.restore(payload.id, payload.version)),
});
