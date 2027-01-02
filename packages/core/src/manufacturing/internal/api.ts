/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as BillOfMaterials from "../BillOfMaterials.js";
import * as BillsOfMaterials from "../BillsOfMaterials.js";
import * as Forecast from "../Forecast.js";
import * as Forecasts from "../Forecasts.js";
import * as LotSize from "../LotSize.js";
import * as LotSizes from "../LotSizes.js";
import * as Planning from "../Planning.js";
import * as PlanningRun from "../PlanningRun.js";
import * as Routing from "../Routing.js";
import * as Routings from "../Routings.js";
import * as WorkCentre from "../WorkCentre.js";
import * as WorkCentres from "../WorkCentres.js";
import * as WorkOrder from "../WorkOrder.js";
import * as WorkOrders from "../WorkOrders.js";

const { fields } = BillOfMaterials.BillOfMaterials;

/** What a list of bills may be filtered and sorted by. */
export const ListBills = Api.listRequest({
  filter: {
    companyId: fields.companyId,
    variantId: fields.variantId,
    productId: fields.productId,
    status: fields.status,
  },
  range: {},
  sort: ["revision"],
});

/** A list of bills, with every condition a caller can write down. */
export const SearchBills = Schema.Struct({
  ...ListBills.fields,
  componentVariantIds: Schema.optionalKey(Schema.Array(fields.variantId)),
});

/** A list of bills, as asked for. */
export type SearchBills = typeof SearchBills.Type;

