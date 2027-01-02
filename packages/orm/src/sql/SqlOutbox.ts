/**
 * Core's `Outbox` and `Subscriber.Inbox` over SQL, so a command's events
 * commit with its state change, and each subscriber's effects happen once.
 *
 * Three tables: `outbox` (each event's envelope, in append order),
 * `outbox_deliveries` (each event's delivery to each subscriber, from its
 * first claim: its status, attempts, lease and last error) and `inbox` (the
 * events each subscriber has handled).
 *
 * A claim is one statement on every dialect: it finds the due deliveries and
 * upserts their leases, and the upsert checks again that each is still due,
 * so of two relays that found the same delivery one gets it.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";
import * as Column from "./Column.js";
import * as Dialect from "./Dialect.js";
import * as Rows from "./internal/rows.js";
import * as SqlFailure from "./internal/sqlFailure.js";
import * as RowSecurity from "./RowSecurity.js";
import type * as Migrator from "./Migrator.js";
import * as SqlUnitOfWork from "./SqlUnitOfWork.js";
import * as Tables from "./Tables.js";

const tables = Effect.all(
  {
    outbox: Tables.name("outbox"),
    deliveries: Tables.name("outbox_deliveries"),
    inbox: Tables.name("inbox"),
  },
  { concurrency: 1 },
);

/** Creates the tables of events, deliveries and handled events: one of `Foundation.module`'s migrations. */
export const migration: Migrator.Migration = {
  id: "0003_create_events",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { outbox, deliveries, inbox } = yield* tables;
    const dialect = yield* Dialect.current;

    const id = sql.literal(dialect.idType);
    const timestamp = sql.literal(dialect.timestampType);
    // On SQLite, `AUTOINCREMENT` never gives a purged event's number to another.
    const sequence = sql.literal(
      dialect.name === "postgres"
        ? "bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY"
        : "integer PRIMARY KEY AUTOINCREMENT",
    );
    return [
      sql`CREATE TABLE ${sql(outbox)} (
        sequence ${sequence},
        event_id ${id} NOT NULL UNIQUE,
        type text NOT NULL,
        tenant_id ${id} NOT NULL,
        aggregate_kind text NOT NULL,
        aggregate_id text NOT NULL,
        occurred_at ${timestamp} NOT NULL,
        envelope text NOT NULL
      )`,
      sql`CREATE TABLE ${sql(deliveries)} (
        sequence bigint NOT NULL,
        subscriber text NOT NULL,
        status text NOT NULL,
        attempts integer NOT NULL,
        lease_owner text,
        lease_until ${timestamp},
        retry_at ${timestamp},
        error_tag text,
        error_message text,
        PRIMARY KEY (sequence, subscriber)
      )`,
      sql`CREATE TABLE ${sql(inbox)} (
        tenant_id ${id} NOT NULL,
        subscriber text NOT NULL,
        event_id ${id} NOT NULL,
        handled_at ${timestamp} NOT NULL,
        PRIMARY KEY (tenant_id, subscriber, event_id)
      )`,
    ];
  }),
};

/** The channel {@link Options.notify} notifies on Postgres. */
export const channel = "effect_biz_outbox";

/** How {@link layer} appends. */
export interface Options {
  /**
   * On Postgres, whether a commit that appends an event also notifies
   * {@link channel}, for a relay whose `wake` listens to it. Off by default:
   * Postgres commits transactions that notify one at a time. Other dialects
   * have no notifications, and ignore it.
   */
  readonly notify?: boolean;
}

const Subscriptions = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ name: Schema.String, type: Schema.String })),
);

