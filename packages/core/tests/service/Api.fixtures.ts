import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import type * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
import type * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import type * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import type * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";
import * as TicketsHttpApi from "@thomasfosterau/effect-biz/service/HttpApi";
import * as TicketsRpc from "@thomasfosterau/effect-biz/service/Rpc";
import type * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
import type * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";
import type * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as RpcTest from "effect/rpc/RpcTest";
import { sendRpcTo, SignedIn, signInTo, surfaces } from "../host.fixtures.ts";

/** The tenant most cases run under. */
export const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

/** A host that serves staff and customers. */
export const HostApi = HttpApi.make("host")
  .add(TicketsHttpApi.StaffGroup)
  .add(TicketsHttpApi.QueueGroup)
  .add(TicketsHttpApi.ResponseGroup)
  .add(TicketsHttpApi.TargetGroup)
  .add(TicketsHttpApi.ReportGroup)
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

/** The ticket services over both surfaces. */
export const hostOver = <A, E>(
  services: Layer.Layer<
    | Tickets.Tickets
    | CustomerTickets.CustomerTickets
    | Queues.Queues
    | CannedResponses.CannedResponses
    | TicketRouting.TicketRouting
    | TicketTargets.TicketTargets
    | TicketReports.TicketReports
    | A,
    E
  >,
) =>
  Layer.mergeAll(
    Layer.mergeAll(
      HttpApiBuilder.group(HostApi, "tickets", (handlers) =>
        handlers.handleAll(TicketsHttpApi.staffHandlers),
      ),
      HttpApiBuilder.group(HostApi, "ticket-queues", (handlers) =>
        handlers.handleAll(TicketsHttpApi.queueHandlers),
      ),
      HttpApiBuilder.group(HostApi, "canned-responses", (handlers) =>
        handlers.handleAll(TicketsHttpApi.responseHandlers),
      ),
      HttpApiBuilder.group(HostApi, "ticket-targets", (handlers) =>
        handlers.handleAll(TicketsHttpApi.targetHandlers),
      ),
      HttpApiBuilder.group(HostApi, "ticket-reports", (handlers) =>
        handlers.handleAll(TicketsHttpApi.reportHandlers),
      ),
      HttpApiBuilder.group(HostApi, "customer-tickets", (handlers) =>
        handlers.handleAll(TicketsHttpApi.customerHandlers),
      ),
    ).pipe(HttpRouter.provideRequest(services)),
    TicketsRpc.layerStaff,
    TicketsRpc.layerQueues,
    TicketsRpc.layerResponses,
    TicketsRpc.layerTargets,
    TicketsRpc.layerReports,
    TicketsRpc.layerCustomer,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** A typed client of each group, on each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "tickets",
      "ticket-queues",
      "canned-responses",
      "ticket-targets",
      "ticket-reports",
      "customer-tickets",
    ]),
    staffRpc: RpcTest.makeClient(TicketsRpc.StaffRpcs),
    queueRpc: RpcTest.makeClient(TicketsRpc.QueueRpcs),
    responseRpc: RpcTest.makeClient(TicketsRpc.ResponseRpcs),
    targetRpc: RpcTest.makeClient(TicketsRpc.TargetRpcs),
    reportRpc: RpcTest.makeClient(TicketsRpc.ReportRpcs),
    customerRpc: RpcTest.makeClient(TicketsRpc.CustomerRpcs),
  },
  { concurrency: 1 },
);

/** Sends a staff RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = sendRpcTo(TicketsRpc.StaffRpcs);
