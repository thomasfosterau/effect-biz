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
import type * as Ageing from "../../src/payables/Ageing.ts";
import * as PayablesHttpApi from "../../src/payables/HttpApi.ts";
import * as Payables from "../../src/payables/Payables.ts";
import * as PayablesRpc from "../../src/payables/Rpc.ts";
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
    model: Authorization.model({ principals: ["User"], catalogues: [Payables.actions] }),
  }),
);

const services = Layer.effect(
  Payables.Payables,
  Effect.flatMap(implementationOf<Payables.Implementation>("Payables"), Payables.make),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const HostApi = HttpApi.make("host").add(PayablesHttpApi.PayableGroup);

const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "payables", (handlers) =>
    handlers.handleAll(PayablesHttpApi.payableHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  PayablesRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["payables"]),
    rpc: RpcTest.makeClient(PayablesRpc.PayableRpcs),
  },
  { concurrency: 1 },
);

const ageing = (input: Ageing.AgeingInput) =>
  Payables.Payables.use((payables) => payables.ageing(input)).pipe(Tenancy.withCompany(company));

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(host, { buildPerTest: true })("payables over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      const { http, rpc } = yield* callEverything({
        api: HostApi,
        rpcs: PayablesRpc.PayableRpcs,
        clients: yield* clients,
      });
      expect(rpc).toEqual({
        "payables.payable.get": "Payables.get",
        "payables.payable.list": "Payables.find",
        "payables.payable.hold": "Payables.hold",
        "payables.payable.release": "Payables.release",
        "payables.payable.ageing": "Payables.ageing",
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
