/**
 * The customer payments service, which a provider implements: it records what
 * customers paid and what was paid back to them, and takes that back.
 *
 * It moves no money. `Payments` takes a card online; this says what came of
 * it, or of a transfer, in the company's books.
 *
 * See {@link CustomerPayments} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Allocations from "./Allocations.js";
import * as CustomerPayment from "./CustomerPayment.js";
import * as Receivables from "./Receivables.js";

const verbs = ["record", "refund", "read", "list", "void"] as const;

/** What a caller may do with payments. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `CustomerPayment::"<id>"` or `CustomerPayment::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"customer-payment", Verb> = Authorization.catalogue({
  resource: "customer-payment",
  entityType: CustomerPayment.ENTITY,
  verbs,
});

type Recording = Effect.Effect<
  CustomerPayment.CustomerPayment,
  CommandError | BizError.BusinessRuleViolation,
  CallContext | Tenancy.CompanyContext
>;

/** The customer payments service's methods. */
export interface Service {
  /**
   * Records a payment that the current company received, as a credit of the
   * customer's, and sets it against what it is for. What is left stays on the
   * customer's account.
   *
   * One whose `externalKey` was recorded before is given back as it is, and
   * nothing more is recorded; the same key with another customer, kind or
   * amount is refused (`receivables.external-key-taken`).
   *
   * To say what it is for takes `allocation:create` too, and `receivable:read`
   * on each receivable that is named. What `Allocations` refuses is refused
   * here, and then nothing is recorded.
   */
  readonly record: (input: CustomerPayment.RecordInput) => Recording;
  /**
   * Records what the current company paid back to a customer, and sets it
   * against the credits that it is for. Whatever no credit covers is owed by
   * the customer again. Keys work as with `record`.
   */
  readonly refund: (input: CustomerPayment.RecordInput) => Recording;
  /**
   * Takes back a payment or a refund, as a transfer that the bank reversed.
   * What was set against it is undone, so an invoice that it paid is owed
   * again. It is not voided before its own day (`receivables.voided-early`).
   */
  readonly void: (
    id: CustomerPayment.CustomerPaymentId,
    input?: CustomerPayment.VoidInput,
    version?: number,
  ) => Effect.Effect<
    CustomerPayment.CustomerPayment,
    CommandError | BizError.BusinessRuleViolation,
    CallContext
  >;
  /** The one with this id. */
  readonly get: (
    id: CustomerPayment.CustomerPaymentId,
  ) => Effect.Effect<
    CustomerPayment.CustomerPayment,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: CustomerPayment.CustomerPaymentQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<CustomerPayment.CustomerPayment>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
}

/**
 * The {@link CustomerPayments} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import type * as Money from "@thomasfosterau/effect-biz/Money";
 * import type * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";
 *
 * // A transfer that says nothing of what it is for pays what was due first.
 * export const received = Effect.fnUntraced(function* (customerId: Party.PartyId, amount: Money.Money) {
 *   const payments = yield* CustomerPayments.CustomerPayments;
 *   return yield* payments.record({
 *     customerId,
 *     amount,
 *     method: "bank-transfer",
 *     allocatedTo: "earliest-due",
 *   });
 * });
 *
 * console.log(CustomerPayments.actions.action("refund")); // "customer-payment:refund"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class CustomerPayments extends Context.Service<CustomerPayments, Service>()(
  "@effect-biz/receivables/CustomerPayments/CustomerPayments",
) {}

/** What a provider writes of {@link CustomerPayments}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizeAllocation = authorizing(authorizer, Allocations.actions);
    const authorizeReceivable = authorizing(authorizer, Receivables.actions);

    /** Whether the caller may set it against what they say it is for. */
    const authorizeUse = Effect.fnUntraced(function* ({
      allocatedTo = [],
    }: CustomerPayment.RecordInput) {
      const named = allocatedTo === "earliest-due" ? Option.none() : Option.some(allocatedTo);
      if (Option.exists(named, Array.isReadonlyArrayEmpty)) return;
      yield* authorizeAllocation("create", "*");
      yield* Effect.forEach(
        Option.getOrElse(named, () => []),
        ({ receivableId }) => authorizeReceivable("read", receivableId),
        { concurrency: 1, discard: true },
      );
    });
    return {
      record: Effect.fn("CustomerPayments.record")(function* (raw) {
        const input = yield* validated(CustomerPayment.RecordInput, raw);
        yield* authorize("record", "*");
        yield* authorizeUse(input);
        return yield* provider.record(input);
      }),
      refund: Effect.fn("CustomerPayments.refund")(function* (raw) {
        const input = yield* validated(CustomerPayment.RecordInput, raw);
        yield* authorize("refund", "*");
        yield* authorizeUse(input);
        return yield* provider.refund(input);
      }),
      void: Effect.fn("CustomerPayments.void")(function* (id, raw = {}, version) {
        const input = yield* validated(CustomerPayment.VoidInput, raw);
        yield* authorize("void", id);
        return yield* provider.void(id, input, version);
      }),
      get: Effect.fn("CustomerPayments.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("CustomerPayments.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
