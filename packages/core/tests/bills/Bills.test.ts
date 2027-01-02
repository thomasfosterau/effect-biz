/** Unit: what core promises of the service, whatever provider is beneath it. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as RpcTest from "effect/rpc/RpcTest";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import type * as Bill from "../../src/bills/Bill.ts";
import * as Bills from "../../src/bills/Bills.ts";
import * as BillSettings from "../../src/bills/BillSettings.ts";
import * as BillsHttpApi from "../../src/bills/HttpApi.ts";
import * as BillsRpc from "../../src/bills/Rpc.ts";
import * as Party from "../../src/party/Party.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as Testing from "../../src/Testing.ts";
import { as, company, day, money, quantity, tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";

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
      catalogues: [Bills.actions, BillSettings.actions],
    }),
  }),
);

const services = Layer.merge(
  Layer.effect(
    Bills.Bills,
    Effect.flatMap(implementationOf<Bills.Implementation>("Bills"), Bills.make),
  ),
  Layer.effect(
    BillSettings.BillSettings,
    Effect.flatMap(
      implementationOf<BillSettings.Implementation>("BillSettings"),
      BillSettings.make,
    ),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const HostApi = HttpApi.make("host").add(BillsHttpApi.BillGroup);

const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "bills", (handlers) =>
    handlers.handleAll(BillsHttpApi.billHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  BillsRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["bills"]),
    rpc: RpcTest.makeClient(BillsRpc.BillRpcs),
  },
  { concurrency: 1 },
);

const create = (line: Partial<Bill.LineInput>) =>
  Bills.Bills.use((bills) =>
    bills.create({
      supplierId: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
      supplierNumber: "INV-7",
      date: day("2026-07-10"),
      lines: [{ quantity: quantity("1"), ...line }],
    }),
  ).pipe(Tenancy.withCompany(company));

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(host, { buildPerTest: true })("bills over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      const { http, rpc } = yield* callEverything({
        api: HostApi,
        rpcs: BillsRpc.BillRpcs,
        clients: yield* clients,
      });
      expect(rpc).toEqual({
        "bills.bill.create": "Bills.create",
        "bills.bill.get": "Bills.get",
        "bills.bill.list": "Bills.find",
        "bills.bill.update": "Bills.update",
        "bills.bill.submit": "Bills.submit",
        "bills.bill.revise": "Bills.revise",
        "bills.bill.dispute": "Bills.dispute",
        "bills.bill.end-dispute": "Bills.endDispute",
        "bills.bill.void": "Bills.void",
        "bills.settings.get": "BillSettings.get",
        "bills.settings.configure": "BillSettings.configure",
      });
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("lists over HTTP what is disputed, and what is not", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      const { http } = yield* clients;
      const { answer } = yield* StandIn;
      yield* Ref.set(answer, { items: [], nextCursor: Option.none() });
      yield* http.bills["bill.list"]({ query: { isDisputed: true } });
      yield* http.bills["bill.list"]({ query: { isDisputed: false } });
      expect(yield* asked).toEqual(["Bills.find", "Bills.find"]);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing when the caller may not, or a line says too little", () =>
    Effect.gen(function* () {
      const line = { description: "Rent", unitPrice: money("100") };
      expect((yield* Effect.flip(create(line).pipe(as("lee"))))._tag).toBe("Forbidden");
      const unpriced = create({ description: "Rent" }).pipe(as("ana"));
      expect((yield* Effect.flip(unpriced))._tag).toBe("ValidationError");
      expect(yield* asked).toEqual([]);
    }),
  );
});
