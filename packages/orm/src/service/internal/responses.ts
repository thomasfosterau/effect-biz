/** What `CannedResponses` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as CannedResponse from "@thomasfosterau/effect-biz/service/CannedResponse";
import * as CannedResponseEvent from "@thomasfosterau/effect-biz/service/CannedResponseEvent";
import type * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import { partiesAs } from "../../party/internal/reading.js";
import { serviceLookUp } from "./lookUp.js";
import { checkQueues } from "./queues.js";
import { TicketStores } from "./stores.js";

const dependencies = Effect.all(
  {
    stores: Effect.service(TicketStores),
    parties: partiesAs(serviceLookUp),
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

/** What `CannedResponses` calls. */
export const responses = Effect.map(
  dependencies,
  ({ stores, parties, tools }): CannedResponses.Implementation => {
    const { transact, insert, change, generate, ...common } = lifecycle(tools, {
      entity: CannedResponse.ENTITY,
      repository: stores.responses,
      events: CannedResponseEvent,
      payload: CannedResponseEvent.payloadOf,
    });

    /** What a ticket calls whoever asked. */
    const nameOf = (requester: Ticket.Requester) =>
      Match.valueTags(requester, {
        GuestRequester: ({ guest }) => Effect.succeed(guest.name),
        PartyRequester: ({ partyId }) =>
          Effect.map(parties.get(partyId), ({ displayName }) => Option.some(displayName)),
      });

    return {
      ...common,
      create: Effect.fnUntraced(function* ({ name, body, articles = [], queueIds = [] }) {
        const response = new CannedResponse.CannedResponse({
          id: yield* generate(CannedResponse.CannedResponseId),
          companyId: yield* Tenancy.currentCompany,
          name,
          body,
          articles,
          queueIds: Array.dedupe(queueIds),
          audit: yield* Audit.created,
        });
        return yield* transact(
          Effect.andThen(
            checkQueues(stores.queues, response.companyId, response.queueIds),
            insert(response),
          ),
        );
      }),
      update: (id, { queueIds, ...input }, version) =>
        change(
          id,
          Option.fromUndefinedOr(version),
          Effect.fnUntraced(function* (current) {
            yield* checkQueues(stores.queues, current.companyId, queueIds ?? []);

            return new CannedResponse.CannedResponse(
              patched(current, {
                ...input,
                ...(queueIds !== undefined && { queueIds: Array.dedupe(queueIds) }),
              }),
            );
          }),
        ),
      draft: Effect.fnUntraced(function* (id, { ticketId, requesterName }) {
        const response = yield* stores.responses.get(id);
        const ticket = yield* stores.tickets.get(ticketId);
        if (response.companyId !== ticket.companyId) {
          return yield* new BizError.NotFound({ entity: CannedResponse.ENTITY, id });
        }
        if (Audit.isArchived(response)) {
          return yield* new BizError.InvalidTransition({
            entity: CannedResponse.ENTITY,
            id,
            from: "archived",
            command: "draft",
          });
        }
        const name =
          requesterName === undefined
            ? yield* nameOf(ticket.requester)
            : Option.some(requesterName);
        return yield* Effect.fromResult(
          CannedResponse.fillIn(response, {
            ticketNumber: ticket.number,
            ...(Option.isSome(name) && { requesterName: name.value }),
          }),
        );
      }),
    };
  },
);
