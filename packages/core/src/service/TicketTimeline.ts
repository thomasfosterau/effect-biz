/**
 * Tickets on a party's timeline: when each was opened, resolved, closed and
 * reopened.
 *
 * See {@link source} for an example.
 *
 * @module
 */

import type * as BizError from "../BizError.js";
import * as Page from "../Page.js";
import type * as Tenancy from "../Tenancy.js";
import * as TimelineSource from "../party/TimelineSource.js";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Ticket from "./Ticket.js";
import * as TicketRepository from "./TicketRepository.js";

const NAME = "service";

/** What a ticket shows on its parties' timelines: never what was written on it but its subject. */
const entriesOf = (ticket: Ticket.Ticket): ReadonlyArray<TimelineSource.TimelineEntry> =>
  Array.map(
    [
      { happened: "opened", at: ticket.openedAt },
      ...Array.map(ticket.milestones, ({ milestone, at }) => ({ happened: milestone, at })),
    ],
    ({ happened, at }, index) =>
      new TimelineSource.TimelineEntry({
        id: `${ticket.id}.${index}`,
        type: `${NAME}.ticket-${happened}`,
        at,
        title: `Ticket ${ticket.number} ${happened}`,
        detail: Option.some(ticket.subject),
        record: Option.some({ type: Ticket.ENTITY, id: ticket.id }),
      }),
  );

const read = (
  tickets: TicketRepository.Port,
  request: TimelineSource.Request,
): Effect.Effect<
  ReadonlyArray<TimelineSource.TimelineEntry>,
  BizError.Unavailable,
  Tenancy.TenantContext
> => {
  const { partyIds, at = {}, limit } = request;
  /** The latest entries of the tickets read: a shown page is complete once no ticket left can have a later one. */
  const from = (
    found: ReadonlyArray<TimelineSource.TimelineEntry>,
    cursor: Option.Option<Page.Cursor>,
  ): ReturnType<typeof read> =>
    Effect.gen(function* () {
      const { items, nextCursor } = yield* (
        tickets
          .find(
            {
              parties: partyIds,
              range: {
                // A ticket's entries are from when it was opened until its last milestone.
                openedAt: Struct.pick(at, ["lt", "lte"]),
                lastMilestoneAt: Struct.pick(at, ["gt", "gte"]),
              },
              sort: [{ field: "lastMilestoneAt", direction: "desc" }],
            },
            {
              limit: Math.min(Math.max(limit, Page.defaultLimit), Page.maxLimit),
              ...(Option.isSome(cursor) && { cursor: cursor.value }),
            },
          )
          // The query is this module's own.
          .pipe(Effect.catchTag("ValidationError", Effect.die))
      );
      const latest = yield* TimelineSource.fromEntries(NAME, () =>
        Effect.succeed([...found, ...Array.flatMap(items, entriesOf)]),
      ).read({ ...request, partyIds: Array.of(Array.headNonEmpty(partyIds)) });

      const isSettled = Option.exists(
        Option.all([Array.get(latest, limit - 1), Array.last(items)]),
        ([last, ticket]) => DateTime.isGreaterThan(last.at, ticket.lastMilestoneAt),
      );
      return isSettled || Option.isNone(nextCursor) ? latest : yield* from(latest, nextCursor);
    });
  return from([], Option.none());
};

/**
 * The tickets a party asked for, or that were asked for it as the
 * organisation, for the timeline: an entry `"service.ticket-opened"`,
 * `"service.ticket-resolved"`, `"service.ticket-closed"` or
 * `"service.ticket-reopened"` for each time that happened, whose record is
 * the ticket. No message is an entry, so an internal note never is.
 *
 * Whoever may read the timeline sees each ticket's number and subject,
 * whatever the policies on tickets say.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as TicketRepository from "@thomasfosterau/effect-biz/service/TicketRepository";
 * import * as TicketTimeline from "@thomasfosterau/effect-biz/service/TicketTimeline";
 *
 * // Give it to the CRM module's `Timeline.layer(Effect.all([TicketTimeline.source]))`.
 * const program = Effect.gen(function* () {
 *   const tickets = yield* TicketTimeline.source;
 *   const partyId = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac");
 *   return yield* tickets.read({ partyIds: [partyId], limit: 10 });
 * });
 *
 * const entries = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(TicketRepository.layerMemory),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * );
 * console.log(entries); // []
 * ```
 */
export const source: Effect.Effect<
  TimelineSource.TimelineSource,
  never,
  TicketRepository.TicketRepository
> = Effect.map(Effect.service(TicketRepository.TicketRepository), (tickets) => ({
  name: NAME,
  read: (request) => read(tickets, request),
}));
