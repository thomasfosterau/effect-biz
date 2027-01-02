/**
 * What tickets do about other modules' events: subscribers for the host's
 * `Dispatcher`.
 *
 * See {@link repointMerged} for an example.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import { partiesAs, profilesAs } from "../party/internal/reading.js";
import { serviceLookUp } from "./internal/lookUp.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import type * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { TicketStores, type WithoutTickets } from "./internal/stores.js";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import { Commands } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import type * as Queue from "@thomasfosterau/effect-biz/service/Queue";
import * as RoutingRules from "@thomasfosterau/effect-biz/service/RoutingRules";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketEvent from "@thomasfosterau/effect-biz/service/TicketEvent";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Option from "effect/Option";
import { queueing } from "./internal/queueing.js";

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
 * import { Effect } from "effect";
 * import * as TicketSubscriber from "@thomasfosterau/effect-biz-orm/service/TicketSubscriber";
 *
 * // Give it to `Dispatcher.layer(subscribers)`.
 * export const subscribers = Effect.all([TicketSubscriber.repointMerged], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(subscribers)); // true
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutTickets<never> | EventRecorder.EventRecorder> | Parties.Parties
> = Subscriber.make("service.repoint-merged-parties", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const tickets = yield* TicketStores.from("tickets");
    const parties = yield* partiesAs(serviceLookUp);
    const { mergedIds } = payload;
    const { id: survivorId } = yield* parties.get(payload.partyId);
    const found = yield* Effect.forEach(
      Array.flatMap(mergedIds, (id) => [{ requester: id }, { organisation: id }]),
      (query) => everyPage((page) => tickets.find(query, page)),
      { concurrency: 1 },
    );
    const command = new Commands.Repoint({ mergedIds, survivorId });
    yield* Effect.forEach(
      Array.dedupe(Array.map(Array.flatten(found), ({ id }) => id)),
      (id) => tickets.execute(Commands.aggregate, id, command),
      { concurrency: 1, discard: true },
    );
  }),
).pipe(TicketStores.provide);

/** The group that a party's profile with a company puts them in. */
const groupOf = Effect.fnUntraced(function* (
  companyId: Tenancy.CompanyId,
  partyId: Option.Option<Party.PartyId>,
) {
  const profiles = yield* profilesAs(serviceLookUp);
  const profile = yield* Effect.transposeOption(
    Option.map(partyId, (id) => profiles.customerOf(companyId, id)),
  );

  return Option.flatMap(Option.flatten(profile), ({ group }) => group);
});

/**
 * Puts each new ticket (`service.ticket.opened`) in the queue that the
 * company's routing rules send it to, and gives it to whoever the queue
 * does. It does so once: a ticket that staff have put in a queue meanwhile
 * stays there, and whoever they gave it to keeps it. A rule of an archived
 * queue is passed over. A company that has set no rules has its tickets in
 * no queue.
 *
 * The customer's group is that of the organisation's profile, or else of the
 * requester's. A guest is in none, whoever has their address.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as TicketSubscriber from "@thomasfosterau/effect-biz-orm/service/TicketSubscriber";
 *
 * // Give it to `Dispatcher.layer(subscribers)`.
 * export const subscribers = Effect.all([TicketSubscriber.routeOpened], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(subscribers)); // true
 * ```
 */
export const routeOpened: Effect.Effect<
  Subscriber.Subscriber,
  never,
  | Subscriber.Requirements<WithoutTickets<never> | EventRecorder.EventRecorder>
  | Parties.Parties
  | Profiles.Profiles
> = Subscriber.make("service.route-opened-tickets", [TicketEvent.Opened], ({ payload }) =>
  Effect.gen(function* () {
    const stores = yield* TicketStores;
    const ticket = yield* stores.tickets.get(payload.ticketId);
    const { companyId, organisationId } = ticket;
    if (Audit.isArchived(ticket) || Option.isSome(ticket.queueId)) return;
    const configured = yield* stores.routingOf(companyId);
    if (Option.isNone(configured)) return;
    const active = yield* everyPage((page) => stores.queues.find({ eq: { companyId } }, page));
    const queueOf = (id: Queue.QueueId) => Array.findFirst(active, (queue) => queue.id === id);
    const ofOrganisation = yield* groupOf(companyId, organisationId);
    const customerGroup = Option.isSome(ofOrganisation)
      ? ofOrganisation
      : yield* groupOf(companyId, Ticket.requesterPartyId(ticket.requester));
    const { category, channel, priority, language } = ticket;
    const route = RoutingRules.queueFor(
      {
        rules: Array.filter(configured.value.rules, ({ queueId }) =>
          Option.isSome(queueOf(queueId)),
        ),
        defaultQueueId: configured.value.defaultQueueId,
      },
      { category, channel, priority, language, customerGroup },
    );
    const queue = Option.flatMap(route, ({ queueId }) => queueOf(queueId));
    if (Option.isNone(queue)) return;
    yield* stores.tickets.execute(
      Commands.aggregate,
      ticket.id,
      new Commands.Enqueue({
        queueId: queue.value.id,
        ruleId: Option.flatMap(route, ({ ruleId }) => ruleId),
        assignee: yield* queueing(stores).assigneeIn(queue.value, ticket, "anybody"),
      }),
      ticket.audit.version,
    );
  }),
).pipe(TicketStores.provide);

const isMessageId = Schema.is(Ticket.TicketMessageId);

/**
 * The events of core's `Attachments` for `AuditTrail.subscriber`, which put
 * a file sent with a message, or erased from one, in its ticket's trail too.
 * Give them beside `Attachments.auditTrail`, which puts it in the message's.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
 * import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
 * import * as TicketSubscriber from "@thomasfosterau/effect-biz-orm/service/TicketSubscriber";
 *
 * // Give it to `Dispatcher.layer(Effect.all([auditTrail]))`.
 * export const auditTrail = Effect.flatMap(TicketSubscriber.attachmentTrail, (ofTickets) =>
 *   AuditTrail.subscriber([...Attachments.auditTrail, ...ofTickets]),
 * );
 *
 * console.log(Effect.isEffect(auditTrail)); // true
 * ```
 */
export const attachmentTrail: Effect.Effect<
  ReadonlyArray<AuditTrail.Tracked>,
  never,
  WithoutTickets<never>
> = Effect.map(TicketStores.from("messages"), (messages) => {
  const touches = ({ entityKind, entityId }: EntityRef.EntityRef) =>
    entityKind === Ticket.MESSAGE_ENTITY && isMessageId(entityId)
      ? messages.get(entityId).pipe(
          Effect.map(({ ticketId }) => [{ entityKind: Ticket.ENTITY, entityId: ticketId }]),
          Effect.catchTag("NotFound", () => Effect.succeed([])),
        )
      : [];
  return [
    AuditTrail.tracked(Attachments.Added, { touches }),
    AuditTrail.tracked(Attachments.Erased, { touches }),
  ];
}).pipe(TicketStores.provide);
