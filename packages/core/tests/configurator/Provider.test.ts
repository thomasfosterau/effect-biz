import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as Pricing from "../../src/catalogue/Pricing.ts";
import * as Product from "../../src/catalogue/Product.ts";
import * as ConfigurableProducts from "../../src/configurator/ConfigurableProducts.ts";
import * as Configurator from "../../src/configurator/Configurator.ts";
import { as, AUD } from "../catalogue/fixtures.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, signIn, user } from "./Api.fixtures.ts";

const { eq, isType } = Auth.Policy;

/** Ana does everything; Kim configures, and may not see prices; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({ id: "ana", principal: eq(Auth.Entity.ref("User", "ana")) }),
      Auth.Policy.permit({
        id: "kim",
        principal: eq(Auth.Entity.ref("User", "kim")),
        resource: isType(Configurator.actions.entityType),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [ConfigurableProducts.actions, Configurator.actions, Pricing.actions],
    }),
  }),
);

const services = Layer.merge(
  Layer.effect(
    ConfigurableProducts.ConfigurableProducts,
    Effect.flatMap(
      implementationOf<ConfigurableProducts.Implementation>("ConfigurableProducts"),
      ConfigurableProducts.make,
    ),
  ),
  Layer.effect(
    Configurator.Configurator,
    Effect.flatMap(
      implementationOf<Configurator.Implementation>("Configurator"),
      Configurator.make,
    ),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(hostOver(services), { buildPerTest: true })("the configurator over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "configurator.check": "Configurator.check",
          "configurator.configure": "Configurator.configure",
          "configurator.get": "Configurator.get",
          "configurator.list": "Configurator.find",
          "configurator.product.archive": "ConfigurableProducts.archive",
          "configurator.product.create": "ConfigurableProducts.create",
          "configurator.product.get": "ConfigurableProducts.get",
          "configurator.product.list": "ConfigurableProducts.find",
          "configurator.product.restore": "ConfigurableProducts.restore",
          "configurator.product.update": "ConfigurableProducts.update",
        }
      `);
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn(user("lee"));
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );

  it.effect("prices for nobody who may not ask for a price", () =>
    Effect.gen(function* () {
      const configurator = yield* Configurator.Configurator;
      const input = {
        productId: Product.ProductId.make("0190a6e4-1c2d-7abc-8def-000000000001"),
        choices: [],
      };
      yield* configurator.check(input);
      const pricing = { currency: AUD };
      const check = yield* Effect.flip(configurator.check({ ...input, pricing }));
      const configure = yield* Effect.flip(configurator.configure({ ...input, pricing }));
      expect([check._tag, configure._tag]).toEqual(["Forbidden", "Forbidden"]);
    }).pipe(as("kim")),
  );
});
