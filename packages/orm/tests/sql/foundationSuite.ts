/**
 * Core's events, numbering and records contracts over the SQL layers, and what only a
 * database can show: a restart, two relays, and the purge. Run on SQLite, on
 * D1's batch commit and on Postgres.
 */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Notes from "@thomasfosterau/effect-biz/Notes";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlAttachments from "../../src/sql/SqlAttachments.ts";
import * as SqlAuditTrail from "../../src/sql/SqlAuditTrail.ts";
import * as SqlCompanies from "../../src/sql/SqlCompanies.ts";
import * as SqlNotes from "../../src/sql/SqlNotes.ts";
import * as SqlNumberSequences from "../../src/sql/SqlNumberSequences.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import * as Tables from "../../src/sql/Tables.ts";
import { input, subject } from "./companies.ts";
import type { Database, Suite } from "./suite.ts";

const servicesOf = (database: Database) =>
  Layer.mergeAll(Notes.layer, Attachments.layer()).pipe(
    Layer.provideMerge(Layer.mergeAll(EventRecorder.layer, SqlNumberSequences.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        SqlOutbox.layer(),
        SqlCompanies.layer,
        SqlAuditTrail.layer,
        SqlNotes.layer,
        SqlAttachments.layer,
        BlobStore.layerMemory,
        Id.layer,
        Localisation.layerDefault,
      ),
    ),
    Layer.provideMerge(Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module])))),
    Layer.provideMerge(database),
  );

const Stepped = DomainEvent.make("test.stepped", Schema.Struct({ step: Schema.Int }));
const Other = DomainEvent.make("test.other", Schema.Struct({}));

const record = (id: string, step: number) =>
  UnitOfWork.transaction(
    EventRecorder.record(
      Stepped.of({ aggregate: { kind: "Test", id, version: step }, payload: { step } }),
    ),
  );

const asTenant = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-0000-7000-9000-0000000000f1")),
    Actor.withActor(Actor.system("foundation-test")),
  );

/** A subscriber that notes each step it handles in `log`. */
const logging = (name: string, log: Ref.Ref<ReadonlyArray<string>>) =>
  Subscriber.make(name, [Stepped], (event) =>
    Ref.update(log, Array.append(`${name} ${event.aggregate.id}:${event.payload.step}`)),
  );

const countOf = (table: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return (yield* sql`SELECT 1 AS one FROM ${sql(yield* Tables.name(table))}`).length;
  });

