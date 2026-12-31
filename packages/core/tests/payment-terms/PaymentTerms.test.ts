/** Unit: what core promises of the service, whatever provider is beneath it. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as RpcTest from "effect/rpc/RpcTest";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as TermsHttpApi from "../../src/payment-terms/HttpApi.ts";
import * as PaymentTerm from "../../src/payment-terms/PaymentTerm.ts";
import * as PaymentTerms from "../../src/payment-terms/PaymentTerms.ts";
import * as TermsRpc from "../../src/payment-terms/Rpc.ts";
import * as Testing from "../../src/Testing.ts";
import { as, day, money, show, tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";
import { callEverything, implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({ principals: ["User"], catalogues: [PaymentTerms.actions] }),
  }),
);

const services = Layer.effect(
  PaymentTerms.PaymentTerms,
  Effect.flatMap(implementationOf<PaymentTerms.Implementation>("PaymentTerms"), PaymentTerms.make),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const HostApi = HttpApi.make("host").add(TermsHttpApi.TermsGroup);

const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "payment-terms", (handlers) =>
    handlers.handleAll(TermsHttpApi.termsHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  TermsRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["payment-terms"]),
    rpc: RpcTest.makeClient(TermsRpc.TermsRpcs),
  },
  { concurrency: 1 },
);

const paymentOf = ({ dueOn, amount }: PaymentTerm.Schedule["instalments"][number]) =>
  `${dueOn} ${show(amount)}`;

const create = (code: string) =>
  PaymentTerms.PaymentTerms.use((terms) =>
    terms.create({
      code,
      name: "On receipt",
      instalments: [{ parts: 1, due: { _tag: "Days", days: 0 } }],
    }),
  );

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(host, { buildPerTest: true })("payment terms over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      const { http, rpc } = yield* callEverything({
        api: HostApi,
        rpcs: TermsRpc.TermsRpcs,
        clients: yield* clients,
      });
      expect(rpc).toMatchObject({
        "payment-terms.terms.create": "PaymentTerms.create",
        "payment-terms.terms.get": "PaymentTerms.get",
        "payment-terms.terms.list": "PaymentTerms.find",
        "payment-terms.terms.update": "PaymentTerms.update",
        "payment-terms.terms.archive": "PaymentTerms.archive",
        "payment-terms.terms.restore": "PaymentTerms.restore",
      });
      expect(Record.keys(http).toSorted()).toEqual(Record.keys(rpc).toSorted());
      expect(http).toMatchObject({
        ...rpc,
        "payment-terms.terms.schedule": expect.any(String),
      });
    }).pipe(as("ana")),
  );

  it.effect("schedules a document under the terms that the provider has", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      yield* Ref.set((yield* StandIn).answer, yield* sampleOf(PaymentTerm.PaymentTerm));
      const { http, rpc } = yield* clients;
      const request = { code: "HALVES", on: day("2026-06-30"), total: money("10.01") };
      const over = yield* rpc["payment-terms.terms.schedule"](request);
      const { meta } = yield* http["payment-terms"]["terms.schedule"]({
        payload: { meta: request },
      });
      expect(over.instalments.length).toBeGreaterThan(0);
      expect(Array.map(meta.instalments, paymentOf)).toEqual(
        Array.map(over.instalments, paymentOf),
      );
      expect(yield* asked).toEqual(["PaymentTerms.named", "PaymentTerms.named"]);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing when the caller may not, or the code is blank", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(create("NET0").pipe(as("lee"))))._tag).toBe("Forbidden");
      expect((yield* Effect.flip(create(" ").pipe(as("ana"))))._tag).toBe("ValidationError");
      expect(yield* asked).toEqual([]);
    }),
  );
});
