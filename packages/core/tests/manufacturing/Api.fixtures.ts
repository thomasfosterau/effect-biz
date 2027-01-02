import * as Auth from "@thomasfosterau/effect-auth";
import type * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import type * as Forecasts from "@thomasfosterau/effect-biz/manufacturing/Forecasts";
import type * as LotSizes from "@thomasfosterau/effect-biz/manufacturing/LotSizes";
import type * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import type * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import type * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import type * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as ManufacturingHttpApi from "@thomasfosterau/effect-biz/manufacturing/HttpApi";
import * as ManufacturingRpc from "@thomasfosterau/effect-biz/manufacturing/Rpc";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";

/** A host that serves manufacturing. */
export const HostApi = HttpApi.make("host")
  .add(ManufacturingHttpApi.BillGroup)
  .add(ManufacturingHttpApi.RoutingGroup)
  .add(ManufacturingHttpApi.WorkCentreGroup)
  .add(ManufacturingHttpApi.WorkOrderGroup)
  .add(ManufacturingHttpApi.PlanningGroup)
  .add(ManufacturingHttpApi.ForecastGroup)
  .add(ManufacturingHttpApi.LotSizeGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** Every service of manufacturing. */
type Services =
  | BillsOfMaterials.BillsOfMaterials
  | Forecasts.Forecasts
  | LotSizes.LotSizes
  | Planning.Planning
  | Routings.Routings
  | WorkCentres.WorkCentres
  | WorkOrders.WorkOrders;

/** The services over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Services | A, E>) =>
  Layer.merge(
    Layer.mergeAll(
      HttpApiBuilder.group(HostApi, "manufacturing", (handlers) =>
        handlers.handleAll(ManufacturingHttpApi.handlers),
      ),
      HttpApiBuilder.group(HostApi, "routings", (handlers) =>
        handlers.handleAll(ManufacturingHttpApi.routingHandlers),
      ),
      HttpApiBuilder.group(HostApi, "work-centres", (handlers) =>
        handlers.handleAll(ManufacturingHttpApi.workCentreHandlers),
      ),
      HttpApiBuilder.group(HostApi, "work-orders", (handlers) =>
        handlers.handleAll(ManufacturingHttpApi.workOrderHandlers),
      ),
      HttpApiBuilder.group(HostApi, "planning-runs", (handlers) =>
        handlers.handleAll(ManufacturingHttpApi.planningHandlers),
      ),
      HttpApiBuilder.group(HostApi, "forecasts", (handlers) =>
        handlers.handleAll(ManufacturingHttpApi.forecastHandlers),
      ),
      HttpApiBuilder.group(HostApi, "lot-sizes", (handlers) =>
        handlers.handleAll(ManufacturingHttpApi.lotSizeHandlers),
      ),
    ).pipe(HttpRouter.provideRequest(services)),
    Layer.mergeAll(
      ManufacturingRpc.layer,
      ManufacturingRpc.layerRoutings,
      ManufacturingRpc.layerWorkCentres,
      ManufacturingRpc.layerWorkOrders,
      ManufacturingRpc.layerPlanning,
      ManufacturingRpc.layerForecasts,
      ManufacturingRpc.layerLotSizes,
    ),
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of manufacturing. */
export const rpcs = ManufacturingRpc.BillRpcs.merge(
  ManufacturingRpc.RoutingRpcs,
  ManufacturingRpc.WorkCentreRpcs,
  ManufacturingRpc.WorkOrderRpcs,
  ManufacturingRpc.PlanningRpcs,
  ManufacturingRpc.ForecastRpcs,
  ManufacturingRpc.LotSizeRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "manufacturing",
      "routings",
      "work-centres",
      "work-orders",
      "planning-runs",
      "forecasts",
      "lot-sizes",
    ]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);
