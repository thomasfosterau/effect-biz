import * as CustomerTickets from "../CustomerTickets.js";
import * as Ticket from "../Ticket.js";
import * as Array from "effect/Array";

/** A ticket as its customer sees it. */
export const ticketView = (ticket: Ticket.Ticket): CustomerTickets.CustomerTicket =>
  new CustomerTickets.CustomerTicket({
    id: ticket.id,
    number: ticket.number,
    subject: ticket.subject,
    category: ticket.category,
    status: ticket.status,
    requesterId: Ticket.requesterPartyId(ticket.requester),
    organisationId: ticket.organisationId,
    articles: ticket.articles,
    records: Array.map(Ticket.recordsOf(ticket), ({ record }) => record),
    rating: ticket.rating,
    openedAt: ticket.openedAt,
    lastMessageAt: ticket.lastMessageAt,
  });

/** A message as its customer sees it. */
export const messageView = ({
  id,
  author,
  body,
  attachments,
  audit,
}: Ticket.MessageWithAttachments): CustomerTickets.CustomerMessage =>
  new CustomerTickets.CustomerMessage({
    id,
    by: Ticket.sideOf(author),
    body,
    attachments,
    sentAt: audit.createdAt,
  });
