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
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as RatesHttpApi from "../../src/exchange-rates/HttpApi.ts";
import * as RateEntries from "../../src/exchange-rates/RateEntries.ts";
import * as RateSource from "../../src/exchange-rates/RateSource.ts";
import * as RatesRpc from "../../src/exchange-rates/Rpc.ts";
import * as Rate from "../../src/Rate.ts";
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
    model: Authorization.model({ principals: ["User"], catalogues: [RateEntries.actions] }),
  }),
);

const servicesFrom = (source: Layer.Layer<RateSource.RateSource>) =>
  Layer.effect(
    RateEntries.RateEntries,
    Effect.flatMap(implementationOf<RateEntries.Implementation>("RateEntries"), RateEntries.make),
  ).pipe(Layer.provideMerge(Layer.mergeAll(StandIn.layer, authorizer, source)));

const HostApi = HttpApi.make("host").add(RatesHttpApi.RateGroup);

const services = servicesFrom(RateSource.layer([]));

const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "exchange-rates", (handlers) =>
    handlers.handleAll(RatesHttpApi.rateHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  RatesRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

const enter = (to: string) =>
  RateEntries.RateEntries.use((entries) =>
    entries.enter({
      from: Currency.make("AUD"),
      to: Currency.make(to),
      rate: new Rate.Rate({ value: Decimal.make("0.65") }),
      on: CalendarDate.CalendarDate.make("2026-06-30"),
    }),
  );

const importDay = RateEntries.RateEntries.use((entries) =>
  entries.import({ on: CalendarDate.CalendarDate.make("2026-06-30") }),
);

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(host, { buildPerTest: true })("exchange rates over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      const { http, rpc } = yield* callEverything({
        api: HostApi,
        rpcs: RatesRpc.RateRpcs,
        clients: {
          http: yield* Testing.httpClient(HostApi, ["exchange-rates"]),
          rpc: yield* RpcTest.makeClient(RatesRpc.RateRpcs),
        },
      });
      expect(rpc).toEqual({
        "exchange-rates.rate.enter": "RateEntries.enter",
        "exchange-rates.rate.get": "RateEntries.get",
        "exchange-rates.rate.list": "RateEntries.find",
        "exchange-rates.rate.import": "RateEntries.record",
        "exchange-rates.rate.resolve": "RateEntries.rate",
      });
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing when the caller may not, or a currency is given twice", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(enter("USD").pipe(as("lee"))))._tag).toBe("Forbidden");
      expect((yield* Effect.flip(importDay.pipe(as("lee"))))._tag).toBe("Forbidden");
      expect((yield* Effect.flip(enter("AUD").pipe(as("ana"))))._tag).toBe("ValidationError");
      expect(yield* asked).toEqual([]);
    }),
  );
});

layer(servicesFrom(RateSource.layerNone))("exchange rates without a source", (it) => {
  it.effect("cannot be imported", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(importDay.pipe(as("ana"))))._tag).toBe("Unsupported");
      expect(yield* asked).toEqual([]);
    }),
  );
});
