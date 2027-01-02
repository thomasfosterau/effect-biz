/** Integration: row-level security on a real Postgres, as the role an application connects as. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as CoreWebhookInbox from "@thomasfosterau/effect-biz/WebhookInbox";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as RowSecurity from "../../src/sql/RowSecurity.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import * as WebhookInbox from "../../src/WebhookInbox.ts";
import * as Tables from "../../src/sql/Tables.ts";
import * as TestingPostgres from "../../src/sql/TestingPostgres.ts";
import { granted, layerApp } from "../rowSecurity.ts";
import * as Postgres from "./postgres.ts";

const alpha = Tenancy.TenantId.make("0190a6e4-0000-7000-9000-0000000000a1");
const beta = Tenancy.TenantId.make("0190a6e4-0000-7000-9000-0000000000b2");

const Noted = DomainEvent.make("test.noted", Schema.Struct({}));

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "test/Refused",
  {},
) {}

const create = (id: string, table: string): Migrator.Migration => ({
  id,
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const name = yield* Tables.name(table);

    return [sql`CREATE TABLE ${sql(name)} (body text, tenant_id uuid NOT NULL)`];
  }),
});

const memos: Migrator.Module = {
  name: "memos",
  dependsOn: [],
  migrations: [create("0001_create_memos", "memos")],
};
const memosAndTags: Migrator.Module = {
  ...memos,
  migrations: [...memos.migrations, create("0002_create_tags", "tags")],
};

const client = (modules: ReadonlyArray<Migrator.Module>) =>
  Effect.gen(function* () {
    const url = yield* Effect.orDie(Config.Redacted(TestingPostgres.urlVariable));
    const built = yield* Layer.build(layerApp(url, modules));

    return Context.get(built, SqlClient.SqlClient);
  });

/** A memo of each tenant, written by the owner, and the application's client. */
const withMemos = Effect.fnUntraced(function* () {
  const owner = yield* SqlClient.SqlClient;
  yield* granted;
  const modules = [Foundation.module, memos];
  yield* Migrator.run(RowSecurity.migrations(modules));
  const table = yield* Tables.name("memos");
  yield* owner`INSERT INTO ${owner(table)} (body, tenant_id) VALUES ('a', ${alpha}), ('b', ${beta})`;
  const sql = yield* client(modules);
  const all = sql<{ body: string }>`SELECT body FROM ${sql(table)} ORDER BY body`;
  const bodies = Effect.map(
    all,
    Array.map(({ body }) => body),
  );
  const insert = (body: string, tenantId: string) =>
    sql`INSERT INTO ${sql(table)} (body, tenant_id) VALUES (${body}, ${tenantId})`;

  return { owner, sql, table, all, bodies, insert };
});

