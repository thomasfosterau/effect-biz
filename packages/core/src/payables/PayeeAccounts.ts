/**
 * The service of payees' accounts, which a provider implements: the bank
 * accounts that the company pays into.
 *
 * Bank details are what a thief would change. So an account is never edited,
 * a second person verifies each one before it can be paid into, and its
 * numbers are shown only by {@link Service.reveal}, which has a permission of
 * its own and leaves an event.
 *
 * See {@link PayeeAccounts} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Identifier from "../Identifier.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Tenancy from "../Tenancy.js";
import * as PayeeAccount from "./PayeeAccount.js";

const verbs = ["add", "read", "list", "verify", "retire", "reveal"] as const;

/** What a caller may do with payees' accounts. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `PayeeAccount::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"payee-account", Verb> = Authorization.catalogue({
  resource: "payee-account",
  entityType: PayeeAccount.ENTITY,
  verbs,
});

/** What a command on an account fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

/** The service's methods. A command given a `version` refuses any other. */
export interface Service {
  /**
   * Enters an account of a payee, for the current company to pay into once it
   * is verified. It reads the payee as the caller (`party:read`). A number
   * that its scheme refuses is a `ValidationError` that does not repeat it.
   */
  readonly add: (
    input: PayeeAccount.AddInput,
  ) => Effect.Effect<
    PayeeAccount.PayeeAccount,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id. */
  readonly get: (
    id: PayeeAccount.PayeeAccountId,
  ) => Effect.Effect<
    PayeeAccount.PayeeAccount,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: PayeeAccount.PayeeAccountQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<PayeeAccount.PayeeAccount>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /**
   * Says that the account is the payee's, so that it may be paid into. Whoever
   * entered it may not (`payables.own-payee-account`), unless the host's
   * `PayablesSettings` allow it.
   */
  readonly verify: (
    id: PayeeAccount.PayeeAccountId,
    version?: number,
  ) => Effect.Effect<PayeeAccount.PayeeAccount, ChangeError, Parties.CallContext>;
  /** Stops an account from being paid into, for good. */
  readonly retire: (
    id: PayeeAccount.PayeeAccountId,
    version?: number,
  ) => Effect.Effect<PayeeAccount.PayeeAccount, ChangeError, Parties.CallContext>;
  /**
   * The account's name and numbers, for whoever may see them. It is recorded
   * (`payables.payee-account.revealed`) before they are given.
   */
  readonly reveal: (
    id: PayeeAccount.PayeeAccountId,
  ) => Effect.Effect<
    Redacted.Redacted<PayeeAccount.Details>,
    Parties.CommandError,
    Parties.CallContext
  >;
}

/**
 * The {@link PayeeAccounts} service.
 *
 * @example
 * ```ts
 * import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
 *
 * console.log(PayeeAccounts.actions.action("reveal")); // "payee-account:reveal"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PayeeAccounts extends Context.Service<PayeeAccounts, Service>()(
  "@effect-biz/payables/PayeeAccounts/PayeeAccounts",
) {}

/**
 * What a provider writes of {@link PayeeAccounts}. It keeps the caller's
 * permission in its signature, as it reads the payee in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input, its schemes and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer | Identifier.IdentifierSchemes> =>
  Effect.gen(function* () {
    const authorize = authorizing(yield* Auth.Authorizer.Authorizer, actions);
    const { parse } = yield* Identifier.IdentifierSchemes;
    const parsed = (field: "account" | "bank", identifier: Identifier.Identifier) =>
      Effect.mapError(Effect.fromResult(parse(identifier)), (error) =>
        BizError.at(error, ["details", field]),
      );

    return {
      add: Effect.fn("PayeeAccounts.add")(function* (raw) {
        const input = yield* validated(PayeeAccount.AddInput, raw);
        yield* authorize("add", "*");
        const { bank, ...given } = Redacted.value(input.details);
        const details = Redacted.make({
          ...given,
          account: yield* parsed("account", given.account),
          ...(bank !== undefined && { bank: yield* parsed("bank", bank) }),
        });
        return yield* provider.add({ ...input, details });
      }),
      get: Effect.fn("PayeeAccounts.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("PayeeAccounts.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      verify: Effect.fn("PayeeAccounts.verify")(function* (id, version) {
        yield* authorize("verify", id);
        return yield* provider.verify(id, version);
      }),
      retire: Effect.fn("PayeeAccounts.retire")(function* (id, version) {
        yield* authorize("retire", id);
        return yield* provider.retire(id, version);
      }),
      reveal: Effect.fn("PayeeAccounts.reveal")(function* (id) {
        yield* authorize("reveal", id);
        return yield* provider.reveal(id);
      }),
    };
  });
