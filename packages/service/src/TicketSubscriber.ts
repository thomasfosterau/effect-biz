/**
 * What tickets do about other modules' events: subscribers for the host's
 * `Dispatcher`.
 *
 * See {@link repointMerged} for an example.
 *
 * @module
 */

import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as PartyEvent from "@thomasfosterau/effect-biz-party/PartyEvent";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Commands from "./internal/commands.js";
import { survivorOf } from "./internal/survivor.js";
import type * as Ticket from "./Ticket.js";
import * as TicketRepository from "./TicketRepository.js";

/** Every ticket that matches, read a page at a time. */
const findAll = (
  query: TicketRepository.TicketQuery,
  request: Page.Request = {},
): Effect.Effect<
  ReadonlyArray<Ticket.Ticket>,
  Effect.Error<ReturnType<TicketRepository.Port["find"]>>,
  Effect.Services<ReturnType<TicketRepository.Port["find"]>> | TicketRepository.TicketRepository
> =>
  Effect.gen(function* () {
    const tickets = yield* TicketRepository.TicketRepository;
    const { items, nextCursor } = yield* tickets.find(query, request);
    return Option.match(nextCursor, {
      onNone: () => Effect.succeed(items),
      onSome: (cursor) => Effect.map(findAll(query, { cursor }), Arr.prependAll(items)),
    });
  }).pipe(Effect.flatten);

/**
 * Moves the tickets of parties that were merged (`party.merged`) to the
 * party that has replaced them, as the requester and as the organisation, so
 * the customer's list holds them all. All of a merge's tickets move in one
 * unit of work. A merge into a party since merged itself moves them to the
 * last survivor, in whichever order the two events arrive.
 *
 * A message keeps the id of the party that wrote it, which `Parties.get`
 * answers with the survivor. An archived ticket stays as it is.
 *
 * Until it has run, the merged party's tickets are missing from the
 * survivor's.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 * import * as TicketRepository from "@thomasfosterau/effect-biz-service/TicketRepository";
 * import * as TicketSubscriber from "@thomasfosterau/effect-biz-service/TicketSubscriber";
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       TicketRepository.layerMemory,
 *       PartyRepository.layerMemory,
 *       Subscriber.layerInboxMemory,
 *       UnitOfWork.layerMemory,
 *       Outbox.layerMemory,
 *       Id.layerSequential,
 *     ),
 *   ),
 * );
 *
 * // Give it to `Dispatcher.layer(Effect.all([TicketSubscriber.repointMerged]))`.
 * const subscriber = Effect.runSync(TicketSubscriber.repointMerged.pipe(Effect.provide(layer)));
 * console.log(subscriber.name, subscriber.types); // "service.repoint-merged-parties" ["party.merged"]
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | TicketRepository.TicketRepository
    | PartyRepository.PartyRepository
    | EventRecorder.EventRecorder
  >
> = Subscriber.make("service.repoint-merged-parties", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const tickets = yield* TicketRepository.TicketRepository;
    const parties = yield* PartyRepository.PartyRepository;
    const { mergedIds } = payload;
    const { id: survivorId } = yield* survivorOf(parties, payload.partyId);
    const found = yield* Effect.forEach(
      Arr.flatMap(mergedIds, (id) => [{ requester: id }, { organisation: id }]),
      (query) => findAll(query),
      { concurrency: 1 },
    );
    const command = new Commands.Repoint({ mergedIds, survivorId });
    yield* Effect.forEach(
      Arr.dedupe(Arr.map(Arr.flatten(found), ({ id }) => id)),
      (id) => tickets.execute(Commands.aggregate, id, command),
      { concurrency: 1, discard: true },
    );
  }),
);
