/**
 * The ticket repositories over SQL, on Postgres, SQLite and Cloudflare D1:
 * the `tickets` and `ticket_messages` tables and their migrations.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as NumberSequence from "../NumberSequence.js";
import * as Tenancy from "../Tenancy.js";
import * as Extension from "../Extension.js";
import type * as Column from "../sql/Column.js";
import * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import * as SqlRepository from "../sql/SqlRepository.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import * as Tables from "../sql/Tables.js";
import * as Party from "../party/Party.js";
import * as AuthSql from "@thomasfosterau/effect-auth/sql";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Ticket from "./Ticket.js";
import * as TicketRepository from "./TicketRepository.js";

const TICKETS = "tickets";
const MESSAGES = "ticket_messages";

/** How the tickets are stored in the table called `table`. */
const ticketsIn = (table: string) =>
  ({
    table,
    entity: TicketRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      number: NumberSequence.DocumentNumber,
      subject: Schema.String,
      category: columns.nullable(Schema.String),
      channel: Ticket.Channel,
      priority: Ticket.Priority,
      status: Ticket.Status,
      requester: columns.json(Ticket.Requester),
      organisationId: columns.nullable(Party.PartyId),
      assignee: columns.nullable(columns.json(Party.Account)),
      articles: columns.json(Schema.Array(Ticket.ArticleLink)),
      openedAt: columns.timestamp,
      lastMessageAt: columns.timestamp,
      milestones: columns.json(Schema.Array(Ticket.MilestoneReached)),
      lastMilestoneAt: columns.timestamp,
      extensions: columns.json(Extension.Extensions),
    }),
    filterable: {
      companyId: "id",
      number: "text",
      subject: "text",
      channel: "text",
      priority: "text",
      status: "text",
      openedAt: "timestamp",
      lastMessageAt: "timestamp",
      lastMilestoneAt: "timestamp",
    },
    searchable: ["subject"],
  }) as const;

/** How the messages are stored in the table called `table`. */
const messagesIn = (table: string) =>
  ({
    table,
    entity: TicketRepository.messageEntity,
    fields: (columns: Column.Columns) => ({
      ticketId: Ticket.TicketId,
      author: columns.json(Ticket.Author),
      visibility: Ticket.Visibility,
      body: Schema.String,
    }),
    filterable: { ticketId: "id", visibility: "text" },
  }) as const;

/** The types of a dialect's columns, and the audit columns every table ends with. */
const typesOf = (sql: SqlClient.SqlClient, dialect: Dialect.Info) => {
  const timestamp = sql.literal(dialect.timestampType);
  return {
    id: sql.literal(dialect.idType),
    json: sql.literal(dialect.jsonType),
    timestamp,
    audit: sql`version integer NOT NULL,
        created_at ${timestamp} NOT NULL,
        created_by text NOT NULL,
        updated_at ${timestamp} NOT NULL,
        updated_by text NOT NULL,
        archived_at ${timestamp}`,
  };
};

/** An index's name: in its table's schema on Postgres, so without it. */
const indexName = (table: string, suffix: string): string =>
  `${table.slice(table.lastIndexOf(".") + 1)}_${suffix}_idx`;

