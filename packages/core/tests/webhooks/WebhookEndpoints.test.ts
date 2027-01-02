/** Unit: what core promises of the service, whatever provider is beneath it. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as Destination from "../../src/webhooks/Destination.ts";
import * as WebhookEndpoint from "../../src/webhooks/WebhookEndpoint.ts";
import * as WebhookEndpoints from "../../src/webhooks/WebhookEndpoints.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({ principals: ["User"], catalogues: [WebhookEndpoints.actions] }),
  }),
);

const services = Layer.effect(
  WebhookEndpoints.WebhookEndpoints,
  Effect.flatMap(
    implementationOf<WebhookEndpoints.Implementation>("WebhookEndpoints"),
    WebhookEndpoints.make,
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const as =
  (user: string, allowed: Destination.Allowed = {}) =>
  <A, E, R>(use: (service: WebhookEndpoints.Service) => Effect.Effect<A, E, R>) =>
    WebhookEndpoints.WebhookEndpoints.use(use).pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user)),
      Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
      Effect.provideService(Destination.AllowedDestinations, allowed),
    );

const input = {
  url: "https://hooks.example.com/biz?token=hunter2",
  description: "Warehouse",
  types: ["sales.*"],
} as const;
const id = WebhookEndpoint.WebhookEndpointId.make("0190a6e4-1c2d-7abc-8def-0123456789ac");

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(services, { buildPerTest: true })("WebhookEndpoints over any provider", (it) => {
  it.effect("asks the provider for a caller who may", () =>
    Effect.gen(function* () {
      const ana = as("ana");
      yield* ana((service) => service.create(input));
      yield* ana((service) => service.update(id, { types: ["*"] }));
      yield* ana((service) => service.enable(id));
      yield* ana((service) => service.disable(id));
      yield* ana((service) => service.rotateSecret(id));
      yield* ana((service) => service.revealSecret(id));
      expect(yield* asked).toEqual([
        "WebhookEndpoints.create",
        "WebhookEndpoints.update",
        "WebhookEndpoints.enable",
        "WebhookEndpoints.disable",
        "WebhookEndpoints.rotateSecret",
        "WebhookEndpoints.revealSecret",
      ]);
    }),
  );

  it.effect("asks it for nothing when the caller may not", () =>
    Effect.gen(function* () {
      const lee = as("lee");
      const refusals = yield* Effect.all(
        [
          Effect.flip(lee((service) => service.create(input))),
          Effect.flip(lee((service) => service.update(id, {}))),
          Effect.flip(lee((service) => service.enable(id))),
          Effect.flip(lee((service) => service.disable(id))),
          Effect.flip(lee((service) => service.rotateSecret(id))),
          Effect.flip(lee((service) => service.revealSecret(id))),
        ],
        { concurrency: 1 },
      );
      expect(Array.dedupe(refusals.map(({ _tag }) => _tag))).toEqual(["Forbidden"]);
      expect(yield* asked).toEqual([]);
    }),
  );

  it.effect("refuses a URL that the host doesn't allow, and doesn't repeat it", () =>
    Effect.gen(function* () {
      const url = "https://10.0.0.5/hook?token=hunter2";
      const created = yield* Effect.flip(as("ana")((service) => service.create({ ...input, url })));
      expect(created._tag).toBe("ValidationError");
      expect(Cause.pretty(Cause.fail(created))).not.toContain("hunter2");
      const updated = yield* Effect.flip(as("ana")((service) => service.update(id, { url })));
      expect(updated._tag).toBe("ValidationError");
      expect(yield* asked).toEqual([]);

      const within = as("ana", { networks: ["10.0.0.0/8"] });
      yield* within((service) => service.update(id, { url }));
      expect(yield* asked).toEqual(["WebhookEndpoints.update"]);
    }),
  );

  it.effect("refuses an overlap of more than 7 days", () =>
    Effect.gen(function* () {
      const long = { overlap: Duration.days(8) };
      const error = yield* Effect.flip(as("ana")((service) => service.rotateSecret(id, long)));
      expect(error._tag).toBe("ValidationError");
    }),
  );
});
