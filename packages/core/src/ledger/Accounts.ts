/**
 * The account service: a company's chart of accounts.
 *
 * Accounts are a tree of groups, each of one kind. An account is archived
 * once nothing is left in it. Every call is for the current company, and
 * another's account is `NotFound`.
 *
 * A provider keeps the accounts, and makes the service with {@link make}.
 *
 * See {@link Accounts} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { type Verb, verbs } from "../internal/crud.js";
import { comparing } from "../internal/providing.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Revision from "../Revision.js";
import * as Account from "./Account.js";
import type { LedgerContext, LedgerError, ReadError } from "./internal/calling.js";

/** What a caller may do with accounts. */
export type { Verb };

/** The actions this service authorises, on `LedgerAccount::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"ledger-account", Verb> = Authorization.catalogue({
  resource: "ledger-account",
  entityType: Account.ENTITY,
  verbs,
});

/** What a command on an account fails with. */
export type ChangeError = LedgerError | BizError.AlreadyExists;

/** What a command on an account gives. */
type Changed = Effect.Effect<Account.Account, ChangeError, LedgerContext>;

/**
 * The account service's shape. Each command takes the revision that the
 * account was read at, and is a `ConcurrencyConflict` if it changed since.
 */
export interface Service {
  /**
   * Creates an account of the current company. A code that another of the
   * company's has is `AlreadyExists`, and a group is `Unsupported` where the
   * provider has none, as is `cashFlow` where it does not keep it.
   */
  readonly create: (input: Account.CreateInput) => Changed;
  /** Changes an account, but neither its kind nor whether it is a group. */
  readonly update: (
    id: Account.AccountId,
    input: Account.UpdateInput,
    revision?: Revision.Revision,
  ) => Changed;
  /**
   * Archives an account that comes to nothing, or a group with nothing active
   * in it. What was posted to it stays, and stays in the reports.
   */
  readonly archive: (
    id: Account.AccountId,
    revision?: Revision.Revision,
  ) => Effect.Effect<Account.Account, LedgerError, LedgerContext>;
  /** Restores an archived one. */
  readonly restore: (id: Account.AccountId, revision?: Revision.Revision) => Changed;
  /** The account with this id, archived or not. */
  readonly get: (
    id: Account.AccountId,
  ) => Effect.Effect<Account.Account, ReadError | BizError.NotFound, LedgerContext>;
  /** One page of the company's that match. */
  readonly find: (
    query: Account.AccountQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Account.Account>,
    ReadError | BizError.ValidationError | BizError.Unsupported,
    LedgerContext
  >;
}

/**
 * The {@link Accounts} service.
 *
 * @example
 * ```ts
 * import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
 *
 * console.log(Accounts.actions.action("create")); // "ledger-account:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Accounts extends Context.Service<Accounts, Service>()(
  "@effect-biz/ledger/Accounts/Accounts",
) {}

/** What a provider writes of {@link Accounts}. */
export type Implementation = Provider.Implementation<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const compare = comparing("Accounts", provider);
    return {
      create: Effect.fn("Accounts.create")(function* (raw) {
        const input = yield* validated(Account.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Accounts.update")(function* (id, raw, revision) {
        const input = yield* validated(Account.UpdateInput, raw);
        yield* authorize("update", id);
        yield* compare(revision);
        return yield* provider.update(id, input, revision);
      }),
      archive: Effect.fn("Accounts.archive")(function* (id, revision) {
        yield* authorize("archive", id);
        yield* compare(revision);
        return yield* provider.archive(id, revision);
      }),
      restore: Effect.fn("Accounts.restore")(function* (id, revision) {
        yield* authorize("restore", id);
        yield* compare(revision);
        return yield* provider.restore(id, revision);
      }),
      get: Effect.fn("Accounts.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Accounts.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