export const foundationSuite = ({
  name,
  database,
  guard,
}: Pick<Suite, "name" | "database" | "guard">): void => {
  const services = servicesOf(database);
  const options = { buildPerTest: true, excludeTestServices: true };

  layer(services, options)(`core's contracts on ${name}`, (it) => {
    Array.forEach(Testing.eventsContract(subject), (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );
    Array.forEach(Testing.numberSequencesContract(), (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );
    Array.forEach(Testing.recordsContract(), (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );
  });

  layer(services, options)(`the outbox on ${name}`, (it) => {
    it.effect("delivers what a relay that died held, once per subscriber, after a restart", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const first = yield* logging("first", log);
        const second = yield* logging("second", log);
        yield* record("a", 1);
        yield* record("a", 2);
        // The relay claims both deliveries of a:1, handles one, and dies before it settles any.
        const outbox = yield* Outbox.Outbox;
        const claims = yield* outbox.claimBatch({
          owner: "died",
          subscriptions: [first, second],
          limit: 10,
          leaseFor: 0,
        });
        const claim = yield* Effect.fromOption(Array.head(claims));
        yield* first.handle(claim.envelope);
        const restarted = yield* Dispatcher.make([first, second]);
        yield* restarted.drain;
        yield* restarted.drain;
        expect(Array.sort(yield* Ref.get(log), Order.String)).toEqual([
          "first a:1",
          "first a:2",
          "second a:1",
          "second a:2",
        ]);
      }).pipe(asTenant),
    );

    it.effect("never gives one delivery to two relays that claim at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const outbox = yield* Outbox.Outbox;
        yield* Effect.forEach(Array.range(1, 40), (count) => record(`a-${count}`, 1), {
          concurrency: 1,
        });
        const claims = yield* Effect.forEach(
          Array.range(1, 8),
          (count) =>
            outbox.claimBatch({
              owner: `relay-${count}`,
              subscriptions: [{ name: "only", types: [Stepped.type] }],
              limit: 30,
              leaseFor: "1 minute",
            }),
          { concurrency: "unbounded" },
        );
        const claimed = Array.map(Array.flatten(claims), (claim) => claim.sequence);
        expect(claimed.length).toBeGreaterThan(0);
        expect(Array.dedupe(claimed)).toHaveLength(claimed.length);
      }).pipe(asTenant),
    );

    it.effect("a relay whose lease ran out settles nothing", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const outbox = yield* Outbox.Outbox;
        yield* record("a", 1);
        const claimAs = (owner: string) =>
          outbox.claimBatch({
            owner,
            subscriptions: [{ name: "only", types: [Stepped.type] }],
            limit: 1,
            leaseFor: 0,
          });
        const late = yield* Effect.fromOption(Array.head(yield* claimAs("late")));
        const current = yield* Effect.fromOption(Array.head(yield* claimAs("current")));
        expect([late.attempts, current.attempts]).toEqual([1, 2]);
        yield* outbox.markDispatched(late);
        expect(yield* claimAs("current")).toHaveLength(1);
      }).pipe(asTenant),
    );

    it.effect("purges only what every subscriber has handled, and its inbox entries", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const healthy = yield* logging("healthy", log);
        const broken = yield* Subscriber.make("broken", [Other], () =>
          Effect.fail(new BizError.Unavailable({ service: "test" })),
        );
        yield* record("a", 1);
        yield* UnitOfWork.transaction(
          EventRecorder.record(
            Other.of({ aggregate: { kind: "Test", id: "b", version: 1 }, payload: {} }),
          ),
        );
        const dispatcher = yield* Dispatcher.make([healthy, broken], { maxAttempts: 1 });
        yield* dispatcher.drain;
        yield* record("a", 2); // not delivered yet
        const purge = (olderThan: number) =>
          SqlOutbox.purge({ olderThan, subscriptions: [healthy, broken] });
        yield* purge(60_000);
        expect([yield* countOf("outbox"), yield* countOf("inbox")]).toEqual([3, 1]);
        yield* Effect.sleep("5 millis");
        yield* purge(0);
        // The dead letter and the event not yet delivered are kept.
        expect([yield* countOf("outbox"), yield* countOf("inbox")]).toEqual([2, 0]);
        const outbox = yield* Outbox.Outbox;
        const dead = yield* outbox.deadLetters;
        expect(Array.map(dead, ({ subscriber }) => subscriber)).toEqual(["broken"]);
        yield* dispatcher.drain;
        expect(yield* Ref.get(log)).toEqual(["healthy a:1", "healthy a:2"]);
        yield* Effect.forEach(dead, outbox.discard, { concurrency: 1, discard: true });
        yield* Effect.sleep("5 millis");
        yield* purge(0);
        expect([yield* countOf("outbox"), yield* countOf("outbox_deliveries")]).toEqual([0, 0]);
      }).pipe(asTenant),
    );
  });

  layer(services, options)(`sequence definitions on ${name}`, (it) => {
    it.effect("two commands that define one document type at once leave one definition", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const company = yield* Company.create(input);
        const documentType = NumberSequence.DocumentType.make("test.order");
        const define = NumberSequence.define({
          companyId: company.id,
          documentType,
          pattern: NumberSequence.Pattern.make("O-{#}"),
        });
        const defined = yield* Effect.all([define, define], { concurrency: "unbounded" });
        expect(Array.map(yield* NumberSequence.list(company.id), (found) => found.id)).toEqual([
          defined[0].id,
        ]);
        expect(defined[1].id).toBe(defined[0].id);
      }).pipe(asTenant),
    );
  });
};
