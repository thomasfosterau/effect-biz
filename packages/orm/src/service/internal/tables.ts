/** The tables of support tickets, declared once. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as CannedResponse from "@thomasfosterau/effect-biz/service/CannedResponse";
import * as Queue from "@thomasfosterau/effect-biz/service/Queue";
import * as RoutingRules from "@thomasfosterau/effect-biz/service/RoutingRules";
import * as ResponseClock from "@thomasfosterau/effect-biz/service/ResponseClock";
import * as ResponseTargets from "@thomasfosterau/effect-biz/service/ResponseTargets";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { sql } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/** What errors call a {@link TurnRow}. */
export const TURN = "TicketQueueTurn";

/** Who had a queue's last turn. Two tickets that come to it at once take turns by its version. */
export class TurnRow extends Schema.Class<TurnRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/service/internal/tables/TurnRow",
)({
  id: Queue.QueueId,
  last: Party.Account,
  audit: Audit.AuditFields,
}) {}

/** The columns of tickets in the first version, which never change. */
const ticketColumns = (declare: Tables.Declare) => {
  const { fields } = Ticket.Ticket;
  return {
    companyId: declare.id(Tenancy.CompanyId),
    number: declare.text(NumberSequence.DocumentNumber),
    subject: declare.text(Schema.String),
    category: declare.text(Schema.String).nullable(),
    channel: declare.text(Ticket.Channel),
    priority: declare.text(Ticket.Priority),
    status: declare.text(Ticket.Status),
    requester: declare.json(Ticket.Requester),
    // Text, not a UUID: a read scope compares it with whatever id a policy names.
    organisationId: declare.text(Party.PartyId).nullable(),
    assignee: declare.json(Party.Account).nullable(),
    articles: declare.json(fields.articles),
    openedAt: declare.timestamp(),
    lastMessageAt: declare.timestamp(),
    milestones: declare.json(fields.milestones),
    lastMilestoneAt: declare.timestamp(),
    extensions: declare.json(Extension.Extensions),
  };
};

const declareTickets = (declare: Tables.Declare) => {
  const tickets = declare.entity("tickets", Ticket.TicketId, ticketColumns(declare));
  const { tenantId, id, requester, assignee, lastMessageAt } = tickets;
  return {
    tickets,
    indexes: [
      ...declare.findIndexes(tickets, { openedAt: "timestamp", lastMessageAt: "timestamp" }),
      declare.index(tickets, "number_idx", [tenantId, tickets.number, id]),
      declare.index(tickets, "status_idx", [tenantId, tickets.status, lastMessageAt, id]),
      // `./stores.ts` asks for these members of the JSON in the same words.
      declare.index(tickets, "requester_idx", [
        tenantId,
        sql`${requester} ->> 'partyId'`,
        lastMessageAt,
        id,
      ]),
      declare.index(tickets, "organisation_idx", [
        tenantId,
        tickets.organisationId,
        lastMessageAt,
        id,
      ]),
      declare.index(tickets, "assignee_idx", [
        tenantId,
        sql`${assignee} ->> 'type'`,
        sql`${assignee} ->> 'id'`,
        lastMessageAt,
        id,
      ]),
      declare.index(tickets, "guest_email_idx", [
        tenantId,
        sql`lower(${requester} -> 'guest' ->> 'email')`,
        id,
      ]),
      ...declare.extensionIndexes(tickets, tickets.extensions),
    ],
  };
};

const declareMessages = (declare: Tables.Declare) => {
  const messages = declare.entity("ticket_messages", Ticket.TicketMessageId, {
    ticketId: declare.id(Ticket.TicketId),
    author: declare.json(Ticket.Author),
    visibility: declare.text(Ticket.Visibility),
    body: declare.text(Schema.String),
  });
  return { messages, indexes: declare.findIndexes(messages, { ticketId: "id" }) };
};

/** What the first version declares, which never changes. */
const first = Tables.make((declare) => {
  const { tickets, indexes } = declareTickets(declare);
  const { messages, indexes: ofMessages } = declareMessages(declare);
  return { tickets, messages, indexes: [...indexes, ...ofMessages] };
});

/** The columns of tickets in the second version, which never change. */
const queuedColumns = (declare: Tables.Declare) => ({
  ...ticketColumns(declare),
  language: declare.text(Ticket.Language).nullable(),
  queueId: declare.id(Queue.QueueId).nullable(),
});

/** What the second version adds, which never changes. */
const second = Tables.make((declare) => {
  const tickets = declare.entity("tickets", Ticket.TicketId, queuedColumns(declare));
  const queues = declare.entity("ticket_queues", Queue.QueueId, {
    companyId: declare.id(Tenancy.CompanyId),
    name: declare.text(Queue.Queue.fields.name),
    members: declare.json(Queue.Queue.fields.members),
    assignment: declare.text(Queue.Assignment),
  });
  const routing = declare.entity("ticket_routing", RoutingRules.RoutingId, {
    companyId: declare.id(Tenancy.CompanyId),
    rules: declare.json(RoutingRules.RoutingRules.fields.rules),
    defaultQueueId: declare.id(Queue.QueueId).nullable(),
  });
  return {
    tickets,
    queues,
    routing,
    turns: declare.entity("ticket_queue_turns", Queue.QueueId, {
      last: declare.json(Party.Account),
    }),
    added: [
      declare.index(tickets, "queue_idx", [
        tickets.tenantId,
        tickets.queueId,
        tickets.lastMessageAt,
        tickets.id,
      ]),
      ...declare.findIndexes(queues, { name: "text" }),
      declare.index(routing, "company_key", [routing.tenantId, routing.companyId], {
        unique: true,
      }),
    ],
  };
});

