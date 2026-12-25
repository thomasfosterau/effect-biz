/**
 * The journal service: what people enter in a company's ledger, and what
 * anybody did.
 *
 * People write drafts and post them. The modules above this one enter theirs
 * with `./JournalRecorder`. Either way the debits are equal to the credits,
 * and what is posted never changes: a journal is taken back by its opposite.
 * Every call is for the current company, and another's journal is `NotFound`.
 *
 * A provider keeps the journals, and makes the service with {@link make}.
 *
 * See {@link Journals} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { comparing } from "../internal/providing.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Revision from "../Revision.js";
import * as Tenancy from "../Tenancy.js";
import type { LedgerContext, LedgerError, ReadError } from "./internal/calling.js";
import * as Journal from "./Journal.js";
import * as Periods from "./Periods.js";

const verbs = ["create", "read", "list", "update", "post", "cancel", "reverse", "record"] as const;

/** What a caller may do with journals. */
export type Verb = (typeof verbs)[number];

/**
 * The actions that this service and `./JournalRecorder` authorise, on
 * `Journal::"<id>"`, for the host's `AuthorizationModel`. Whoever does what a
 * module records needs `journal:record`, on `Journal::"*"`.
 */
export const actions: Authorization.Catalogue<"journal", Verb> = Authorization.catalogue({
  resource: "journal",
  entityType: Journal.ENTITY,
  verbs,
});

/** What a command on a journal gives. */
type Changed = Effect.Effect<Journal.Journal, LedgerError, LedgerContext>;

/**
 * The journal service's shape. Each command takes the revision that the
 * journal was read at, and is a `ConcurrencyConflict` if it changed since.
 */
export interface Service {
  /** Writes a draft. It need not balance yet. */
  readonly create: (input: Journal.CreateInput) => Changed;
  /** Changes a draft. */
  readonly update: (
    id: Journal.JournalId,
    input: Journal.UpdateInput,
    revision?: Revision.Revision,
  ) => Changed;
  /**
   * Posts a draft, which never changes from now on. Its debits are equal to
   * its credits (`ledger.unbalanced`), and its accounts take postings by hand.
   * Its day is not in a locked period, nor in a closed one unless the caller
   * has `ledger-period:post-closed` (`ledger.period-locked`,
   * `ledger.period-closed`).
   */
  readonly post: (id: Journal.JournalId, revision?: Revision.Revision) => Changed;
  /** Cancels a draft. */
  readonly cancel: (id: Journal.JournalId, revision?: Revision.Revision) => Changed;
  /**
   * Takes back a posted journal, once, with one that is its opposite, and
   * gives that one. What a module recorded is taken back in that module
   * (`ledger.recorded-by-module`). The day it is taken back on is in a period
   * that would take a posting.
   */
  readonly reverse: (
    id: Journal.JournalId,
    input?: Journal.ReverseInput,
    revision?: Revision.Revision,
  ) => Changed;
  /** The journal with this id. */
  readonly get: (
    id: Journal.JournalId,
  ) => Effect.Effect<Journal.Journal, ReadError | BizError.NotFound, LedgerContext>;
  /** One page of the company's that match. */
  readonly find: (
    query: Journal.JournalQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Journal.Journal>,
    ReadError | BizError.ValidationError | BizError.Unsupported,
    LedgerContext
  >;
}

/**
 * The {@link Journals} service.
 *
 * @example
 * ```ts
 * import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
 *
 * console.log(Journals.actions.action("post")); // "journal:post"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Journals extends Context.Service<Journals, Service>()(
  "@effect-biz/ledger/Journals/Journals",
) {}

/** What a provider is told of who posts, since the day decides whether it matters. */
export interface Caller {
  /** Whether they may post to a closed period. A locked one takes nothing from anybody. */
  readonly mayPostToClosed: boolean;
}

/** What a provider writes of {@link Journals}. */
export type Implementation = Omit<Provider.Implementation<Service>, "post" | "reverse"> &
  Provider.Methods<{
    readonly post: (id: Journal.JournalId, caller: Caller, revision?: Revision.Revision) => Changed;
    readonly reverse: (
      id: Journal.JournalId,
      input: Journal.ReverseInput,
      caller: Caller,
      revision?: Revision.Revision,
    ) => Changed;
  }>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const compare = comparing("Journals", provider);
    const authorizeClosed = authorizing(authorizer, Periods.actions);
    const caller = Tenancy.currentCompany.pipe(
      Effect.flatMap((companyId) => authorizeClosed("post-closed", companyId)),
      Effect.as({ mayPostToClosed: true }),
      Effect.catchTag("Forbidden", () => Effect.succeed({ mayPostToClosed: false })),
    );
    return {
      create: Effect.fn("Journals.create")(function* (raw) {
        const input = yield* validated(Journal.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Journals.update")(function* (id, raw, revision) {
        const input = yield* validated(Journal.UpdateInput, raw);
        yield* authorize("update", id);
        yield* compare(revision);
        return yield* provider.update(id, input, revision);
      }),
      post: Effect.fn("Journals.post")(function* (id, revision) {
        yield* authorize("post", id);
        yield* compare(revision);
        return yield* provider.post(id, yield* caller, revision);
      }),
      cancel: Effect.fn("Journals.cancel")(function* (id, revision) {
        yield* authorize("cancel", id);
        yield* compare(revision);
        return yield* provider.cancel(id, revision);
      }),
      reverse: Effect.fn("Journals.reverse")(function* (id, raw = {}, revision) {
        const input = yield* validated(Journal.ReverseInput, raw);
        yield* authorize("reverse", id);
        yield* compare(revision);
        return yield* provider.reverse(id, input, yield* caller, revision);
      }),
      get: Effect.fn("Journals.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Journals.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