/** The subscriptions as a common table, `subscriptions (name, type)`, from one JSON parameter. */
const subscriptionsTable = Effect.fnUntraced(function* (
  subscriptions: ReadonlyArray<Outbox.Subscription>,
) {
  const sql = yield* SqlClient.SqlClient;
  const json = yield* Effect.orDie(
    Schema.encodeEffect(Subscriptions)(
      Array.flatMap(subscriptions, ({ name, types }) =>
        Array.map(Array.dedupe(types), (type) => ({ name, type })),
      ),
    ),
  );
  const fromJsonEach = () =>
    sql`SELECT json_extract(value, '$.name') AS name, json_extract(value, '$.type') AS type FROM json_each(${json})`;
  const rows = yield* Dialect.match<Statement.Fragment>({
    postgres: () =>
      sql`SELECT value ->> 'name' AS name, value ->> 'type' AS type FROM jsonb_array_elements(CAST(${json} AS jsonb))`,
    sqlite: fromJsonEach,
    d1: fromJsonEach,
  });

  return sql`subscriptions AS (${rows})`;
});

const Claimed = Schema.Array(
  Schema.Struct({
    sequence: Rows.Integer,
    subscriber: Schema.String,
    attempts: Rows.Integer,
    envelope: DomainEvent.EnvelopeFromJson,
  }),
);

const Dead = Schema.Array(
  Schema.Struct({
    sequence: Rows.Integer,
    subscriber: Schema.String,
    attempts: Rows.Integer,
    envelope: DomainEvent.EnvelopeFromJson,
    error_tag: Schema.String,
    error_message: Schema.String,
  }),
);

const waitingRows = ({ nullable, timestamp }: Column.Columns) =>
  Schema.Array(
    Schema.Struct({
      sequence: Rows.Integer,
      subscriber: Schema.String,
      status: Schema.Literals(["pending", "failed", "dead"]),
      attempts: Rows.Integer,
      retry_at: nullable(timestamp),
      error_tag: nullable(Schema.String),
      error_message: nullable(Schema.String),
      envelope: DomainEvent.EnvelopeFromJson,
    }),
  );

/** Runs a statement and decodes its rows: a database failure is raised, an undecodable row a defect. */
const read = <A, I>(
  schema: Schema.Codec<A, I>,
  statement: Effect.Effect<ReadonlyArray<object>, SqlError.SqlError>,
): Effect.Effect<A, BizError.Unavailable> =>
  statement.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.catchTags({ SqlError: SqlFailure.raise, SchemaError: Effect.die }),
  );

/** {@link read}, of every tenant's rows. */
const readAcross: typeof read = (schema, statement) =>
  RowSecurity.acrossTenants(read(schema, statement));

const bySequence = Order.mapInput(Order.Number, (claim: Outbox.Claim) => claim.sequence);

