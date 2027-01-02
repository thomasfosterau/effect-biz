/** Unit: what core promises of the services, whatever provider is beneath them. */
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
import * as Dimension from "../../src/dimensions/Dimension.ts";
import * as DimensionDefaults from "../../src/dimensions/DimensionDefaults.ts";
import * as Dimensions from "../../src/dimensions/Dimensions.ts";
import * as DimensionSettings from "../../src/dimensions/DimensionSettings.ts";
import * as DimensionValues from "../../src/dimensions/DimensionValues.ts";
import * as DimensionsHttpApi from "../../src/dimensions/HttpApi.ts";
import * as LineDimensions from "../../src/dimensions/LineDimensions.ts";
import * as DimensionsRpc from "../../src/dimensions/Rpc.ts";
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
      catalogues: [
        Dimensions.actions,
        DimensionValues.actions,
        DimensionSettings.actions,
        DimensionDefaults.actions,
      ],
    }),
  }),
);

const services = Layer.mergeAll(
  Layer.effect(
    Dimensions.Dimensions,
    Effect.flatMap(implementationOf<Dimensions.Implementation>("Dimensions"), Dimensions.make),
  ),
  Layer.effect(
    DimensionValues.DimensionValues,
    Effect.flatMap(
      implementationOf<DimensionValues.Implementation>("DimensionValues"),
      DimensionValues.make,
    ),
  ),
  Layer.effect(
    DimensionSettings.DimensionSettings,
    Effect.flatMap(
      implementationOf<DimensionSettings.Implementation>("DimensionSettings", ["get"]),
      DimensionSettings.make,
    ),
  ),
  Layer.effect(
    DimensionDefaults.DimensionDefaults,
    Effect.flatMap(
      implementationOf<DimensionDefaults.Implementation>("DimensionDefaults"),
      DimensionDefaults.make,
    ),
  ),
  Layer.effect(
    LineDimensions.LineDimensions,
    implementationOf<LineDimensions.Service>("LineDimensions"),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const HostApi = HttpApi.make("host").add(DimensionsHttpApi.DimensionsGroup);

const host = Layer.merge(
  HttpApiBuilder.group(HostApi, "dimensions", (handlers) =>
    handlers.handleAll(DimensionsHttpApi.dimensionsHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  DimensionsRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["dimensions"]),
    rpc: RpcTest.makeClient(DimensionsRpc.DimensionsRpcs),
  },
  { concurrency: 1 },
);

const create = (input: Partial<Dimension.CreateInput>) =>
  Dimensions.Dimensions.use((dimensions) =>
    dimensions.create({ code: "project", name: "Project", ...input }),
  );

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(host, { buildPerTest: true })("dimensions over any provider", (it) => {
  it.effect("ask for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signInTo(tenant)(Auth.Entity.ref("User", "ana"));
      const { http, rpc } = yield* callEverything({
        api: HostApi,
        rpcs: DimensionsRpc.DimensionsRpcs,
        clients: yield* clients,
      });
      expect(rpc).toEqual({
        "dimensions.create": "Dimensions.create",
        "dimensions.get": "Dimensions.get",
        "dimensions.list": "Dimensions.find",
        "dimensions.update": "Dimensions.update",
        "dimensions.archive": "Dimensions.archive",
        "dimensions.restore": "Dimensions.restore",
        "dimensions.value.create": "DimensionValues.create",
        "dimensions.value.get": "DimensionValues.get",
        "dimensions.value.list": "DimensionValues.find",
        "dimensions.value.update": "DimensionValues.update",
        "dimensions.value.archive": "DimensionValues.archive",
        "dimensions.value.restore": "DimensionValues.restore",
        "dimensions.settings.get": "DimensionSettings.get",
        "dimensions.settings.configure": "DimensionSettings.configure",
        "dimensions.defaults.of": "DimensionDefaults.of",
        "dimensions.defaults.set": "DimensionDefaults.set",
        "dimensions.resolve": "LineDimensions.resolve",
      });
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("ask for nothing when the caller may not, or the input is no good", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(create({}).pipe(as("lee"))))._tag).toBe("Forbidden");
      expect((yield* Effect.flip(create({ code: "Cost centre" }).pipe(as("ana"))))._tag).toBe(
        "ValidationError",
      );
      expect(yield* asked).toEqual([]);
      yield* Effect.forEach(Dimension.standard, (input) => create(input).pipe(as("ana")), {
        concurrency: 1,
      });
      expect(yield* asked).toHaveLength(Dimension.standard.length);
    }),
  );
});
