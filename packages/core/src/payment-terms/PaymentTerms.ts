/**
 * The payment terms service, which a provider implements: keeps the terms a
 * tenant's documents name by their code, and says when a document is due.
 *
 * See {@link PaymentTerms} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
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
import * as Money from "../Money.js";
import type * as Provider from "../Provider.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as PaymentTerm from "./PaymentTerm.js";

/** What a caller may do with payment terms. */
export type { Verb };

/** The actions this service authorises, on `PaymentTerm::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"payment-term", Verb> = Authorization.catalogue({
  resource: "payment-term",
  entityType: PaymentTerm.ENTITY,
  verbs,
});

/** What a caller names payment terms by, and what they are asked about. */
export const ScheduleRequest = Schema.Struct({
  /** The code of the terms. */
  code: PaymentTerm.Code,
  ...PaymentTerm.ScheduleInput.fields,
});

/** What a caller names payment terms by, and what they are asked about. */
export type ScheduleRequest = typeof ScheduleRequest.Type;

/** What a provider keeps and answers. */
interface Stored extends Crud<PaymentTerm.PaymentTerm, PaymentTerm.PaymentTermId> {
  /** Creates payment terms. A code that others have, archived or not, is `AlreadyExists`. */
  readonly create: (
    input: PaymentTerm.CreateInput,
  ) => Effect.Effect<
    PaymentTerm.PaymentTerm,
    Exclude<CommandError, BizError.NotFound | BizError.InvalidTransition> | BizError.AlreadyExists,
    CallContext
  >;
  /**
   * The terms of a code, archived or not, whatever its case. A code that no
   * terms have is a `payment-terms.unknown-code` violation.
   */
  readonly named: (
    code: PaymentTerm.Code,
  ) => Effect.Effect<
    PaymentTerm.PaymentTerm,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.BusinessRuleViolation,
    CallContext
  >;
  /** Changes payment terms, for documents scheduled from now on. */
  readonly update: (
    id: PaymentTerm.PaymentTermId,
    input: PaymentTerm.UpdateInput,
    version?: number,
  ) => Effect.Effect<PaymentTerm.PaymentTerm, CommandError, CallContext>;
}

/** The payment terms service's methods. */
export interface Service extends Stored {
  /**
   * When a document is to be paid under the terms of a code: see
   * `PaymentTerm.schedule`. The total is in whole minor units of its
   * currency, or is rounded to them, half to even.
   */
  readonly schedule: (
    input: ScheduleRequest,
  ) => Effect.Effect<PaymentTerm.Schedule, Effect.Error<ReturnType<Stored["named"]>>, CallContext>;
}

/**
 * The {@link PaymentTerms} service.
 *
 * @example
 * ```ts
 * import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
 *
 * console.log(PaymentTerms.actions.action("create")); // "payment-term:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PaymentTerms extends Context.Service<PaymentTerms, Service>()(
  "@effect-biz/payment-terms/PaymentTerms/PaymentTerms",
) {}

/** What a provider writes of {@link PaymentTerms}. */
export type Implementation = Provider.Methods<Stored>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("PaymentTerms.create")(function* (raw) {
        const input = yield* validated(PaymentTerm.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      named: Effect.fn("PaymentTerms.named")(function* (raw) {
        const code = yield* validated(PaymentTerm.Code, raw);
        yield* authorize("read", "*");
        return yield* provider.named(code);
      }),
      schedule: Effect.fn("PaymentTerms.schedule")(function* (raw) {
        const { code, ...input } = yield* validated(ScheduleRequest, raw);
        yield* authorize("read", "*");
        const terms = yield* provider.named(code);
        return yield* Effect.fromResult(
          PaymentTerm.schedule(terms, input, Money.halfEven(input.total.currency)),
        );
      }),
      update: Effect.fn("PaymentTerms.update")(function* (id, raw, version) {
        const input = yield* validated(PaymentTerm.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("PaymentTerms.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("PaymentTerms.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("PaymentTerms.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("PaymentTerms.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
