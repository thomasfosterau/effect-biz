import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Destination from "@thomasfosterau/effect-biz/webhooks/Destination";
import * as WebhookDeliveries from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveries";
import * as WebhookDeliveryQueue from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveryQueue";
import * as WebhookEndpointEvent from "@thomasfosterau/effect-biz/webhooks/WebhookEndpointEvent";
import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
import * as WebhookRoute from "@thomasfosterau/effect-biz/webhooks/WebhookRoute";
import * as WebhookSender from "@thomasfosterau/effect-biz/webhooks/WebhookSender";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Webhooks from "../../src/webhooks/Webhooks.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import { layerVault } from "../vault.ts";
import type { Database, On } from "../databases.ts";

const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
const neighbour = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ba");

const Confirmed = DomainEvent.make(
  "sales.order.confirmed",
  Schema.Struct({ number: Schema.String }),
);

/** The receivers: what status each host answers with (200 unless it is set), and what each was sent. */
class Receivers extends Context.Service<
  Receivers,
  {
    readonly statuses: Ref.Ref<Readonly<Record<string, number>>>;
    readonly sent: Ref.Ref<ReadonlyArray<readonly [host: string, webhookId: string]>>;
  }
>()("test/webhooks/Receivers") {}

const layerReceivers = Layer.effect(
  Receivers,
  Effect.all(
    {
      statuses: Ref.make<Readonly<Record<string, number>>>({}),
      sent: Ref.make<ReadonlyArray<readonly [string, string]>>([]),
    },
    { concurrency: 1 },
  ),
);

const layerClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(Effect.service(Receivers), ({ statuses, sent }) =>
    HttpClient.make(
      Effect.fnUntraced(function* (request, { hostname }) {
        yield* Ref.update(sent, (earlier) => [
          ...earlier,
          [hostname, request.headers["webhook-id"] ?? ""] as const,
        ]);
        const status = (yield* Ref.get(statuses))[hostname] ?? 200;

        return HttpClientResponse.fromWeb(request, new Response(`status ${status}`, { status }));
      }),
    ),
  ),
);

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Layer.mergeAll(
    WebhookSender.layerOnDemand({ concurrency: 4 }),
    Dispatcher.layerOnDemand(
      Effect.map(
        WebhookRoute.make({ events: [Confirmed, WebhookEndpointEvent.Disabled] }),
        Array.of,
      ),
    ),
  ).pipe(
    Layer.provideMerge(Webhooks.layer),
    Layer.provideMerge(EventRecorder.layer),
    Layer.provideMerge(SqlOutbox.layer()),
    Layer.provide([
      Authorization.layerPermissive,
      Layer.succeed(Destination.HostResolver, { lookup: () => Effect.succeed(["93.184.215.14"]) }),
      layerClient,
    ]),
    Layer.provideMerge(layerReceivers),
    Layer.provide(
      Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, Webhooks.module]))),
    ),
    Layer.provideMerge(Layer.mergeAll(database, Id.layerSequential, layerVault)),
  );

/** What a case runs with. */
type Needs =
  | Layer.Success<ReturnType<typeof servicesOn>>
  | Effect.Services<ReturnType<WebhookEndpoints.Service["archive"]>>;

/** An endpoint at a host of its own. */
const endpointAt = (host: string, types: readonly [string, ...Array<string>] = ["sales.*"]) =>
  WebhookEndpoints.WebhookEndpoints.use((endpoints) =>
    endpoints.create({ url: `https://${host}/hook`, description: host, types }),
  ).pipe(Effect.map(({ endpoint }) => endpoint.id));

const statusOf = (id: Effect.Success<ReturnType<typeof endpointAt>>) =>
  WebhookEndpoints.WebhookEndpoints.use((endpoints) =>
    Effect.map(endpoints.get(id), ({ status }) => status),
  );

/** Records orders that were confirmed, and hands them to the queue. */
const confirm = (...numbers: ReadonlyArray<string>) =>
  Effect.andThen(
    Effect.forEach(
      numbers,
      (number) =>
        EventRecorder.record(
          Confirmed.of({
            aggregate: { kind: "SalesOrder", id: number, version: 1 },
            payload: { number },
          }),
        ),
      { concurrency: 1 },
    ),
    Dispatcher.drain,
  );

const answer = (host: string, status: number) =>
  Receivers.use(({ statuses }) => Ref.update(statuses, (all) => ({ ...all, [host]: status })));

const send = WebhookSender.WebhookSender.use((sender) => sender.drain);

const sentTo = Receivers.use(({ sent }) =>
  Effect.map(Ref.getAndSet(sent, []), (all) => all.map(([host]) => host)),
);

const log = WebhookDeliveries.WebhookDeliveries.use((deliveries) =>
  Effect.map(deliveries.find({}), ({ items }) => items),
);

