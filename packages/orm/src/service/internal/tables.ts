/** The tables of support tickets, declared once. */

import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { sql } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const declareTickets = (declare: Tables.Declare) => {
  const { fields } = Ticket.Ticket;
  const tickets = declare.entity("tickets", Ticket.TicketId, {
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
  });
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

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const { tickets, indexes } = declareTickets(declare);
  const { messages, indexes: ofMessages } = declareMessages(declare);
  return { tickets, messages, indexes: [...indexes, ...ofMessages] };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "service",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_service",
      declared: Effect.map(tables, ({ tickets, messages, indexes }) => [
        tickets,
        messages,
        ...indexes,
      ]),
    },
  ],
});
