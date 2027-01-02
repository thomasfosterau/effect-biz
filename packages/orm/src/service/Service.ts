/**
 * Support tickets that are kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/service`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, {@link layer}
 * the services over them, and {@link resolver} what lets a policy read a
 * ticket.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import { serviceLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import { TicketStores, type WithoutTickets } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";
import { customerTickets } from "./internal/customerTickets.js";
import { queues, routing } from "./internal/queues.js";
import { responses } from "./internal/responses.js";
import { targets } from "./internal/targets.js";
import { tickets } from "./internal/tickets.js";
import * as Auth from "@thomasfosterau/effect-auth";
import type * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import type * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import { entityOf } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";
import * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import type * as Migrator from "../sql/Migrator.js";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The services of support tickets. */
export type Services =
  | Tickets.Tickets
  | CustomerTickets.CustomerTickets
  | Queues.Queues
  | CannedResponses.CannedResponses
  | TicketRouting.TicketRouting
  | TicketTargets.TicketTargets;

/** The database, and what tickets ask the host for. */
export type Dependencies =
  | WithoutTickets<never>
  | UnitOfWork.UnitOfWork
  | Attachments.Attachments
  | Auth.Authorizer.Authorizer
  | Auth.Authorizer.EntityResolver
  | EventRecorder.EventRecorder
  | Extension.ExtensionRegistry
  | HolidayCalendar.HolidayCalendars
  | Id.IdGenerator
  | NumberSequence.NumberSequences
  | Parties.Parties
  | Profiles.Profiles;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = serviceLookUp;

/**
 * The tables of tickets, for `Migrator.run`: list it with
 * `Foundation.module`.
 */
export const module: Migrator.Module = Internal.module;

const isTicketId = Schema.is(Ticket.TicketId);

/** The tenant a decision is made under. effect-auth's resolver declares no requirements, so its absence is a failure. */
const currentTenant = Effect.flatMap(Effect.serviceOption(Tenancy.TenantContext), (context) =>
  Effect.fromOption(
    context,
    () => new Auth.Errors.AuthError({ message: "A ticket is resolved under a tenant" }),
  ),
);

/**
 * An effect-auth resolver for tickets, for `Authorization.composeResolvers`:
 * `{ Ticket: yield* Service.resolver }`. A policy may read a ticket's
 * `requester` and `organisation` (parties), `assignee`, `queue`, `status`,
 * `channel` and `priority`.
 */
export const resolver: Effect.Effect<
  Authorization.Resolver,
  never,
  WithoutTickets<never>
> = Effect.map(TicketStores.from("tickets"), (repository): Authorization.Resolver => ({
  resolve: Effect.fn("Service.resolve")(function* (refs) {
    const tenant = yield* currentTenant;
    // `Ticket::"*"`, which a list is authorised on, is no ticket.
    const ids = Array.getSomes(Array.map(refs, ({ id }) => Option.liftPredicate(id, isTicketId)));
    const found = yield* repository.getMany(ids).pipe(
      Effect.provideService(Tenancy.TenantContext, tenant),
      Effect.mapError(
        () =>
          new Auth.Errors.AuthError({ message: "The tickets could not be read to resolve one" }),
      ),
    );

    return Array.map(found, entityOf);
  }),
})).pipe(TicketStores.provide);

/**
 * The services of support tickets, over the tables of {@link module}.
 *
 * It needs the `EntityResolver` that the `Authorizer` was given: its `User`
 * (or whatever the host calls an account) is the party module's
 * `PartyAccess.resolver`, and its `Ticket` is {@link resolver}. Give the
 * customers' `policies` where they are not `TicketAccess.policies`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses tickets.
 * export const migrate = Migrator.run([Foundation.module, Service.module]);
 *
 * console.log(Service.module.name, Layer.isLayer(Service.layer()), Effect.isEffect(migrate));
 * // "service" true true
 * ```
 */
export const layer = (
  options?: CustomerTickets.Options,
): Layer.Layer<Services, never, Dependencies> =>
  Layer.mergeAll(
    Layer.effect(Queues.Queues, Effect.flatMap(queues, Queues.make)),
    Layer.effect(CannedResponses.CannedResponses, Effect.flatMap(responses, CannedResponses.make)),
    Layer.effect(TicketRouting.TicketRouting, Effect.flatMap(routing, TicketRouting.make)),
    Layer.effect(TicketTargets.TicketTargets, Effect.flatMap(targets, TicketTargets.make)),
    Layer.effect(Tickets.Tickets, Effect.flatMap(tickets, Tickets.make)),
    Layer.effect(
      CustomerTickets.CustomerTickets,
      Effect.flatMap(customerTickets, (provider) => CustomerTickets.make(provider, options)),
    ),
  ).pipe(Layer.provide(TicketStores.layer));
