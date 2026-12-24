import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Carriers from "../../src/inventory/Carriers.ts";
import * as InventoryHttpApi from "../../src/inventory/HttpApi.ts";
import * as InventoryRpc from "../../src/inventory/Rpc.ts";
import { tenant } from "../catalogue/fixtures.ts";
import { money, servicesOver, storesMemory } from "./fixtures.ts";

/** A host that serves every part of inventory. */
export const HostApi = HttpApi.make("host")
  .add(InventoryHttpApi.WarehouseGroup)
  .add(InventoryHttpApi.StockGroup)
  .add(InventoryHttpApi.ValuationGroup)
  .add(InventoryHttpApi.DocumentGroup)
  .add(InventoryHttpApi.ShipmentGroup)
  .add(InventoryHttpApi.RuleGroup);

/** Who the next request is from; nobody until a test says. */
class SignedIn extends Context.Service<SignedIn, Ref.Ref<Option.Option<Api.Caller>>>()(
  "test/SignedIn",
) {}

const layerContext = Layer.effect(
  Api.RequestContext,
  Effect.map(SignedIn, (signedIn) => ({
    resolve: () =>
      Effect.flatMap(
        Ref.get(signedIn),
        Option.match({
          onNone: () => Effect.fail(new Api.Unauthenticated()),
          onSome: Effect.succeed,
        }),
      ),
  })),
).pipe(Layer.provideMerge(Layer.effect(SignedIn, Ref.make(Option.none()))));

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = Effect.fn("signIn")(function* (principal: Auth.Entity.EntityRef) {
  const signedIn = yield* SignedIn;
  const { companyId } = yield* Tenancy.CompanyContext;
  const caller = {
    tenantId: tenant,
    companyId,
    actor: Authorization.toActor(principal),
    principal,
  };
  yield* Ref.set(signedIn, Option.some(caller));
});

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** A post that carries anything for 12 dollars. */
const layerPost = Layer.succeed(
  Carriers.Carriers,
  Carriers.Carriers.of({
    quote: () =>
      Effect.succeed([
        { carrier: "post", service: "express", price: money("12"), arrivesOn: Option.none() },
      ]),
    createLabel: () =>
      Effect.succeed({ trackingNumber: "33ABC", packages: [], label: Option.none() }),
    track: () => Effect.succeed({ status: "in-transit", at: Option.none() }),
  }),
);

const services = servicesOver(storesMemory, layerPost);

/** The inventory services over both surfaces, in memory. */
export const host = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.group(HostApi, "warehouses", (handlers) =>
      handlers.handleAll(InventoryHttpApi.warehouseHandlers),
    ),
    HttpApiBuilder.group(HostApi, "inventory", (handlers) =>
      handlers.handleAll(InventoryHttpApi.stockHandlers),
    ),
    HttpApiBuilder.group(HostApi, "stock-valuation", (handlers) =>
      handlers.handleAll(InventoryHttpApi.valuationHandlers),
    ),
    HttpApiBuilder.group(HostApi, "stock-documents", (handlers) =>
      handlers.handleAll(InventoryHttpApi.documentHandlers),
    ),
    HttpApiBuilder.group(HostApi, "shipments", (handlers) =>
      handlers.handleAll(InventoryHttpApi.shipmentHandlers),
    ),
    HttpApiBuilder.group(HostApi, "replenishment", (handlers) =>
      handlers.handleAll(InventoryHttpApi.ruleHandlers),
    ),
  ).pipe(HttpRouter.provideRequest(services)),
  InventoryRpc.layerWarehouse,
  InventoryRpc.layerStock,
  InventoryRpc.layerValuation,
  InventoryRpc.layerDocument,
  InventoryRpc.layerShipment,
  InventoryRpc.layerRule,
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      JsonApi.layer,
      Api.layerRpc,
      JsonApi.layerIdempotency(Idempotency.memoryStore()),
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(layerContext, services, RpcSerialization.layerJson)),
);

/** Every RPC of inventory. */
export const rpcs = InventoryRpc.WarehouseRpcs.merge(
  InventoryRpc.StockRpcs,
  InventoryRpc.ValuationRpcs,
  InventoryRpc.DocumentRpcs,
  InventoryRpc.ShipmentRpcs,
  InventoryRpc.RuleRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "warehouses",
      "inventory",
      "stock-valuation",
      "stock-documents",
      "shipments",
      "replenishment",
    ]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);
