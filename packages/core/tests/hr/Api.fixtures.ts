import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import type * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import type * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as HrHttpApi from "@thomasfosterau/effect-biz/hr/HttpApi";
import type * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import * as HrRpc from "@thomasfosterau/effect-biz/hr/Rpc";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";

/** A host that serves HR. */
export const HostApi = HttpApi.make("host").add(HrHttpApi.HrGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

type Services = Departments.Departments | Employees.Employees | Positions.Positions;

/** HR's services over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Services | A, E>) =>
  Layer.merge(
    HttpApiBuilder.group(HostApi, "hr", (handlers) => handlers.handleAll(HrHttpApi.handlers)).pipe(
      HttpRouter.provideRequest(services),
    ),
    HrRpc.layer,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of HR. */
export const rpcs = HrRpc.HrRpcs;

/** A typed client of each surface. */
export const clients = Effect.all(
  { http: Testing.httpClient(HostApi, ["hr"]), rpc: RpcTest.makeClient(rpcs) },
  { concurrency: 1 },
);
