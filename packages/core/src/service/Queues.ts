/**
 * The queue service, which a provider implements: the teams that a company's
 * tickets are shared between.
 *
 * See {@link Queues} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Queue from "./Queue.js";

/** What a caller may do with queues. */
export type { Verb };

/**
 * The actions this service authorises, on `TicketQueue::"<id>"` or
 * `TicketQueue::"*"`, for the host's `AuthorizationModel`. Being a member of a
 * queue grants nothing by itself.
 */
export const actions: Authorization.Catalogue<"ticket-queue", Verb> = Authorization.catalogue({
  resource: "ticket-queue",
  entityType: Queue.ENTITY,
  verbs,
});

/** The queue service's methods. */
export interface Service extends Omit<Crud<Queue.Queue, Queue.QueueId>, "archive"> {
  /** Creates a queue of the current company. */
  readonly create: (
    input: Queue.CreateInput,
  ) => Effect.Effect<Queue.Queue, CommandError, CallContext | Tenancy.CompanyContext>;
  /** Changes a queue. The tickets in it stay with whoever has them. */
  readonly update: (
    id: Queue.QueueId,
    input: Queue.UpdateInput,
    version?: number,
  ) => Effect.Effect<Queue.Queue, CommandError, CallContext>;
  /**
   * Archives a queue, which then takes no more tickets; those in it stay.
   * One that the company's routing rules name is `service.queue-in-use`.
   */
  readonly archive: (
    id: Queue.QueueId,
    version?: number,
  ) => Effect.Effect<Queue.Queue, CommandError | BizError.BusinessRuleViolation, CallContext>;
}

/**
 * The {@link Queues} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
 *
 * const billing = Effect.gen(function* () {
 *   const queues = yield* Queues.Queues;
 *   return yield* queues.create({
 *     name: "Billing",
 *     members: [
 *       { type: "User", id: "ana" },
 *       { type: "User", id: "lee" },
 *     ],
 *     assignment: "in-turn",
 *   });
 * });
 * console.log(Effect.isEffect(billing)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Queues extends Context.Service<Queues, Service>()(
  "@effect-biz/service/Queues/Queues",
) {}

/** What a provider writes of {@link Queues}: its methods, called only by those who may, with input that was checked. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Queues.create")(function* (raw) {
        const input = yield* validated(Queue.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Queues.update")(function* (id, raw, version) {
        const input = yield* validated(Queue.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("Queues.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Queues.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("Queues.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Queues.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
