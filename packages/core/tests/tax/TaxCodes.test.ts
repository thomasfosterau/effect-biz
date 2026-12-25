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
import * as TaxHttpApi from "../../src/tax/HttpApi.ts";
import * as TaxRpc from "../../src/tax/Rpc.ts";
import type * as TaxCode from "../../src/tax/TaxCode.ts";
import * as TaxCodes from "../../src/tax/TaxCodes.ts";
import * as Taxes from "../../src/tax/Taxes.ts";
import * as TaxSettings from "../../src/tax/TaxSettings.ts";
import * as Testing from "../../src/Testing.ts";
import { as, tenant } from "../catalogue/fixtures.ts";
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
      catalogues: [TaxCodes.actions, TaxSettings.actions],
    }),
  }),
);

const services = Layer.mergeAll(
  Layer.effect(
    TaxCodes.TaxCodes,
    Effect.flatMap(implementationOf<TaxCodes.Implementation>("TaxCodes"), TaxCodes.make),
  ),
  Layer.effect(
    TaxSettings.TaxSettings,
    Effect.flatMap(
      implementationOf<TaxSettings.Implementation>("TaxSettings", ["get"]),
      TaxSettings.make,
    ),
  ),
  Layer.effect(Taxes.Taxes, implementationOf<Taxes.Service>("Taxes")),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const HostApi = HttpApi.make("host").add(TaxHttpApi.TaxGroup);

const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "tax", (handlers) =>
    handlers.handleAll(TaxHttpApi.taxHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  TaxRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["tax"]),
    rpc: RpcTest.makeClient(TaxRpc.TaxRpcs),
  },
  { concurrency: 1 },
);

const create = (input: Partial<TaxCode.CreateInput>) =>
  TaxCodes.TaxCodes.use((codes) =>
    codes.create({ code: "FREE", name: "GST-free", use: "sales", kind: "zero-rated", ...input }),
  );

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(host, { buildPerTest: true })("tax over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      const { http, rpc } = yield* callEverything({
        api: HostApi,
        rpcs: TaxRpc.TaxRpcs,
        clients: yield* clients,
      });
      expect(rpc).toEqual({
        // The sample has more rates than its kind may, so it goes no further.
        "tax.code.create": expect.any(String),
        "tax.code.get": "TaxCodes.get",
        "tax.code.list": "TaxCodes.find",
        "tax.code.update": "TaxCodes.update",
        "tax.code.archive": "TaxCodes.archive",
        "tax.code.restore": "TaxCodes.restore",
        "tax.settings.get": "TaxSettings.get",
        "tax.settings.configure": "TaxSettings.configure",
        "tax.calculate": "Taxes.calculate",
      });
      expect(http).toEqual({ ...rpc, "tax.code.create": expect.any(String) });
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing when the caller may not, or the input is no good", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(create({}).pipe(as("lee"))))._tag).toBe("Forbidden");
      expect((yield* Effect.flip(create({ code: " " }).pipe(as("ana"))))._tag).toBe(
        "ValidationError",
      );
      const { _tag } = yield* Effect.flip(create({ kind: "taxable" }).pipe(as("ana")));
      expect(_tag).toBe("BusinessRuleViolation");
      expect(yield* asked).toEqual([]);
      yield* create({}).pipe(as("ana"));
      expect(yield* asked).toEqual(["TaxCodes.create"]);
    }),
  );
});