const makeOutbox = Effect.fnUntraced(function* (options: Options) {
  const services = yield* Effect.context<SqlClient.SqlClient | Dialect.Dialect>();
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const committer = yield* SqlUnitOfWork.Committer;
  const columns = yield* Column.columns;
  const { outbox, deliveries } = yield* tables;
  const timestampType = sql.literal(dialect.timestampType);
  const encodeTime = (at: DateTime.Utc) => Effect.orDie(Schema.encodeEffect(columns.timestamp)(at));
  /** Whether the delivery in the table `fragment` is not settled, its retry due and its lease absent or over. */
  const isDue = (now: Date | string, fragment: Statement.Fragment) =>
    sql`${fragment}.status IN ('pending', 'failed') AND (${fragment}.retry_at IS NULL OR ${fragment}.retry_at <= ${now}) AND (${fragment}.lease_until IS NULL OR ${fragment}.lease_until <= ${now})`;
  /** Settles a delivery that is still the claim's. */
  const settle = (claim: Outbox.Claim, set: Statement.Fragment) =>
    sql`UPDATE ${sql(deliveries)} SET ${set}, lease_owner = NULL, lease_until = NULL
      WHERE sequence = ${claim.sequence} AND subscriber = ${claim.subscriber} AND lease_owner = ${claim.owner}`.pipe(
      Effect.asVoid,
      Effect.catchTag("SqlError", SqlFailure.raise),
    );

  /** Changes a delivery that is dead, and leaves any other as it is. */
  const changeDead = ({ sequence, subscriber }: Outbox.DeliveryRef, set: Statement.Fragment) =>
    sql`UPDATE ${sql(deliveries)} SET ${set}
      WHERE sequence = ${sequence} AND subscriber = ${subscriber} AND status = 'dead'`.pipe(
      Effect.asVoid,
      Effect.catchTag("SqlError", SqlFailure.raise),
    );

  return Outbox.Outbox.of({
    append: (envelope) =>
      Effect.gen(function* () {
        const encoded = yield* Effect.orDie(
          Schema.encodeEffect(DomainEvent.EnvelopeFromJson)(envelope),
        );
        const { aggregate } = envelope;
        yield* SqlUnitOfWork.stage(
          committer,
          SqlUnitOfWork.unguarded(
            sql`INSERT INTO ${sql(outbox)} (event_id, type, tenant_id, aggregate_kind, aggregate_id, occurred_at, envelope)
              VALUES (${envelope.eventId}, ${envelope.type}, ${envelope.tenantId}, ${aggregate.kind}, ${aggregate.id}, ${yield* encodeTime(envelope.occurredAt)}, ${encoded})`,
          ),
        );
        if (options.notify === true && dialect.name === "postgres") {
          yield* SqlUnitOfWork.stage(
            committer,
            SqlUnitOfWork.unguarded(sql`SELECT pg_notify(${channel}, '')`),
          );
        }
      }),

    claimBatch: (request) =>
      Effect.gen(function* () {
        const at = yield* DateTime.now;
        const now = yield* encodeTime(at);
        const until = yield* encodeTime(DateTime.addDuration(at, request.leaseFor));
        const subscriptions = yield* subscriptionsTable(request.subscriptions);
        // SQLite's `RETURNING` knows the table by its name only, not by an alias.
        const stored = sql`${sql(deliveries)}`;
        // Only the first unsettled event of each aggregate, among those the subscriber takes, can go.
        const claimed = yield* read(
          Claimed,
          sql`WITH ${subscriptions}, unsettled AS (
              SELECT o.sequence, s.name,
                CASE WHEN d.sequence IS NULL OR (${isDue(now, sql`d`)}) THEN 1 ELSE 0 END AS due,
                ROW_NUMBER() OVER (
                  PARTITION BY s.name, o.tenant_id, o.aggregate_kind, o.aggregate_id ORDER BY o.sequence
                ) AS place
              FROM ${sql(outbox)} AS o
              JOIN subscriptions AS s ON s.type = o.type
              LEFT JOIN ${sql(deliveries)} AS d ON d.sequence = o.sequence AND d.subscriber = s.name
              WHERE d.sequence IS NULL OR d.status IN ('pending', 'failed')
            )
            INSERT INTO ${stored} (sequence, subscriber, status, attempts, lease_owner, lease_until)
            SELECT u.sequence, u.name, 'pending', 1, ${request.owner}, CAST(${until} AS ${timestampType})
            FROM unsettled AS u
            WHERE u.place = 1 AND u.due = 1
            ORDER BY u.sequence, u.name
            LIMIT ${Math.max(0, request.limit)}
            ON CONFLICT (sequence, subscriber) DO UPDATE SET
              attempts = ${stored}.attempts + 1,
              lease_owner = excluded.lease_owner,
              lease_until = excluded.lease_until
            WHERE ${isDue(now, stored)}
            RETURNING sequence, subscriber, attempts,
              (SELECT o.envelope FROM ${sql(outbox)} AS o WHERE o.sequence = ${stored}.sequence) AS envelope`,
        );

        return Array.sort(
          Array.map(claimed, (row) => new Outbox.Claim({ ...row, owner: request.owner })),
          bySequence,
        );
      }).pipe(Effect.provideContext(services), RowSecurity.acrossTenants),

    markDispatched: (claim) => settle(claim, sql`status = 'dispatched', retry_at = NULL`),

    markFailed: (claim, error, retryAt) =>
      Effect.flatMap(Effect.transposeOption(Option.map(retryAt, encodeTime)), (due) =>
        settle(
          claim,
          sql`status = ${Option.isSome(due) ? "failed" : "dead"}, retry_at = ${Option.getOrNull(due)}, error_tag = ${error.tag}, error_message = ${error.message}`,
        ),
      ),

    deadLetters: Effect.map(
      readAcross(
        Dead,
        sql`SELECT d.sequence, d.subscriber, d.attempts, d.error_tag, d.error_message, o.envelope
          FROM ${sql(deliveries)} AS d JOIN ${sql(outbox)} AS o ON o.sequence = d.sequence
          WHERE d.status = 'dead' ORDER BY d.sequence, d.subscriber`,
      ),
      Array.map(
        ({ sequence, subscriber, attempts, envelope, error_tag, error_message }) =>
          new Outbox.DeadLetter({
            sequence,
            subscriber,
            attempts,
            envelope,
            error: new Outbox.DeliveryError({ tag: error_tag, message: error_message }),
          }),
      ),
    ),

    undelivered: (subscriptions) =>
      Effect.gen(function* () {
        const tenantId = yield* Tenancy.currentTenant;
        const subscribed = yield* subscriptionsTable(subscriptions);
        const rows = yield* read(
          waitingRows(columns),
          sql`WITH ${subscribed}
            SELECT o.sequence, s.name AS subscriber, COALESCE(d.status, 'pending') AS status,
              COALESCE(d.attempts, 0) AS attempts, d.retry_at, d.error_tag, d.error_message, o.envelope
            FROM ${sql(outbox)} AS o
            JOIN subscriptions AS s ON s.type = o.type
            LEFT JOIN ${sql(deliveries)} AS d ON d.sequence = o.sequence AND d.subscriber = s.name
            WHERE o.tenant_id = ${tenantId}
              AND (d.sequence IS NULL OR d.status IN ('pending', 'failed', 'dead'))
            ORDER BY o.sequence, s.name`,
        );

        return Array.map(
          rows,
          ({ retry_at, error_tag, error_message, ...row }) =>
            new Outbox.Undelivered({
              ...row,
              retryAt: retry_at,
              error: Option.map(
                Option.all({ tag: error_tag, message: error_message }),
                (error) => new Outbox.DeliveryError(error),
              ),
            }),
        );
      }).pipe(Effect.provideContext(services)),

    redeliver: (dead) => changeDead(dead, sql`status = 'pending', attempts = 0, retry_at = NULL`),

    discard: (dead) => changeDead(dead, sql`status = 'discarded'`),

    forget: (subscriber) =>
      sql`DELETE FROM ${sql(deliveries)} WHERE subscriber = ${subscriber}`.pipe(
        Effect.asVoid,
        Effect.catchTag("SqlError", SqlFailure.raise),
      ),
  });
});

