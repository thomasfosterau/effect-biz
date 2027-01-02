import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as WebhookEndpoint from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoint";
import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as Webhooks from "../../src/webhooks/Webhooks.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import { layerVault, Vault } from "../vault.ts";
import type { Database, On } from "../databases.ts";

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Webhooks.layer.pipe(
    Layer.provide([
      EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
      Authorization.layerPermissive,
    ]),
    Layer.provide(
      Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, Webhooks.module]))),
    ),
    Layer.provideMerge(Layer.mergeAll(database, Id.layerSequential, layerVault)),
  );

/** What a case runs with. */
type Needs =
  | Layer.Success<ReturnType<typeof servicesOn>>
  | Effect.Services<ReturnType<WebhookEndpoints.Service["archive"]>>;

const input = {
  url: "https://hooks.example.com/biz",
  description: "Warehouse",
  types: ["sales.*", "inventory.stock.moved"],
} as const;

/** The secrets in the host's store. */
const stored = Vault.use(({ held }) =>
  Effect.map(Ref.get(held), (each) =>
    Array.sort(HashMap.toValues(each).map(Redacted.value), Order.String),
  ),
);

const sorted = (...secrets: ReadonlyArray<Redacted.Redacted>) =>
  Array.sort(secrets.map(Redacted.value), Order.String);

/** Every rule of stored webhook endpoints, on one database. */
export const webhooksSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`webhook endpoints, ${name}`, (it) => {
    const test = <A, F>(title: string, body: () => Effect.Effect<A, F, Needs>) => {
      it.effect(title, (ctx) =>
        Effect.andThen(guard(ctx), body()).pipe(
          Authorization.withActor(),
          Auth.System.provide("test"),
          Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
        ),
      );
    };

    test("keeps one through its life, and refuses a change to what has changed since", () =>
      Effect.gen(function* () {
        const endpoints = yield* WebhookEndpoints.WebhookEndpoints;
        const { endpoint } = yield* endpoints.create(input);
        expect(yield* endpoints.get(endpoint.id)).toEqual(endpoint);
        const { id, audit } = endpoint;
        yield* endpoints.update(id, { description: "Renamed" }, audit.version);
        const stale = yield* Effect.flip(
          endpoints.update(id, { description: "Late" }, audit.version),
        );
        expect(stale._tag).toBe("ConcurrencyConflict");
        expect((yield* endpoints.disable(id)).status).toBe("disabled");
        expect((yield* endpoints.enable(id)).status).toBe("enabled");
        expect(Audit.isArchived(yield* endpoints.archive(id))).toBe(true);
        expect((yield* endpoints.find({ search: "renamed" })).items).toEqual([]);
        yield* endpoints.restore(id);
        expect((yield* endpoints.find({ search: "renamed" })).items).toHaveLength(1);
      }));

    test("keeps a secret of its own for each, outside the database", () =>
      Effect.gen(function* () {
        const endpoints = yield* WebhookEndpoints.WebhookEndpoints;
        const first = yield* endpoints.create(input);
        const second = yield* endpoints.create(input);
        expect(yield* stored).toEqual(sorted(first.secret, second.secret));
        expect(Redacted.value(yield* endpoints.revealSecret(first.endpoint.id))).toBe(
          Redacted.value(first.secret),
        );
        expect(Redacted.value(first.secret)).not.toBe(Redacted.value(second.secret));
      }));

    test("signs with the old secret too until the overlap ends, and deletes one that no longer signs", () =>
      Effect.gen(function* () {
        const endpoints = yield* WebhookEndpoints.WebhookEndpoints;
        const first = yield* endpoints.create(input);
        const { id } = first.endpoint;
        const second = yield* endpoints.rotateSecret(id, { overlap: Duration.hours(2) });
        const now = yield* DateTime.now;
        const signing = (after: Duration.Input) =>
          WebhookEndpoint.signingAt(second.endpoint.secrets, DateTime.addDuration(now, after));
        const both = [second.endpoint.secrets.current, first.endpoint.secrets.current];
        expect(signing("1 hour")).toEqual(both);
        expect(signing("2 hours")).toEqual([second.endpoint.secrets.current]);
        expect(yield* stored).toEqual(sorted(first.secret, second.secret));

        const third = yield* endpoints.rotateSecret(id);
        expect(yield* stored).toEqual(sorted(second.secret, third.secret));
        // One that has leaked stops at once.
        const fourth = yield* endpoints.rotateSecret(id, { overlap: Duration.zero });
        expect(yield* stored).toEqual(sorted(fourth.secret));
        expect(fourth.endpoint.secrets.previous).toEqual(Option.none());
      }));

    test("leaves no secret of a command that failed", () =>
      Effect.gen(function* () {
        const endpoints = yield* WebhookEndpoints.WebhookEndpoints;
        const { endpoint, secret } = yield* endpoints.create(input);
        const stale = yield* Effect.flip(endpoints.rotateSecret(endpoint.id, {}, 7));
        expect(stale._tag).toBe("ConcurrencyConflict");
        yield* endpoints.archive(endpoint.id);
        expect((yield* Effect.flip(endpoints.rotateSecret(endpoint.id)))._tag).toBe(
          "InvalidTransition",
        );
        expect(yield* stored).toEqual(sorted(secret));
      }));
  });
