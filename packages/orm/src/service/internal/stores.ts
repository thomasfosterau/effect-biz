/** The repositories of tickets and their messages: they check no policy or rule and record no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import { Commands } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import * as CannedResponse from "@thomasfosterau/effect-biz/service/CannedResponse";
import * as Queue from "@thomasfosterau/effect-biz/service/Queue";
import * as RoutingRules from "@thomasfosterau/effect-biz/service/RoutingRules";
import * as ResponseTargets from "@thomasfosterau/effect-biz/service/ResponseTargets";
import type * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as AuthSql from "@thomasfosterau/effect-auth/sql";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql as expression,
} from "@thomasfosterau/effect-orm/Expr";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";
import * as Repository from "../../Repository.js";
import * as Statements from "../../Statements.js";
import { conditions as conditionsIn, when } from "../../sql/internal/conditions.js";
import * as Internal from "./tables.js";

const given = Option.fromUndefinedOr;

/** The conditions that a `TicketQuery` adds to core's `Query`. */
const conditionsOf = Effect.fnUntraced(function* (query: Ticket.TicketQuery) {
  const sql = yield* SqlClient.SqlClient;
  // In the words of the indexes in `./tables.ts`, which serve no others.
  const requester = sql`(requester ->> 'partyId')`;
  const visible = yield* Effect.transposeOption(
    Option.map(given(query.visibleTo), (scope) =>
      AuthSql.readScopeWhere(scope, {
        columns: {
          requester,
          organisation: sql("organisation_id"),
          status: sql("status"),
          channel: sql("channel"),
          priority: sql("priority"),
        },
      }),
    ),
  );

  return Array.getSomes([
    Option.map(given(query.requester), (id) => sql`${requester} = ${id}`),
    Option.map(given(query.organisation), (id) => sql`organisation_id = ${id}`),
    // Those with no time would be before all that have one.
    Option.map(
      Array.findFirst(query.sort ?? [], ({ field }) => field === "dueAt"),
      () => sql`due_at IS NOT NULL`,
    ),
    Option.map(given(query.queue), (id) => sql`queue_id = ${id}`),
    Option.map(given(query.parties), (ids) =>
      Array.isReadonlyArrayNonEmpty(ids)
        ? sql`(${requester} IN ${sql.in(ids)} OR ${sql.in("organisation_id", ids)})`
        : sql`1 = 0`,
    ),
    Option.map(
      given(query.assignee),
      ({ type, id }) => sql`(assignee ->> 'type') = ${type} AND (assignee ->> 'id') = ${id}`,
    ),
    Option.map(
      given(query.guestEmail),
      (email) =>
        sql`${requester} IS NULL AND lower(requester -> 'guest' ->> 'email') = lower(${email.trim()})`,
    ),
    visible,
  ]);
});

