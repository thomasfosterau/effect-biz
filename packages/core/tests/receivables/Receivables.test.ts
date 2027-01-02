/** Unit: what core promises of the service, whatever provider is beneath it. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as RpcTest from "effect/rpc/RpcTest";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import type * as Ageing from "../../src/receivables/Ageing.ts";
import * as ReceivablesHttpApi from "../../src/receivables/HttpApi.ts";
import * as Allocations from "../../src/receivables/Allocations.ts";
import * as Party from "../../src/party/Party.ts";
import type * as CustomerPayment from "../../src/receivables/CustomerPayment.ts";
import * as Receivable from "../../src/receivables/Receivable.ts";
import * as CustomerPayments from "../../src/receivables/CustomerPayments.ts";
import * as Receivables from "../../src/receivables/Receivables.ts";
import * as ReceivablesRpc from "../../src/receivables/Rpc.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as Testing from "../../src/Testing.ts";
import { as, company, money, tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";
import { refusalOf } from "./fixtures.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";

/** Ana does everything; Lee records payments, and no more. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
      Auth.Policy.permit({
        id: "lee-records",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "lee")),
        action: Auth.Policy.eq(
          Auth.Entity.ref("Action", CustomerPayments.actions.action("record")),
        ),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [Receivables.actions, Allocations.actions, CustomerPayments.actions],
    }),
  }),
);

const services = Layer.mergeAll(
  Layer.effect(
    Receivables.Receivables,
    Effect.flatMap(implementationOf<Receivables.Implementation>("Receivables"), Receivables.make),
  ),
  Layer.effect(
    Allocations.Allocations,
    Effect.flatMap(implementationOf<Allocations.Implementation>("Allocations"), Allocations.make),
  ),
  Layer.effect(
    CustomerPayments.CustomerPayments,
    Effect.flatMap(
      implementationOf<CustomerPayments.Implementation>("CustomerPayments"),
      CustomerPayments.make,
    ),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const HostApi = HttpApi.make("host").add(ReceivablesHttpApi.ReceivableGroup);

const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "receivables", (handlers) =>
    handlers.handleAll(ReceivablesHttpApi.receivableHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  ReceivablesRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["receivables"]),
    rpc: RpcTest.makeClient(ReceivablesRpc.ReceivableRpcs),
  },
  { concurrency: 1 },
);

const ageing = (input: Ageing.AgeingInput) =>
  Receivables.Receivables.use((receivables) => receivables.ageing(input)).pipe(
    Tenancy.withCompany(company),
  );

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(host, { buildPerTest: true })("receivables over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      const { http, rpc } = yield* callEverything({
        api: HostApi,
        rpcs: ReceivablesRpc.ReceivableRpcs,
        clients: yield* clients,
      });
      expect(rpc).toEqual({
        "receivables.receivable.get": "Receivables.get",
        "receivables.receivable.list": "Receivables.find",
        "receivables.receivable.ageing": "Receivables.ageing",
        "receivables.receivable.statement": "Receivables.statement",
        "receivables.allocation.create": "Allocations.create",
        "receivables.allocation.get": "Allocations.get",
        "receivables.allocation.list": "Allocations.find",
        "receivables.allocation.undo": "Allocations.undo",
        "receivables.customer-payment.record": "CustomerPayments.record",
        "receivables.customer-payment.refund": "CustomerPayments.refund",
        "receivables.customer-payment.get": "CustomerPayments.get",
        "receivables.customer-payment.list": "CustomerPayments.find",
        "receivables.customer-payment.void": "CustomerPayments.void",
      });
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing when the caller may not, or the bands are out of order", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(ageing({}).pipe(as("lee"))))._tag).toBe("Forbidden");
      const unordered = ageing({ bands: [60, 30] }).pipe(as("ana"));
      expect((yield* Effect.flip(unordered))._tag).toBe("ValidationError");
      expect(yield* asked).toEqual([]);
    }),
  );

  it.effect("records a payment for one who may, and uses it for one who may allocate too", () =>
    Effect.gen(function* () {
      const record = (allocatedTo?: CustomerPayment.AllocatedTo) =>
        CustomerPayments.CustomerPayments.use((payments) =>
          payments.record({
            customerId: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
            amount: money("5"),
            method: "cash",
            ...(allocatedTo !== undefined && { allocatedTo }),
          }),
        ).pipe(Tenancy.withCompany(company));
      const receivableId = Receivable.ReceivableId.make("0190a6e4-1c2d-7abc-8def-0000000000b1");
      expect([
        yield* refusalOf(record("earliest-due").pipe(as("lee"))),
        yield* refusalOf(record([{ receivableId }]).pipe(as("lee"))),
      ]).toEqual(["Forbidden", "Forbidden"]);
      expect(yield* asked).toEqual([]);
      yield* record().pipe(as("lee"));
      yield* record([]).pipe(as("lee"));
      yield* record([{ receivableId }]).pipe(as("ana"));
      expect(yield* asked).toHaveLength(3);
    }),
  );
});
