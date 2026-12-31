/**
 * The account mapping service: which accounts the current company's modules
 * post to.
 *
 * The mapping is not a part of the ledger, whoever keeps that. It is how
 * effect-biz's own purposes come to be accounts there, so a company whose
 * ledger is elsewhere has one all the same.
 *
 * A provider keeps the rules, and makes the service with {@link make}, which
 * knows what they mean.
 *
 * See {@link AccountMappings} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { comparing } from "../internal/providing.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Revision from "../Revision.js";
import * as Tenancy from "../Tenancy.js";
import type * as Account from "./Account.js";
import * as AccountMapping from "./AccountMapping.js";
import * as Accounts from "./Accounts.js";
import type { LedgerContext, LedgerError } from "./internal/calling.js";
import * as PostingNeeds from "./PostingNeeds.js";
import * as Rules from "./Rules.js";

const verbs = ["read", "change"] as const;

/** What a caller may do with a company's account mapping. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `AccountMapping::"<company id>"`,
 * for the host's `AuthorizationModel`. Setting a rule and asking for
 * readiness read the accounts too, as the same caller.
 */
export const actions: Authorization.Catalogue<"account-mapping", Verb> = Authorization.catalogue({
  resource: "account-mapping",
  entityType: AccountMapping.ENTITY,
  verbs,
});

/** What a call on the mapping gives. */
type Called<A> = Effect.Effect<A, LedgerError, LedgerContext>;

/** What a command gives: the mapping as it is next. */
type Changed = Called<AccountMapping.AccountMapping>;

/**
 * The account mapping service's shape. Each command takes the revision that
 * the mapping was read at, and is a `ConcurrencyConflict` if it changed since.
 */
export interface Service {
  /** The company's rules: none until some are set. */
  readonly mapping: Called<AccountMapping.AccountMapping>;
  /**
   * Sets rules, each in place of the one for the same purpose and conditions.
   * Each account is one that takes postings, of a kind that the purpose is
   * posted to. What is posted already stays where it is.
   */
  readonly set: (input: AccountMapping.SetInput, revision?: Revision.Revision) => Changed;
  /** Takes rules away. One that there is not is no matter. */
  readonly remove: (input: AccountMapping.RemoveInput, revision?: Revision.Revision) => Changed;
  /** The account that something would be posted to, and why (`ledger.account-mapping-missing`). */
  readonly resolve: (input: AccountMapping.ResolveInput) => Called<AccountMapping.Resolution>;
  /** What is in the way of the company's modules posting. Ask before one goes live. */
  readonly readiness: (input?: AccountMapping.ReadinessInput) => Called<AccountMapping.Readiness>;
}

/**
 * The {@link AccountMappings} service.
 *
 * @example
 * ```ts
 * import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
 *
 * console.log(AccountMappings.actions.action("change")); // "account-mapping:change"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class AccountMappings extends Context.Service<AccountMappings, Service>()(
  "@effect-biz/ledger/AccountMappings/AccountMappings",
) {}

/** What a command makes of the rules there are. */
export type Decide = (
  rules: ReadonlyArray<AccountMapping.Rule>,
) => Result.Result<ReadonlyArray<AccountMapping.Rule>, BizError.BusinessRuleViolation>;

/** What a provider writes of {@link AccountMappings}: it keeps the rules, and knows nothing of them. */
export type Implementation = Provider.Implementation<
  Pick<Service, "mapping"> & {
    /**
     * Stores what `decide` makes of the current company's rules, which are
     * the same until it has.
     */
    readonly change: (decide: Decide, revision?: Revision.Revision) => Changed;
  }
>;

/** The service over a provider's implementation: it checks the input, the caller and the accounts first. */
export const make = (
  provider: Implementation,
): Effect.Effect<
  Service,
  never,
  Auth.Authorizer.Authorizer | Accounts.Accounts | PostingNeeds.PostingNeeds
> =>
  Effect.gen(function* () {
    const authorizer = yield* Auth.Authorizer.Authorizer;
    const accounts = yield* Accounts.Accounts;
    const { needs } = yield* PostingNeeds.PostingNeeds;

    const compare = comparing("AccountMappings", provider);
    const authorize = (verb: Verb) =>
      Effect.flatMap(Tenancy.currentCompany, (companyId) =>
        authorizing(authorizer, actions)(verb, companyId),
      );
    /** The accounts that some rules name, those that there are. */
    const accountsOf = (rules: ReadonlyArray<{ readonly accountId: Account.AccountId }>) =>
      Effect.map(
        Effect.forEach(
          Array.dedupe(Array.map(rules, ({ accountId }) => accountId)),
          (id) =>
            accounts.get(id).pipe(
              Effect.asSome,
              Effect.catchTag("NotFound", () => Effect.succeedNone),
            ),
          { concurrency: 1 },
        ),
        Array.getSomes,
      );
    return {
      mapping: Effect.gen(function* () {
        yield* authorize("read");
        return yield* provider.mapping;
      }).pipe(Effect.withSpan("AccountMappings.mapping")),
      set: Effect.fn("AccountMappings.set")(function* (raw, revision) {
        const input = yield* validated(AccountMapping.SetInput, raw);
        yield* authorize("change");
        yield* compare(revision);
        const known = yield* accountsOf(input.rules);
        yield* Effect.fromResult(Rules.checkAccounts(input.rules, known, "module"));
        yield* Effect.fromResult(AccountMapping.checkKinds(input, needs, known));
        return yield* provider.change((rules) => AccountMapping.set(rules, input), revision);
      }),
      remove: Effect.fn("AccountMappings.remove")(function* (raw, revision) {
        const input = yield* validated(AccountMapping.RemoveInput, raw);
        yield* authorize("change");
        yield* compare(revision);
        return yield* provider.change(
          (rules) => Result.succeed(AccountMapping.removed(rules, input)),
          revision,
        );
      }),
      resolve: Effect.fn("AccountMappings.resolve")(function* (raw) {
        const input = yield* validated(AccountMapping.ResolveInput, raw);
        yield* authorize("read");
        const { rules } = yield* provider.mapping;
        return yield* Effect.fromResult(AccountMapping.resolve(rules, input));
      }),
      readiness: Effect.fn("AccountMappings.readiness")(function* (raw = {}) {
        const { module } = yield* validated(AccountMapping.ReadinessInput, raw);
        yield* authorize("read");
        const { rules } = yield* provider.mapping;

        const wanted = Array.filter(
          needs,
          (need) => module === undefined || need.module === module,
        );
        const own = Array.filter(rules, ({ purpose }) =>
          Array.some(wanted, (need) => need.purpose === purpose),
        );
        return AccountMapping.readinessOf(rules, wanted, yield* accountsOf(own));
      }),
    };
  });