const createTickets: Migrator.Migration = {
  id: "0001_create_tickets",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = yield* Tables.name(TICKETS);
    const dialect = yield* Dialect.current;

    const { id, json, timestamp, audit } = typesOf(sql, dialect);
    const index = (suffix: string, columns: string) =>
      sql`CREATE INDEX ${sql(indexName(table, suffix))} ON ${sql(table)} (tenant_id, ${sql.literal(columns)}, id)`;
    return [
      // A party's id is text: a read scope compares it with whatever id a policy names.
      sql`CREATE TABLE ${sql(table)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        number text NOT NULL,
        subject text NOT NULL,
        category text,
        channel text NOT NULL,
        priority text NOT NULL,
        status text NOT NULL,
        requester ${json} NOT NULL,
        requester_id text GENERATED ALWAYS AS (requester ->> 'partyId') STORED,
        guest_email text GENERATED ALWAYS AS (lower(requester -> 'guest' ->> 'email')) STORED,
        organisation_id text,
        assignee ${json},
        assignee_type text GENERATED ALWAYS AS (assignee ->> 'type') STORED,
        assignee_id text GENERATED ALWAYS AS (assignee ->> 'id') STORED,
        articles ${json} NOT NULL,
        opened_at ${timestamp} NOT NULL,
        last_message_at ${timestamp} NOT NULL,
        extensions ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(ticketsIn(table), ["openedAt", "lastMessageAt"])),
      index("number", "number"),
      index("status", "status, last_message_at"),
      index("requester", "requester_id, last_message_at"),
      index("organisation", "organisation_id, last_message_at"),
      index("assignee", "assignee_type, assignee_id, last_message_at"),
      index("guest_email", "guest_email"),
      ...(dialect.name === "postgres"
        ? [
            sql`CREATE INDEX ${sql(indexName(table, "extensions"))} ON ${sql(table)} USING gin (extensions jsonb_path_ops)`,
          ]
        : []),
    ];
  }),
};

const createMessages: Migrator.Migration = {
  id: "0002_create_ticket_messages",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = yield* Tables.name(MESSAGES);
    const { id, json, audit } = typesOf(sql, yield* Dialect.current);

    return [
      sql`CREATE TABLE ${sql(table)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        ticket_id ${id} NOT NULL,
        author ${json} NOT NULL,
        visibility text NOT NULL,
        body text NOT NULL,
        ${audit}
      )`,
      sql`CREATE INDEX ${sql(indexName(table, "ticket"))} ON ${sql(table)} (tenant_id, ticket_id, id)`,
    ];
  }),
};

const addMilestones: Migrator.Migration = {
  id: "0003_add_ticket_milestones",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = yield* Tables.name(TICKETS);
    const { json, timestamp } = typesOf(sql, yield* Dialect.current);

    return [
      sql`ALTER TABLE ${sql(table)} ADD COLUMN milestones ${json} NOT NULL DEFAULT '[]'`,
      // SQLite adds no column that is NOT NULL without a constant default.
      sql`ALTER TABLE ${sql(table)} ADD COLUMN last_milestone_at ${timestamp}`,
      // When a ticket stored before this was resolved is not known.
      sql`UPDATE ${sql(table)} SET last_milestone_at = opened_at`,
    ];
  }),
};

/**
 * The tables of tickets and their messages, as the module `"service"`. Give
 * it to `Migrator.run` with the SQL module's `Foundation.module`.
 *
 * A ticket is one row: its articles, and what a guest gave of themselves, are
 * JSON columns of it. Its requester, guest's address and assignee are also
 * columns the database computes from that JSON, for the indexes.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 * import * as ServiceSql from "@thomasfosterau/effect-biz/service/Sql";
 *
 * const planned = Migrator.plan([Foundation.module, ServiceSql.module]);
 *
 * Effect.runPromise(planned.pipe(Effect.provide(Testing.layerSqlite))).then((steps) =>
 *   console.log(steps.filter((step) => step.module === "service").map((step) => step.id)),
 * );
 * // ["0001_create_tickets", "0002_create_ticket_messages", "0003_add_ticket_milestones"]
 * ```
 */
export const module: Migrator.Module = {
  name: "service",
  dependsOn: ["core"],
  migrations: [createTickets, createMessages, addMilestones],
};

/** The conditions a `TicketQuery` adds to core's `Query`, in SQL: what `TicketRepository.matches` tests. */
const conditionsOf = (
  sql: SqlClient.SqlClient,
  query: TicketRepository.TicketQuery,
): Effect.Effect<ReadonlyArray<Statement.Fragment>, never, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const given = Option.fromUndefinedOr;
    const visible = yield* Effect.transposeOption(
      Option.map(given(query.visibleTo), (scope) =>
        AuthSql.readScopeWhere(scope, {
          columns: {
            requester: sql("requester_id"),
            organisation: sql("organisation_id"),
            status: sql("status"),
            channel: sql("channel"),
            priority: sql("priority"),
          },
        }),
      ),
    );

    return Array.getSomes([
      Option.map(given(query.requester), (id) => sql`requester_id = ${id}`),
      Option.map(given(query.organisation), (id) => sql`organisation_id = ${id}`),
      Option.map(given(query.parties), (ids) =>
        Array.isReadonlyArrayNonEmpty(ids)
          ? sql`(${sql.in("requester_id", ids)} OR ${sql.in("organisation_id", ids)})`
          : sql`1 = 0`,
      ),
      Option.map(
        given(query.assignee),
        ({ type, id }) => sql`assignee_type = ${type} AND assignee_id = ${id}`,
      ),
      Option.map(
        given(query.guestEmail),
        (email) => sql`requester_id IS NULL AND guest_email = lower(${email.trim()})`,
      ),
      visible,
    ]);
  });

const tickets = Layer.effect(
  TicketRepository.TicketRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      ticketsIn(yield* Tables.name(TICKETS)),
    );

    return TicketRepository.TicketRepository.of({
      ...repository,
      find: (query, request = {}) =>
        Effect.flatMap(
          Effect.provideService(conditionsOf(sql, query), SqlClient.SqlClient, sql),
          (conditions) => findWhere(query, request, conditions),
        ),
    });
  }),
);

const messages = Layer.effect(
  TicketRepository.MessageRepository,
  Effect.gen(function* () {
    const { get, find, insert } = yield* SqlRepository.make(
      messagesIn(yield* Tables.name(MESSAGES)),
    );

    return TicketRepository.MessageRepository.of({ get, find, insert });
  }),
);

/**
 * The repositories of tickets and messages over the tables {@link module}
 * creates.
 *
 * `find` filters and sorts by a ticket's company, number, subject, channel,
 * priority, status and times, and takes every condition of `TicketQuery`; any
 * other field is a `ValidationError`. A guest's address is matched as the
 * database lowers case: on SQLite and D1, ASCII letters only.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 * import * as ServiceSql from "@thomasfosterau/effect-biz/service/Sql";
 * import * as TicketRepository from "@thomasfosterau/effect-biz/service/TicketRepository";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module, ServiceSql.module]);
 *   const tickets = yield* TicketRepository.TicketRepository;
 *   const { items } = yield* tickets.find({ guestEmail: "sam@example.com" });
 *   return items.length;
 * });
 *
 * const layer = ServiceSql.layer.pipe(
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite), // your own database instead
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * ).then(console.log); // 0
 * ```
 */
export const layer: Layer.Layer<
  TicketRepository.TicketRepository | TicketRepository.MessageRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.merge(tickets, messages);