/** Sends whatever is due over the days that every retry of a delivery takes. */
const sendForDays = Effect.forEach(
  Array.range(1, 11),
  () => Effect.andThen(TestClock.adjust("25 hours"), send),
  { concurrency: 1, discard: true },
);

/** Every rule of stored webhook deliveries, on one database. */
export const deliveriesSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`webhook deliveries, ${name}`, (it) => {
    const test = <A, F>(title: string, body: () => Effect.Effect<A, F, Needs>) => {
      it.effect(title, (ctx) =>
        Effect.andThen(guard(ctx), body()).pipe(
          Authorization.withActor(),
          Auth.System.provide("test"),
          Tenancy.withTenant(tenant),
        ),
      );
    };

    test("sends an event once to each endpoint that wants it, of its own tenant", () =>
      Effect.gen(function* () {
        yield* endpointAt("one.example.com");
        yield* endpointAt("two.example.com", ["sales.order.confirmed"]);
        yield* endpointAt("stock.example.com", ["inventory.*"]);
        yield* Tenancy.withTenant(endpointAt("neighbour.example.com", ["*"]), neighbour);
        yield* confirm("SO-1");
        expect(yield* send).toMatchObject({ claimed: 2, delivered: 2 });
        expect(Array.sort(yield* sentTo, Order.String)).toEqual([
          "one.example.com",
          "two.example.com",
        ]);
        expect(yield* send).toMatchObject({ claimed: 0 });
        const delivered = yield* log;
        expect(delivered.map(({ status, eventType }) => [status, eventType])).toEqual([
          ["delivered", "sales.order.confirmed"],
          ["delivered", "sales.order.confirmed"],
        ]);
        expect(yield* Tenancy.withTenant(log, neighbour)).toEqual([]);
      }));

    test("starts no delivery again for an event that comes twice", () =>
      Effect.gen(function* () {
        yield* endpointAt("one.example.com");
        yield* confirm("SO-1");
        const [first] = yield* log;
        expect(first?.status).toBe("pending");
        const queue = yield* WebhookDeliveryQueue.WebhookDeliveryQueue;
        if (first === undefined) return;
        // One that was made since gets it; the other has it already.
        yield* endpointAt("two.example.com");
        const message = {
          eventId: first.eventId,
          type: first.eventType,
          body: first.body,
          occurredAt: first.startedAt,
        };
        // The one that is overtaken waits a moment, on the real clock.
        yield* Effect.all([queue.enqueue([message]), queue.enqueue([message])], {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        expect(yield* log).toHaveLength(2);
      }));

    test("sends nothing that happened before the endpoint was turned on", () =>
      Effect.gen(function* () {
        const endpoints = yield* WebhookEndpoints.WebhookEndpoints;
        const id = yield* endpointAt("one.example.com");
        yield* confirm("SO-1");
        yield* endpoints.disable(id);
        yield* TestClock.adjust("1 minute");
        yield* endpoints.enable(id);
        expect(yield* send).toMatchObject({ cancelled: 1 });
        expect(yield* sentTo).toEqual([]);
        yield* confirm("SO-2");
        expect(yield* send).toMatchObject({ delivered: 1 });
      }));

    test("tries again when it is due, and not before", () =>
      Effect.gen(function* () {
        yield* endpointAt("one.example.com");
        yield* answer("one.example.com", 503);
        yield* confirm("SO-1");
        expect(yield* send).toMatchObject({ retried: 1 });
        yield* TestClock.adjust("4 seconds");
        expect(yield* send).toMatchObject({ claimed: 0 });
        yield* answer("one.example.com", 200);
        yield* TestClock.adjust("2 seconds");
        expect(yield* send).toMatchObject({ delivered: 1 });
        const sent = yield* Receivers.use((receivers) => Ref.get(receivers.sent));
        expect(Array.dedupe(sent.map(([, webhookId]) => webhookId))).toHaveLength(1);
        const [delivery] = yield* log;
        expect(delivery?.attempts.map(({ status }) => status)).toMatchObject([
          { value: 503 },
          { value: 200 },
        ]);
      }));

    test("turns off an endpoint that got nothing through for days, with an event", () =>
      Effect.gen(function* () {
        const failing = yield* endpointAt("failing.example.com");
        yield* endpointAt("watcher.example.com", ["webhooks.*"]);
        yield* answer("failing.example.com", 500);
        yield* confirm("SO-1");
        yield* sendForDays;
        expect(yield* statusOf(failing)).toBe("failing");
        expect(yield* sentTo).toHaveLength(10);
        yield* Dispatcher.drain;
        yield* send;
        expect(yield* sentTo).toEqual(["watcher.example.com"]);
      }));

    test("leaves on an endpoint that fails on one event alone", () =>
      Effect.gen(function* () {
        const picky = yield* endpointAt("picky.example.com");
        yield* answer("picky.example.com", 500);
        yield* confirm("SO-1");
        yield* send;
        yield* confirm("SO-2");
        yield* answer("picky.example.com", 200);
        expect(yield* send).toMatchObject({ delivered: 1 });
        yield* answer("picky.example.com", 500);
        yield* sendForDays;
        expect((yield* log).map(({ status }) => status)).toEqual(["failed", "delivered"]);
        expect(yield* statusOf(picky)).toBe("enabled");
      }));

    test("turns off an endpoint that says it is gone", () =>
      Effect.gen(function* () {
        const gone = yield* endpointAt("gone.example.com");
        yield* answer("gone.example.com", 410);
        yield* confirm("SO-1", "SO-2");
        // Both turn it off at once, and the one that is overtaken waits on the real clock.
        expect(yield* TestClock.withLive(send)).toMatchObject({ failed: 2 });
        expect(yield* statusOf(gone)).toBe("gone");
      }));

    test("replays what is settled, to an endpoint that is on", () =>
      Effect.gen(function* () {
        const endpoints = yield* WebhookEndpoints.WebhookEndpoints;
        const deliveries = yield* WebhookDeliveries.WebhookDeliveries;
        const id = yield* endpointAt("one.example.com");
        yield* confirm("SO-1");
        const [started] = yield* log;
        expect(started?.status).toBe("pending");
        if (started === undefined) return;
        const replay = deliveries.replay(started.id);
        expect((yield* Effect.flip(replay))._tag).toBe("InvalidTransition");
        yield* send;
        expect((yield* Effect.flip(deliveries.replay(started.id, 1)))._tag).toBe(
          "ConcurrencyConflict",
        );
        yield* endpoints.disable(id);
        expect((yield* Effect.flip(replay))._tag).toBe("InvalidTransition");
        yield* endpoints.enable(id);
        expect(yield* replay).toMatchObject({ status: "pending", tries: 0 });
        expect(yield* send).toMatchObject({ delivered: 1 });
        const sent = yield* Receivers.use((receivers) => Ref.get(receivers.sent));
        expect(sent.map(([, webhookId]) => webhookId)).toEqual([started.eventId, started.eventId]);
        expect((yield* deliveries.get(started.id)).attempts).toHaveLength(2);
      }));

    test("gives a claim to one sender, until its lease is over", () =>
      Effect.gen(function* () {
        const queue = yield* WebhookDeliveryQueue.WebhookDeliveryQueue;
        yield* endpointAt("one.example.com");
        yield* confirm("SO-1", "SO-2", "SO-3");
        const claim = queue.claim({ limit: 2, leaseFor: "1 minute" });
        const claimed = yield* Effect.all([claim, claim], { concurrency: "unbounded" });
        const ids = Array.map(Array.flatten(claimed), ({ delivery }) => delivery.id);
        expect(Array.dedupe(ids)).toHaveLength(ids.length);
        yield* Effect.ignore(claim);
        expect(yield* claim).toEqual([]);
        yield* TestClock.adjust(Duration.minutes(1));
        expect(yield* claim).toHaveLength(2);
      }));

    test("lets no tenant's or endpoint's backlog hold up the others", () =>
      Effect.gen(function* () {
        const queue = yield* WebhookDeliveryQueue.WebhookDeliveryQueue;
        yield* endpointAt("busy.example.com");
        yield* confirm("SO-1", "SO-2", "SO-3");
        yield* TestClock.adjust("1 second");
        const second = yield* endpointAt("second.example.com");
        yield* Tenancy.withTenant(endpointAt("neighbour.example.com"), neighbour);
        yield* confirm("SO-4");
        yield* Tenancy.withTenant(confirm("SO-5"), neighbour);
        const claimed = yield* queue.claim({ limit: 3, leaseFor: "1 minute" });
        expect(claimed.map(({ tenantId }) => tenantId)).toContain(neighbour);
        expect(claimed.map(({ endpoint }) => endpoint.id)).toContain(second);
      }));

    test("purges what was settled long ago, and keeps what is pending", () =>
      Effect.gen(function* () {
        const queue = yield* WebhookDeliveryQueue.WebhookDeliveryQueue;
        yield* endpointAt("one.example.com");
        yield* Tenancy.withTenant(endpointAt("one.example.com"), neighbour);
        yield* confirm("SO-1");
        yield* Tenancy.withTenant(confirm("SO-2"), neighbour);
        yield* send;
        yield* answer("one.example.com", 500);
        yield* confirm("SO-3");
        yield* send;
        yield* TestClock.adjust("8 days");
        yield* queue.purge("7 days");
        expect((yield* log).map(({ status }) => status)).toEqual(["pending"]);
        expect(yield* Tenancy.withTenant(log, neighbour)).toEqual([]);
      }));
  });