/** Runs a call of `BillsOfMaterials` as the caller. */
export const withBills = <A, E extends BizError.BizError, R>(
  call: (bills: BillsOfMaterials.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(BillsOfMaterials.BillsOfMaterials.use(call));

/** Runs a list of bills. */
export const findBills = ({ query, page, componentVariantIds }: SearchBills) =>
  withBills((bills) =>
    bills.find(
      { ...query, ...(componentVariantIds !== undefined && { componentVariantIds }) },
      page,
    ),
  );

const { fields: routingFields } = Routing.Routing;

/** What a list of routings may be filtered and sorted by. */
export const ListRoutings = Api.listRequest({
  filter: {
    companyId: routingFields.companyId,
    variantId: routingFields.variantId,
    productId: routingFields.productId,
    status: routingFields.status,
  },
  range: {},
  sort: ["revision"],
});

/** A list of routings, with every condition a caller can write down. */
export const SearchRoutings = Schema.Struct({
  ...ListRoutings.fields,
  workCentreIds: Schema.optionalKey(Schema.Array(WorkCentre.WorkCentreId)),
});

/** A list of routings, as asked for. */
export type SearchRoutings = typeof SearchRoutings.Type;

/** Runs a call of `Routings` as the caller. */
export const withRoutings = <A, E extends BizError.BizError, R>(
  call: (routings: Routings.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Routings.Routings.use(call));

/** Runs a list of routings. */
export const findRoutings = ({ query, page, workCentreIds }: SearchRoutings) =>
  withRoutings((routings) =>
    routings.find({ ...query, ...(workCentreIds !== undefined && { workCentreIds }) }, page),
  );

const { fields: centreFields } = WorkCentre.WorkCentre;

/** What a list of work centres may be filtered and sorted by. */
export const ListWorkCentres = Api.listRequest({
  filter: { companyId: centreFields.companyId, code: centreFields.code },
  range: {},
  sort: ["code", "name"],
});

/** Runs a call of `WorkCentres` as the caller. */
export const withWorkCentres = <A, E extends BizError.BizError, R>(
  call: (centres: WorkCentres.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(WorkCentres.WorkCentres.use(call));

/** Runs a list of work centres. */
export const findWorkCentres = ({ query, page }: typeof ListWorkCentres.Type) =>
  withWorkCentres((centres) => centres.find(query, page));

const { fields: orderFields } = WorkOrder.WorkOrder;

/** What a list of work orders may be filtered and sorted by. */
export const ListWorkOrders = Api.listRequest({
  filter: {
    companyId: orderFields.companyId,
    number: orderFields.number,
    status: orderFields.status,
    variantId: orderFields.variantId,
    productId: orderFields.productId,
    warehouseId: orderFields.warehouseId,
  },
  range: { startsOn: orderFields.startsOn, dueOn: orderFields.dueOn },
  sort: ["number", "startsOn", "dueOn"],
});

/** A list of work orders, with every condition a caller can write down. */
export const SearchWorkOrders = Schema.Struct({
  ...ListWorkOrders.fields,
  originIds: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** A list of work orders, as asked for. */
export type SearchWorkOrders = typeof SearchWorkOrders.Type;

/** Runs a call of `WorkOrders` as the caller. */
export const withWorkOrders = <A, E extends BizError.BizError, R>(
  call: (orders: WorkOrders.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(WorkOrders.WorkOrders.use(call));

/** Runs a list of work orders. */
export const findWorkOrders = ({ query, page, originIds }: SearchWorkOrders) =>
  withWorkOrders((orders) =>
    orders.find({ ...query, ...(originIds !== undefined && { originIds }) }, page),
  );

const { fields: runFields } = PlanningRun.PlanningRun;

/** What a list of planning runs may be filtered and sorted by. */
export const ListPlanningRuns = Api.listRequest({
  filter: { companyId: runFields.companyId, warehouseId: runFields.warehouseId },
  range: { on: runFields.on },
  sort: ["on"],
});

/** Runs a call of `Planning` as the caller. */
export const withPlanning = <A, E extends BizError.BizError, R>(
  call: (planning: Planning.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Planning.Planning.use(call));

/** Runs a list of planning runs. */
export const findPlanningRuns = ({ query, page }: typeof ListPlanningRuns.Type) =>
  withPlanning((planning) => planning.find(query, page));

const { fields: lineFields } = PlanningRun.PlanLine;

/** What the lines of a run may be filtered and sorted by. */
export const ListPlanLines = Api.listRequest({
  filter: {
    kind: lineFields.kind,
    variantId: lineFields.variantId,
    productId: lineFields.productId,
    isLate: lineFields.isLate,
  },
  range: { actBy: lineFields.actBy },
  sort: ["actBy"],
});

/** A list of the lines of a run. */
export const SearchPlanLines = Schema.Struct({
  ...ListPlanLines.fields,
  id: PlanningRun.PlanningRunId,
});

/** A list of the lines of a run. */
export type SearchPlanLines = typeof SearchPlanLines.Type;

/** Runs a list of the lines of a run. */
export const findPlanLines = ({ id, query, page }: SearchPlanLines) =>
  withPlanning((planning) => planning.lines(id, query, page));

const { fields: forecastFields } = Forecast.Forecast;

/** What a list of forecasts may be filtered and sorted by. */
export const ListForecasts = Api.listRequest({
  filter: {
    companyId: forecastFields.companyId,
    warehouseId: forecastFields.warehouseId,
    variantId: forecastFields.variantId,
    productId: forecastFields.productId,
  },
  range: { from: forecastFields.from, until: forecastFields.until },
  sort: ["from", "until"],
});

/** Runs a call of `Forecasts` as the caller. */
export const withForecasts = <A, E extends BizError.BizError, R>(
  call: (forecasts: Forecasts.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Forecasts.Forecasts.use(call));

/** Runs a list of forecasts. */
export const findForecasts = ({ query, page }: typeof ListForecasts.Type) =>
  withForecasts((forecasts) => forecasts.find(query, page));

const { fields: lotSizeFields } = LotSize.LotSize;

/** What a list of lot sizes may be filtered and sorted by. */
export const ListLotSizes = Api.listRequest({
  filter: {
    companyId: lotSizeFields.companyId,
    warehouseId: lotSizeFields.warehouseId,
    variantId: lotSizeFields.variantId,
  },
  range: {},
  sort: [],
});

/** Runs a call of `LotSizes` as the caller. */
export const withLotSizes = <A, E extends BizError.BizError, R>(
  call: (lotSizes: LotSizes.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(LotSizes.LotSizes.use(call));

/** Runs a list of lot sizes. */
export const findLotSizes = ({ query, page }: typeof ListLotSizes.Type) =>
  withLotSizes((lotSizes) => lotSizes.find(query, page));
