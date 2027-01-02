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
import * as Receivables from "../../src/receivables/Receivables.ts";
import * as ReceivablesRpc from "../../src/receivables/Rpc.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as Testing from "../../src/Testing.ts";
import { as, company, tenant } from "../catalogue/fixtures.ts";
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
      catalogues: [Receivables.actions, Allocations.actions],
    }),
  }),
);

const services = Layer.merge(
  Layer.effect(
    Receivables.Receivables,
    Effect.flatMap(implementationOf<Receivables.Implementation>("Receivables"), Receivables.make),
  ),
  Layer.effect(
    Allocations.Allocations,
    Effect.flatMap(implementationOf<Allocations.Implementation>("Allocations"), Allocations.make),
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
        "receivables.allocation.create": "Allocations.create",
        "receivables.allocation.get": "Allocations.get",
        "receivables.allocation.list": "Allocations.find",
        "receivables.allocation.undo": "Allocations.undo",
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
});
