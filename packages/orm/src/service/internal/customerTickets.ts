/** What `CustomerTickets` does, over the stores: it returns the customer's views alone. */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import { messageView, ticketView } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Desk from "./desk.js";

/** What `CustomerTickets` calls. */
export const customerTickets = Effect.map(
  Desk.dependencies,
  (dependencies): CustomerTickets.Implementation => {
    const { tickets } = dependencies.stores;
    const desk = Desk.deskOf(dependencies);

    /** The person the customer's account is linked to. */
    const customer = Effect.flatMap(
      desk.currentParty(),
      Effect.fromOption(
        () =>
          new BizError.BusinessRuleViolation({
            code: "service.no-linked-party",
            reason: "The account is linked to no person",
          }),
      ),
    );

    return {
      open: Effect.fnUntraced(function* (input) {
        const party = yield* customer;
        const { organisationId } = input;
        if (
          organisationId !== undefined &&
          !Array.some(
            party.relationships,
            ({ kind, partyId }) => kind === "contact-of" && partyId === organisationId,
          )
        ) {
          return yield* new BizError.BusinessRuleViolation({
            code: "service.not-a-contact",
            reason: "The customer is not a contact of that organisation",
          });
        }
        const ticket = yield* desk.open({
          requester: new Ticket.PartyRequester({ partyId: party.id, guest: Option.none() }),
          organisationId: Option.fromUndefinedOr(organisationId),
          subject: input.subject,
          message: input.message,
          category: Option.fromUndefinedOr(input.category),
          language: Option.fromUndefinedOr(input.language),
          channel: input.channel ?? "web",
          priority: "normal",
          viewedArticles: input.viewedArticles ?? [],
          extensions: {},
          attachments: input.attachments ?? [],
        });

        return ticketView(ticket);
      }),
      get: (id) => Effect.map(tickets.get(id), ticketView),
      find: Effect.fnUntraced(function* (query, request) {
        const { visibleTo, status, organisationId, search, latest = "answered" } = query;
        const { items, nextCursor } = yield* tickets.find(
          {
            visibleTo,
            sort: [
              { field: latest === "answered" ? "lastMessageAt" : "openedAt", direction: "desc" },
            ],
            ...(status && { in: { status } }),
            ...(organisationId && { organisation: organisationId }),
            ...(search !== undefined && { search }),
          },
          request,
        );

        return { items: Array.map(items, ticketView), nextCursor };
      }),
      messages: Effect.fnUntraced(function* (id, request) {
        const { items, nextCursor } = yield* desk.listMessages(
          { eq: { ticketId: id, visibility: "customer" } },
          request,
        );

        return { items: Array.map(items, messageView), nextCursor };
      }),
      attachment: (id, attachmentId) =>
        desk.download(id, attachmentId, ({ visibility }) => visibility === "customer"),
      reply: Effect.fnUntraced(function* (id, input) {
        const { id: partyId } = yield* customer;

        return messageView(
          yield* desk.reply(
            id,
            input,
            () => new Ticket.Customer({ partyId: Option.some(partyId) }),
          ),
        );
      }),
      rate: Effect.fnUntraced(function* (id, input) {
        const { id: partyId } = yield* customer;

        return ticketView(yield* desk.rate(id, input, Option.some(partyId)));
      }),
    };
  },
);