layer(Postgres.freshServices, { buildPerTest: true, excludeTestServices: true })(
  "RowSecurity",
  (it) => {
    it.effect(
      "shows a query with no condition its own tenant's rows, and none without a tenant",
      (ctx) =>
        Effect.gen(function* () {
          yield* Postgres.guard(ctx);
          const { bodies } = yield* withMemos();
          expect(yield* bodies).toEqual([]);
          expect(yield* Tenancy.withTenant(bodies, alpha)).toEqual(["a"]);
          expect(yield* Tenancy.withTenant(bodies, beta)).toEqual(["b"]);
          expect(yield* bodies).toEqual([]);
        }).pipe(Effect.scoped),
    );

    it.effect("holds every way to run a statement", (ctx) =>
      Effect.gen(function* () {
        yield* Postgres.guard(ctx);
        const { sql, table, all } = yield* withMemos();
        const ways = Effect.fnUntraced(function* () {
          const [first, second] = yield* sql.batch([all, sql`SELECT 1 AS one`]);

          return {
            values: yield* all.values,
            valuesUnprepared: yield* all.valuesUnprepared,
            unprepared: yield* all.unprepared,
            withoutTransform: yield* all.withoutTransform,
            withoutTransforms: yield* sql.withoutTransforms()`SELECT body FROM ${sql(table)}`,
            unsafe: yield* sql.unsafe(all.compile()[0]),
            stream: yield* Stream.runCollect(all.stream),
            batch: first,
            besides: second,
          };
        });
        const rows = [{ body: "a" }];
        const expected = {
          values: [["a"]],
          valuesUnprepared: [["a"]],
          unprepared: rows,
          withoutTransform: rows,
          withoutTransforms: rows,
          unsafe: rows,
          stream: rows,
          batch: rows,
          besides: [{ one: 1 }],
        };
        expect(yield* Tenancy.withTenant(ways(), alpha)).toEqual(expected);
        expect(yield* Tenancy.withTenant(sql.withTransaction(ways()), alpha)).toEqual(expected);
      }).pipe(Effect.scoped),
    );

    it.effect("writes no row of another tenant's, and none without a tenant", (ctx) =>
      Effect.gen(function* () {
        yield* Postgres.guard(ctx);
        const { owner, sql, table, insert } = yield* withMemos();
        expect(Exit.isFailure(yield* Effect.exit(insert("x", alpha)))).toBe(true);
        expect(
          Exit.isFailure(yield* Effect.exit(Tenancy.withTenant(insert("x", beta), alpha))),
        ).toBe(true);
        const change = sql`UPDATE ${sql(table)} SET body = 'changed' RETURNING body`;
        expect(yield* change).toEqual([]);
        expect(yield* Tenancy.withTenant(change, alpha)).toEqual([{ body: "changed" }]);
        expect(yield* owner`SELECT body FROM ${owner(table)} ORDER BY body`).toEqual([
          { body: "b" },
          { body: "changed" },
        ]);
      }).pipe(Effect.scoped),
    );

    it.effect("keeps two tenants apart that read at once over one pool", (ctx) =>
      Effect.gen(function* () {
        yield* Postgres.guard(ctx);
        const { sql, bodies } = yield* withMemos();
        const read = (tenant: Tenancy.TenantId, index: number) =>
          Tenancy.withTenant(index % 3 === 0 ? sql.withTransaction(bodies) : bodies, tenant);
        const seen = yield* Effect.forEach(
          Array.range(0, 199),
          (index) => read(index % 2 === 0 ? alpha : beta, index),
          { concurrency: 20 },
        );
        expect(seen).toEqual(
          Array.map(Array.range(0, 199), (index) => [index % 2 === 0 ? "a" : "b"]),
        );
      }).pipe(Effect.scoped),
    );

    it.effect("follows the tenant within a transaction, past a savepoint's rollback", (ctx) =>
      Effect.gen(function* () {
        yield* Postgres.guard(ctx);
        const { sql, bodies } = yield* withMemos();
        const seen = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const before = yield* bodies;
              yield* Effect.exit(
                sql.withTransaction(
                  Effect.andThen(Tenancy.withTenant(bodies, beta), Effect.fail("rolled back")),
                ),
              );
              const after = yield* bodies;
              const others = yield* Tenancy.withTenant(bodies, beta);
              const last = yield* bodies;

              return [before, after, others, last];
            }),
          )
          .pipe(Tenancy.withTenant(alpha));
        expect(seen).toEqual([["a"], ["a"], ["b"], ["a"]]);
      }).pipe(Effect.scoped),
    );

    it.effect(
      "lets work across tenants reach the tables that are listed for it, and no other",
      (ctx) =>
        Effect.gen(function* () {
          yield* Postgres.guard(ctx);
          const { owner, sql, bodies } = yield* withMemos();
          const inbox = yield* Tables.name("inbox");
          yield* owner`INSERT INTO ${owner(inbox)} (tenant_id, subscriber, event_id, handled_at)
          VALUES (${alpha}, 's', ${alpha}, now()), (${beta}, 's', ${beta}, now())`;
          const handled = Effect.map(sql`SELECT event_id FROM ${sql(inbox)}`, Array.length);
          expect(yield* handled).toBe(0);
          expect(yield* Tenancy.withTenant(handled, alpha)).toBe(1);
          expect(yield* RowSecurity.acrossTenants(handled)).toBe(2);
          expect(yield* RowSecurity.acrossTenants(bodies)).toEqual([]);
          // What was set for one statement of a transaction is not left for the next.
          expect(
            yield* sql.withTransaction(Effect.andThen(RowSecurity.acrossTenants(handled), handled)),
          ).toBe(0);
        }).pipe(Effect.scoped),
    );

    it.effect(
      "lets the relay, which has no tenant, deliver and clear every tenant's events",
      (ctx) =>
        Effect.gen(function* () {
          yield* Postgres.guard(ctx);
          const owner = yield* SqlClient.SqlClient;
          yield* granted;
          const modules = [Foundation.module, WebhookInbox.module];
          yield* Migrator.run(RowSecurity.migrations(modules));
          const sql = yield* client(modules);
          const services = yield* Layer.build(
            Layer.mergeAll(EventRecorder.layer, WebhookInbox.layer).pipe(
              Layer.provideMerge(Layer.merge(SqlOutbox.layer(), Id.layer)),
              Layer.provideMerge(SqlUnitOfWork.layer()),
              Layer.provideMerge(Layer.succeed(SqlClient.SqlClient, sql)),
            ),
          );
          const count = (table: string) =>
            Effect.flatMap(Tables.name(table), (name) =>
              Effect.map(owner`SELECT 1 AS one FROM ${owner(name)}`, Array.length),
            );

          yield* Effect.gen(function* () {
            const heard = yield* Ref.make<ReadonlyArray<string>>([]);
            const reader = yield* Subscriber.make("test.reader", [Noted], ({ tenantId }) =>
              Ref.update(heard, Array.append<string>(tenantId)),
            );
            const refuser = yield* Subscriber.make("test.refuser", [Noted], () =>
              Effect.fail(new Refused()),
            );
            const inbox = yield* CoreWebhookInbox.WebhookInbox;
            yield* Effect.forEach(
              [alpha, beta],
              (tenant) =>
                Effect.andThen(
                  UnitOfWork.transaction(
                    EventRecorder.record(
                      Noted.of({ aggregate: { kind: "Test", id: "a", version: 1 }, payload: {} }),
                    ),
                  ),
                  CoreWebhookInbox.once({ provider: "test", eventId: "evt_1" }, Effect.void),
                ).pipe(Tenancy.withTenant(tenant)),
              { concurrency: 1 },
            );

            const first = yield* Dispatcher.make([reader]);
            expect(yield* first.drain).toMatchObject({ dispatched: 2 });
            expect(Array.sort(yield* Ref.get(heard), Order.String)).toEqual([alpha, beta]);

            const second = yield* Dispatcher.make([refuser], { maxAttempts: 1 });
            yield* second.drain;
            const outbox = yield* Outbox.Outbox;
            const dead = yield* outbox.deadLetters;
            expect(dead).toHaveLength(2);
            yield* Effect.forEach(dead, outbox.discard, { concurrency: 1, discard: true });

            yield* SqlOutbox.purge({ olderThan: "0 seconds", subscriptions: [reader, refuser] });
            yield* inbox.purge("0 seconds");
            expect([
              yield* count("outbox"),
              yield* count("outbox_deliveries"),
              yield* count("inbox"),
              yield* count("webhook_inbox"),
            ]).toEqual([0, 0, 0, 0]);
          }).pipe(Effect.provideContext(services), Actor.withActor(Actor.system("relay-test")));
        }).pipe(Effect.scoped),
    );

    it.effect("is refused for a table with no policies, until they are migrated", (ctx) =>
      Effect.gen(function* () {
        yield* Postgres.guard(ctx);
        yield* granted;
        const named = (yield* Tables.name("memos")).replace(".", '"."');
        const refusal = (modules: ReadonlyArray<Migrator.Module>) =>
          client(modules).pipe(
            Effect.as<ReadonlyArray<string>>([]),
            Effect.catchTag("NotEnforced", ({ tables }) => Effect.succeed(tables)),
          );
        expect(yield* refusal([memos])).toEqual([`"${named}"`]);
        yield* Migrator.run([memos]);
        expect(yield* refusal([memos])).toEqual([`"${named}"`]);
        // Turned on for a database that was migrated without it.
        yield* Migrator.run(RowSecurity.migrations([memos]));
        yield* client([memos]);
        // A table that a later version adds.
        expect(yield* refusal([memosAndTags])).toHaveLength(1);
        expect(yield* Migrator.run(RowSecurity.migrations([memosAndTags]))).toHaveLength(2);
        yield* client([memosAndTags]);
      }).pipe(Effect.scoped),
    );

    it.effect("is refused for a role that skips the policies", (ctx) =>
      Effect.gen(function* () {
        yield* Postgres.guard(ctx);
        yield* Migrator.run(RowSecurity.migrations([memos]));
        const refused = yield* Effect.flip(Layer.build(RowSecurity.layer([memos])));
        expect(refused._tag).toBe("NotEnforced");
      }).pipe(Effect.scoped),
    );
  },
);