const make = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* Internal.tables;
  const { records } = tables;
  // The dialect is known by now, so it is one that effect-orm has.
  const db = yield* Effect.orDie(
    Client.make(Database.make("service", { tickets: tables.tickets, records })),
  );
  const recordsTable = sql(Table.qualifiedName(records));
  const tickets = yield* Repository.make({
    table: tables.tickets,
    entity: Commands.entity,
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
      dueAt: "timestamp",
      alertAt: "timestamp",
    },
    searchable: ["subject"],
    alongside: (ticket, tenantId) =>
      Effect.gen(function* () {
        const cleared = sql`DELETE FROM ${recordsTable} WHERE tenant_id = ${tenantId} AND ticket_id = ${ticket.id}`;
        const written = yield* Statements.insertAll(
          records,
          Array.map(Ticket.recordsOf(ticket), ({ record }) => ({
            tenantId,
            ticketId: ticket.id,
            type: record.type,
            recordId: record.id,
            system: Option.fromUndefinedOr(record.system),
          })),
          (some) => db.insert(records).values(some),
        );

        return Array.map([cleared, ...written], (statement) => ({ statement }));
      }),
  });
  /** That a ticket has this record on it. */
  const naming = ({ type, id, system }: TimelineSource.RecordRef, tenantId: Tenancy.TenantId) =>
    sql`id IN (SELECT ticket_id FROM ${recordsTable} WHERE tenant_id = ${tenantId} AND type = ${type} AND record_id = ${id} AND ${system === undefined ? sql`system IS NULL` : sql`system = ${system}`})`;
  const messages = yield* Repository.make({
    table: tables.messages,
    entity: Commands.messageEntity,
    filterable: { ticketId: "id", visibility: "text" },
  });
  const queues = yield* Repository.make({
    table: tables.queues,
    entity: Entity.make(Queue.ENTITY, Queue.Queue),
    filterable: { companyId: "id", name: "text" },
    searchable: ["name"],
  });
  const routing = yield* Repository.make({
    table: tables.routing,
    entity: Entity.make(RoutingRules.ENTITY, RoutingRules.RoutingRules),
    filterable: { companyId: "id" },
  });
  const targets = yield* Repository.make({
    table: tables.targets,
    entity: Entity.make(ResponseTargets.ENTITY, ResponseTargets.ResponseTargets),
    filterable: { companyId: "id" },
  });
  const turns = yield* Repository.make({
    table: tables.turns,
    entity: Entity.make(Internal.TURN, Internal.TurnRow),
    filterable: {},
  });
  const responses = yield* Repository.make({
    table: tables.responses,
    entity: Entity.make(CannedResponse.ENTITY, CannedResponse.CannedResponse),
    filterable: { companyId: "id", name: "text" },
    searchable: ["name"],
  });
  const { listed } = yield* conditionsIn;

  return {
    queues,
    turns,
    /** The rules of a company, which has one record of them, if any. */
    routingOf: (companyId: Tenancy.CompanyId) =>
      routing.find({ eq: { companyId } }, { limit: 1 }).pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.map(({ items }) => Array.head(items)),
      ),
    routing,
    /** The hours and targets of a company, which has one record of them, if any. */
    targetsOf: (companyId: Tenancy.CompanyId) =>
      targets.find({ eq: { companyId } }, { limit: 1 }).pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.map(({ items }) => Array.head(items)),
      ),
    targets,
    responses: {
      ...responses,
      find: ({ queue, ...query }: CannedResponse.CannedResponseQuery, request: Page.Request = {}) =>
        responses.findWhere(
          query,
          request,
          when(
            Option.map(given(queue), (id) => [id]),
            (ids) => sql`(${listed("queue_ids", ids)} OR ${sql("queue_ids")} = '[]')`,
          ),
        ),
    },
    /** How many tickets that are not finished each account of the tenant's staff has. */
    loads: Effect.flatMap(Tenancy.currentTenant, (tenantId) => {
      const { assignee, status, archivedAt, tenantId: tenant } = tables.tickets;
      const type = expression`${assignee} ->> 'type'`.as(Schema.String);
      const id = expression`${assignee} ->> 'id'`.as(Schema.String);
      return Effect.map(
        Statements.read(
          db
            .select({ type, id, open: expression`CAST(COUNT(*) AS integer)`.as(Schema.Int) })
            .from(tables.tickets)
            .where(
              and(
                eq(tenant, tenantId),
                inArray(status, ["open", "waiting-on-customer"]),
                isNull(archivedAt),
                isNotNull(assignee),
              ),
            )
            .groupBy(type, id),
        ),
        Array.map(({ open, ...account }) => ({ account, open })),
      );
    }),
    tickets: {
      ...tickets,
      find: (query: Ticket.TicketQuery, request: Page.Request = {}) =>
        Effect.gen(function* () {
          const tenantId = yield* Tenancy.currentTenant;
          const conditions = yield* Effect.provideService(
            conditionsOf(query),
            SqlClient.SqlClient,
            sql,
          );
          const named = Option.map(given(query.record), (record) => naming(record, tenantId));
          return yield* tickets.findWhere(
            query,
            request,
            Array.appendAll(conditions, Option.toArray(named)),
          );
        }),
    },
    // A message never changes.
    messages: Struct.pick(messages, ["get", "find", "insert"]),
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of tickets over the host's database, by what they keep. */
export class TicketStores extends Context.Service<TicketStores, Repositories>()(
  "@effect-biz/orm/service/internal/stores/TicketStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(TicketStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(TicketStores, make());

  /** One of them. */
  static readonly from = <K extends keyof Repositories>(
    key: K,
  ): Effect.Effect<Repositories[K], never, TicketStores> =>
    Effect.map(Effect.service(TicketStores), (stores) => stores[key]);
}

/** What the host gives once an effect that asks for `R` has the stores. */
export type WithoutTickets<R> =
  | Exclude<R, TicketStores>
  | Layer.Services<typeof TicketStores.layer>;