const makeInbox = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const committer = yield* SqlUnitOfWork.Committer;
  const columns = yield* Column.columns;
  const { inbox } = yield* tables;

  return Subscriber.Inbox.of({
    has: (subscriber, eventId) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
        sql`SELECT 1 AS handled FROM ${sql(inbox)}
          WHERE tenant_id = ${tenantId} AND subscriber = ${subscriber} AND event_id = ${eventId}`.pipe(
          Effect.map(Array.isReadonlyArrayNonEmpty),
          Effect.catchTag("SqlError", SqlFailure.raise),
        ),
      ),
    mark: (subscriber, eventId) =>
      Effect.gen(function* () {
        const tenantId = yield* Tenancy.currentTenant;
        const now = yield* Effect.orDie(
          Effect.flatMap(DateTime.now, Schema.encodeEffect(columns.timestamp)),
        );
        yield* SqlUnitOfWork.stage(
          committer,
          SqlUnitOfWork.guarded(
            sql`INSERT INTO ${sql(inbox)} (tenant_id, subscriber, event_id, handled_at)
              VALUES (${tenantId}, ${subscriber}, ${eventId}, ${now})
              ON CONFLICT DO NOTHING RETURNING event_id`,
            {
              conflict: Effect.succeed(
                new BizError.ConcurrencyConflict({
                  entity: "InboxEntry",
                  id: `${subscriber}/${eventId}`,
                  expected: 0,
                  actual: 1,
                }),
              ),
            },
          ),
        );
      }),
  });
});

