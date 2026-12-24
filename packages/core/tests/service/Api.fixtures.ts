import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as RpcTest from "effect/rpc/RpcTest";
import * as TicketsHttpApi from "../../src/service/HttpApi.ts";
import * as TicketsRpc from "../../src/service/Rpc.ts";
import { sendRpcTo, SignedIn, signInTo, surfaces } from "../host.fixtures.ts";
import { servicesOver, storesMemory, tenant } from "./fixtures.ts";

/** A host that serves staff and customers. */
export const HostApi = HttpApi.make("host")
  .add(TicketsHttpApi.StaffGroup)
  .add(TicketsHttpApi.CustomerGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** As {@link signIn}, for a host that forgets to name the principal. */
export const signInUnnamed = Effect.fn("signInUnnamed")(function* () {
  const signedIn = yield* SignedIn;
  yield* Ref.update(
    signedIn,
    Option.map(({ tenantId, companyId, actor }) => ({ tenantId, companyId, actor })),
  );
});

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** The host's contact form. */
export const form = Auth.System.ref("contact-form");

const services = servicesOver(storesMemory);

/** The ticket services over both surfaces, in memory. */
export const host = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.group(HostApi, "tickets", (handlers) =>
      handlers.handleAll(TicketsHttpApi.staffHandlers),
    ),
    HttpApiBuilder.group(HostApi, "customer-tickets", (handlers) =>
      handlers.handleAll(TicketsHttpApi.customerHandlers),
    ),
  ).pipe(HttpRouter.provideRequest(services)),
  TicketsRpc.layerStaff,
  TicketsRpc.layerCustomer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** A typed client of each group, on each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["tickets", "customer-tickets"]),
    staffRpc: RpcTest.makeClient(TicketsRpc.StaffRpcs),
    customerRpc: RpcTest.makeClient(TicketsRpc.CustomerRpcs),
  },
  { concurrency: 1 },
);

/** Sends a staff RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = sendRpcTo(TicketsRpc.StaffRpcs);
