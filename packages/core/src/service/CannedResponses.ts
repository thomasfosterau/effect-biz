/**
 * The canned response service, which a provider implements: the answers that
 * a company's staff share, and each filled in for a ticket.
 *
 * See {@link CannedResponses} for an example.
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
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as CannedResponse from "./CannedResponse.js";
import * as TicketAccess from "./TicketAccess.js";

/** What a caller may do with canned responses. */
export type { Verb };

/**
 * The actions this service authorises, on `CannedResponse::"<id>"` or
 * `CannedResponse::"*"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"canned-response", Verb> = Authorization.catalogue({
  resource: "canned-response",
  entityType: CannedResponse.ENTITY,
  verbs,
});

/** The canned response service's methods. */
export interface Service extends Omit<
  Crud<CannedResponse.CannedResponse, CannedResponse.CannedResponseId>,
  "find"
> {
  /** Creates a canned response of the current company. A queue named is an active one of it (`service.unknown-queue`). */
  readonly create: (
    input: CannedResponse.CreateInput,
  ) => Effect.Effect<
    CannedResponse.CannedResponse,
    CommandError | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a canned response. Queues named are active ones of its company (`service.unknown-queue`). */
  readonly update: (
    id: CannedResponse.CannedResponseId,
    input: CannedResponse.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    CannedResponse.CannedResponse,
    CommandError | BizError.BusinessRuleViolation,
    CallContext
  >;
  /** One page of the canned responses that a query matches. */
  readonly find: (
    query: CannedResponse.CannedResponseQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<CannedResponse.CannedResponse>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /**
   * A canned response filled in for a ticket, which `ticket:read` is asked
   * for too. It sends nothing. What there is no value for is a
   * `ValidationError` that names it: give the `requesterName` of a guest who
   * left none. An archived one is `InvalidTransition`, and one of another
   * company than the ticket's `NotFound`.
   */
  readonly draft: (
    id: CannedResponse.CannedResponseId,
    input: CannedResponse.DraftInput,
  ) => Effect.Effect<
    CannedResponse.Draft,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.NotFound
    | BizError.ValidationError
    | BizError.InvalidTransition,
    CallContext
  >;
}

/**
 * The {@link CannedResponses} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
 * import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
 * import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
 *
 * const answer = Effect.fn("answer")(function* (ticketId: Ticket.TicketId) {
 *   const responses = yield* CannedResponses.CannedResponses;
 *   const tickets = yield* Tickets.Tickets;
 *   const { id } = yield* responses.create({
 *     name: "Reset a password",
 *     body: "Hi {{requesterName}}, choose Forgot password on the sign-in page.",
 *   });
 *   const { body, articles } = yield* responses.draft(id, { ticketId });
 *   return yield* tickets.reply(ticketId, { body: `${body} Any trouble, tell us.`, articles });
 * });
 * console.log(typeof answer); // "function"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class CannedResponses extends Context.Service<CannedResponses, Service>()(
  "@effect-biz/service/CannedResponses/CannedResponses",
) {}

/** What a provider writes of {@link CannedResponses}: its methods, called only by those who may, with input that was checked. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizeTicket = authorizing(authorizer, TicketAccess.actions);
    return {
      create: Effect.fn("CannedResponses.create")(function* (raw) {
        const input = yield* validated(CannedResponse.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("CannedResponses.update")(function* (id, raw, version) {
        const input = yield* validated(CannedResponse.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("CannedResponses.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("CannedResponses.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("CannedResponses.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("CannedResponses.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      draft: Effect.fn("CannedResponses.draft")(function* (id, raw) {
        const input = yield* validated(CannedResponse.DraftInput, raw);
        yield* authorize("read", id);
        yield* authorizeTicket("read", input.ticketId);
        return yield* provider.draft(id, input);
      }),
    };
  });