/**
 * The `Outbox` and `Subscriber.Inbox` over the tables that
 * `Foundation.module`'s migrations create. Run core's `Dispatcher.layer` over
 * it in as many instances as you like: each delivery is leased to one.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Ref, Schema } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const NoteAdded = DomainEvent.make("example.note.added", Schema.Struct({ text: Schema.String }));
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module]);
 *   const seen = yield* Ref.make("");
 *   const reader = yield* Subscriber.make("example.reader", [NoteAdded], (event) =>
 *     Ref.set(seen, event.payload.text),
 *   );
 *   const dispatcher = yield* Dispatcher.make([reader]);
 *   yield* UnitOfWork.transaction(
 *     EventRecorder.record(
 *       NoteAdded.of({ aggregate: { kind: "Note", id: "n-1", version: 1 }, payload: { text: "hi" } }),
 *     ),
 *   );
 *   const { dispatched } = yield* dispatcher.drain;
 *   return [dispatched, yield* Ref.get(seen)];
 * });
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(Layer.merge(SqlOutbox.layer(), Id.layer)),
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite),
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * ).then(console.log); // [1, "hi"]
 * ```
 */
export const layer = (
  options: Options = {},
): Layer.Layer<
  Outbox.Outbox | Subscriber.Inbox,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> =>
  Layer.merge(
    Layer.effect(Outbox.Outbox, makeOutbox(options)),
    Layer.effect(Subscriber.Inbox, makeInbox()),
  );

/** What {@link purge} removes. */
export interface PurgeOptions {
  /** How old an event or an inbox entry must be. */
  readonly olderThan: Duration.Input;
  /** Every subscriber the host runs: an event one of them has still to handle is kept. */
  readonly subscriptions: ReadonlyArray<Outbox.Subscription>;
}

/**
 * Deletes, in one batch, each event older than `olderThan` that every one of
 * `subscriptions` has handled or had discarded, and each inbox entry as old whose event is
 * gone. An event with a delivery that is dead or not finished is kept,
 * whichever subscriber it is for. Run it on a schedule: a claim reads every
 * event the outbox holds, so the retention sets what polling costs. A
 * subscriber added later is not sent the events already deleted.
 */
export const purge = (
  options: PurgeOptions,
): Effect.Effect<
  void,
  BizError.Unavailable,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const committer = yield* SqlUnitOfWork.Committer;
    const columns = yield* Column.columns;
    const { outbox, deliveries, inbox } = yield* tables;
    const before = yield* Effect.orDie(
      Effect.flatMap(DateTime.now, (now) =>
        Schema.encodeEffect(columns.timestamp)(DateTime.subtractDuration(now, options.olderThan)),
      ),
    );
    const subscriptions = yield* subscriptionsTable(options.subscriptions);
    yield* committer
      .commit([
        SqlUnitOfWork.unguarded(sql`WITH ${subscriptions}
          DELETE FROM ${sql(outbox)} WHERE occurred_at < ${before}
            AND NOT EXISTS (
              SELECT 1 FROM ${sql(deliveries)} AS d
              WHERE d.sequence = ${sql(outbox)}.sequence AND d.status NOT IN ('dispatched', 'discarded')
            )
            AND NOT EXISTS (
              SELECT 1 FROM subscriptions AS s
              WHERE s.type = ${sql(outbox)}.type AND NOT EXISTS (
                SELECT 1 FROM ${sql(deliveries)} AS d
                WHERE d.sequence = ${sql(outbox)}.sequence AND d.subscriber = s.name
              )
            )`),
        SqlUnitOfWork.unguarded(sql`DELETE FROM ${sql(deliveries)} WHERE NOT EXISTS (
          SELECT 1 FROM ${sql(outbox)} AS o WHERE o.sequence = ${sql(deliveries)}.sequence
        )`),
        SqlUnitOfWork.unguarded(sql`DELETE FROM ${sql(inbox)} WHERE handled_at < ${before} AND NOT EXISTS (
          SELECT 1 FROM ${sql(outbox)} AS o WHERE o.event_id = ${sql(inbox)}.event_id
        )`),
      ])
      .pipe(Effect.catchTag("ConcurrencyConflict", Effect.die), RowSecurity.acrossTenants);
  }).pipe(Effect.withSpan("SqlOutbox.purge"));