/** The tables of the second version, which never change. */
const queued = Effect.zipWith(first, second, ({ messages, indexes }, { added, ...now }) => ({
  ...now,
  messages,
  indexes: [...indexes, ...added],
}));

/** The columns of tickets in the third version, which never change. */
const targetedColumns = (declare: Tables.Declare) => ({
  ...queuedColumns(declare),
  clocks: declare.json(ResponseClock.Clocks).nullable(),
  dueAt: declare.timestamp().nullable(),
  alertAt: declare.timestamp().nullable(),
});

/** The columns of tickets in the fourth version, which never change. */
const ratedColumns = (declare: Tables.Declare) => ({
  ...targetedColumns(declare),
  rating: declare.json(Ticket.Rating).nullable(),
});

/** What the third version adds, which never changes. */
const third = Tables.make((declare) => {
  const tickets = declare.entity("tickets", Ticket.TicketId, targetedColumns(declare));
  const targets = declare.entity("ticket_targets", ResponseTargets.TargetsId, {
    companyId: declare.id(Tenancy.CompanyId),
    hours: declare.json(ResponseTargets.ResponseTargets.fields.hours),
    targets: declare.json(ResponseTargets.ResponseTargets.fields.targets),
  });
  return {
    tickets,
    targets,
    added: [
      declare.index(tickets, "due_at_idx", [
        tickets.tenantId,
        declare.optionalKey(tickets.dueAt),
        tickets.id,
      ]),
      declare.index(tickets, "alert_at_idx", [
        tickets.tenantId,
        declare.optionalKey(tickets.alertAt),
        tickets.id,
      ]),
      declare.index(targets, "company_key", [targets.tenantId, targets.companyId], {
        unique: true,
      }),
    ],
  };
});

/** The tables of the third version, which never change. */
const targeted = Effect.zipWith(queued, third, ({ indexes, ...before }, { added, ...now }) => ({
  ...before,
  ...now,
  indexes: [...indexes, ...added],
}));

/** What the fourth version adds, which never changes. */
const fourth = Tables.make((declare) => {
  const responses = declare.entity("ticket_canned_responses", CannedResponse.CannedResponseId, {
    companyId: declare.id(Tenancy.CompanyId),
    name: declare.text(CannedResponse.CannedResponse.fields.name),
    body: declare.text(CannedResponse.CannedResponse.fields.body),
    articles: declare.json(CannedResponse.CannedResponse.fields.articles),
    queueIds: declare.json(CannedResponse.CannedResponse.fields.queueIds),
  });
  return {
    tickets: declare.entity("tickets", Ticket.TicketId, ratedColumns(declare)),
    responses,
    added: declare.findIndexes(responses, { name: "text" }),
  };
});

/** The tables of the fourth version, which never change. */
const rated = Effect.zipWith(targeted, fourth, ({ indexes, ...before }, { added, ...now }) => ({
  ...before,
  ...now,
  indexes: [...indexes, ...added],
}));

const fifth = Tables.make((declare) => {
  // Every record on a ticket, for the tickets that one is on.
  const records = declare.table("ticket_records", {
    tenantId: declare.id(Tenancy.TenantId),
    ticketId: declare.id(Ticket.TicketId),
    type: declare.text(Schema.String),
    recordId: declare.text(Schema.String),
    system: declare.text(Schema.String).nullable(),
  });
  return {
    tickets: declare.entity("tickets", Ticket.TicketId, {
      ...ratedColumns(declare),
      records: declare.json(Ticket.Records).nullable(),
    }),
    records,
    added: [
      declare.index(records, "ticket_idx", [records.tenantId, records.ticketId]),
      declare.index(records, "record_idx", [records.tenantId, records.type, records.recordId]),
    ],
  };
});

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(rated, fifth, ({ indexes, ...before }, { added, ...now }) => ({
  ...before,
  ...now,
  indexes: [...indexes, ...added],
}));

/** The migrations that make them. */
export const module = Migrations.make({
  name: "service",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_service",
      declared: Effect.map(first, ({ tickets, messages, indexes }) => [
        tickets,
        messages,
        ...indexes,
      ]),
    },
    {
      id: "0002_add_queues",
      declared: Effect.map(queued, ({ tickets, messages, queues, routing, turns, indexes }) => [
        tickets,
        messages,
        queues,
        routing,
        turns,
        ...indexes,
      ]),
    },
    {
      id: "0003_add_response_targets",
      declared: Effect.map(targeted, ({ indexes, ...declared }) => [
        declared.tickets,
        declared.messages,
        declared.queues,
        declared.routing,
        declared.turns,
        declared.targets,
        ...indexes,
      ]),
    },
    {
      id: "0004_add_canned_responses_and_ratings",
      declared: Effect.map(rated, ({ indexes, ...declared }) => [
        declared.tickets,
        declared.messages,
        declared.queues,
        declared.routing,
        declared.turns,
        declared.targets,
        declared.responses,
        ...indexes,
      ]),
    },
    {
      id: "0005_add_records",
      declared: Effect.map(tables, ({ indexes, ...declared }) => [
        declared.tickets,
        declared.messages,
        declared.queues,
        declared.routing,
        declared.turns,
        declared.targets,
        declared.responses,
        declared.records,
        ...indexes,
      ]),
    },
  ],
});
