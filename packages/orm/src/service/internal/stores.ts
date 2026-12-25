/** The repositories of tickets and their messages: they check no policy or rule and record no event. */

import type * as Page from "@thomasfosterau/effect-biz/Page";
import { Commands } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as AuthSql from "@thomasfosterau/effect-auth/sql";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";
import * as Repository from "../../Repository.js";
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
    },
    searchable: ["subject"],
  });
  const messages = yield* Repository.make({
    table: tables.messages,
    entity: Commands.messageEntity,
    filterable: { ticketId: "id", visibility: "text" },
  });

  return {
    tickets: {
      ...tickets,
      find: (query: Ticket.TicketQuery, request: Page.Request = {}) =>
        Effect.flatMap(
          Effect.provideService(conditionsOf(query), SqlClient.SqlClient, sql),
          (conditions) => tickets.findWhere(query, request, conditions),
        ),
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
