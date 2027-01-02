/**
 * The balance service: what is in the current company's ledger, added up
 * from what was posted.
 *
 * A provider adds it up, and makes the service with {@link make}.
 *
 * See {@link Balances} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Tenancy from "../Tenancy.js";
import type * as Account from "./Account.js";
import * as Balance from "./Balance.js";
import type { LedgerContext, ReadError as AnyReadError } from "./internal/calling.js";

const verbs = ["read"] as const;

/** What a caller may do with balances. */
export type Verb = (typeof verbs)[number];

/** The kind of entity that {@link actions} are on: a company's ledger, by the company's id. */
export const ENTITY = "Ledger";

/** The actions this service authorises, on `Ledger::"<company id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"ledger", Verb> = Authorization.catalogue({
  resource: "ledger",
  entityType: ENTITY,
  verbs,
});

/** What reading a balance fails with. */
export type ReadError =
  | AnyReadError
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.BusinessRuleViolation
  | BizError.Unsupported;

/** The balance service's shape. */
export interface Service {
  /** What each account of the company came to at the end of a day. */
  readonly trialBalance: (
    input?: Balance.TrialBalanceInput,
  ) => Effect.Effect<Balance.TrialBalance, ReadError, LedgerContext>;
  /** What was posted to an account over some days, a page at a time. */
  readonly activity: (
    accountId: Account.AccountId,
    input?: Balance.ActivityInput,
  ) => Effect.Effect<Balance.Activity, ReadError, LedgerContext>;
  /**
   * What was posted to each account over some days, by the values of a
   * dimension, such as by cost centre. Journals that close a year are left
   * out, as they are of a profit and loss.
   */
  readonly byDimension: (
    input: Balance.ByDimensionInput,
  ) => Effect.Effect<Balance.ByDimension, ReadError, LedgerContext>;
}

/**
 * The {@link Balances} service.
 *
 * @example
 * ```ts
 * import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
 *
 * console.log(Balances.actions.action("read")); // "ledger:read"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Balances extends Context.Service<Balances, Service>()(
  "@effect-biz/ledger/Balances/Balances",
) {}

/** What a provider writes of {@link Balances}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      trialBalance: Effect.fn("Balances.trialBalance")(function* (raw = {}) {
        const input = yield* validated(Balance.TrialBalanceInput, raw);
        yield* authorize("read", yield* Tenancy.currentCompany);
        return yield* provider.trialBalance(input);
      }),
      activity: Effect.fn("Balances.activity")(function* (accountId, raw = {}) {
        const input = yield* validated(Balance.ActivityInput, raw);
        yield* authorize("read", yield* Tenancy.currentCompany);
        return yield* provider.activity(accountId, input);
      }),
      byDimension: Effect.fn("Balances.byDimension")(function* (raw) {
        const input = yield* validated(Balance.ByDimensionInput, raw);
        yield* authorize("read", yield* Tenancy.currentCompany);
        return yield* provider.byDimension(input);
      }),
    };
  });
