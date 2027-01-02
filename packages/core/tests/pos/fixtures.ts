import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as PosHttpApi from "@thomasfosterau/effect-biz/pos/HttpApi";
import * as Registers from "@thomasfosterau/effect-biz/pos/Registers";
import * as PosRpc from "@thomasfosterau/effect-biz/pos/Rpc";
import * as Shifts from "@thomasfosterau/effect-biz/pos/Shifts";
import * as StoredValueExpiry from "@thomasfosterau/effect-biz/pos/StoredValueExpiry";
import * as StoredValues from "@thomasfosterau/effect-biz/pos/StoredValues";
import * as Stores from "@thomasfosterau/effect-biz/pos/Stores";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import { surfaces } from "../host.fixtures.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [
        Stores.actions,
        Registers.actions,
        Shifts.actions,
        StoredValues.actions,
        StoredValueExpiry.actions,
      ],
    }),
  }),
);

/** The services over a stand-in provider. */
const services = Layer.mergeAll(
  Layer.effect(
    Stores.Stores,
    Effect.flatMap(implementationOf<Stores.Implementation>("Stores"), Stores.make),
  ),
  Layer.effect(
    Registers.Registers,
    Effect.flatMap(implementationOf<Registers.Implementation>("Registers"), Registers.make),
  ),
  Layer.effect(
    Shifts.Shifts,
    Effect.flatMap(implementationOf<Shifts.Implementation>("Shifts"), Shifts.make),
  ),
  Layer.effect(
    StoredValues.StoredValues,
    Effect.flatMap(
      implementationOf<StoredValues.Implementation>("StoredValues", ["expireDue"]),
      StoredValues.make,
    ),
  ),
  Layer.effect(
    StoredValueExpiry.StoredValueExpiry,
    Effect.flatMap(
      implementationOf<StoredValueExpiry.Implementation>("StoredValueExpiry", ["get"]),
      StoredValueExpiry.make,
    ),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

/** A host that serves point of sale. */
export const HostApi = HttpApi.make("host").add(PosHttpApi.PosGroup);

/** Both surfaces over the stand-in. */
export const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "pos", (handlers) =>
    handlers.handleAll(PosHttpApi.posHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  PosRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["pos"]),
    rpc: RpcTest.makeClient(PosRpc.PosRpcs),
  },
  { concurrency: 1 },
);
