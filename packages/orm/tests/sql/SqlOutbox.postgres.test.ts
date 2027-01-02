import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import * as Postgres from "./postgres.ts";

const Noted = DomainEvent.make("test.noted", Schema.Struct({}));

const services = EventRecorder.layer.pipe(
  Layer.provideMerge(Layer.merge(SqlOutbox.layer({ notify: true }), Id.layer)),
  Layer.provideMerge(Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module])))),
  Layer.provideMerge(Postgres.freshServices),
);

layer(services, { buildPerTest: true, excludeTestServices: true })("SqlOutbox's notify", (it) => {
  it.effect("wakes a relay that listens as soon as the event commits", (ctx) =>
    Effect.gen(function* () {
      yield* Postgres.guard(ctx);
      const pg = yield* Effect.flatMap(Effect.serviceOption(PgClient.PgClient), Effect.fromOption);
      const handled = yield* Deferred.make<void>();
      const notifications = yield* pg.listen(SqlOutbox.channel);
      const subscriber = Subscriber.make("test.reader", [Noted], () =>
        Deferred.succeed(handled, undefined),
      );
      yield* Layer.build(
        Dispatcher.layer(Effect.all([subscriber], { concurrency: 1 }), {
          pollInterval: "1 hour",
          wake: Stream.fromQueue(notifications),
        }),
      );
      // Past the drain the relay starts with, so only the notification can deliver the event.
      yield* Effect.sleep("200 millis");
      yield* UnitOfWork.transaction(
        EventRecorder.record(
          Noted.of({ aggregate: { kind: "Test", id: "a", version: 1 }, payload: {} }),
        ),
      );
      expect(Option.isSome(yield* Effect.timeoutOption(Deferred.await(handled), "5 seconds"))).toBe(
        true,
      );
    }).pipe(
      Effect.scoped,
      Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-0000-7000-9000-0000000000f2")),
      Actor.withActor(Actor.system("notify-test")),
    ),
  );
});
