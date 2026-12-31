/**
 * The period service: closing the current company's ledger, month by month
 * and year by year.
 *
 * Nothing posts to a locked period, and only who may `post-closed` posts to a
 * closed one. Closing a year also takes what is in its income and expense
 * accounts to retained earnings, so that the next starts at zero.
 *
 * A provider keeps what is closed, and makes the service with {@link make}. One
 * that cannot close gives {@link unsupported}.
 *
 * See {@link Periods} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import { comparing } from "../internal/providing.js";
import { authorizing, refuseIf, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Revision from "../Revision.js";
import * as Tenancy from "../Tenancy.js";
import type { LedgerContext, LedgerError } from "./internal/calling.js";
import * as Period from "./Period.js";
import * as Rules from "./Rules.js";
import * as WaitingPostings from "./WaitingPostings.js";

const verbs = [
  "read",
  "configure",
  "close",
  "reopen",
  "lock",
  "unlock",
  "close-year",
  "reopen-year",
  "post-closed",
] as const;

/** What a caller may do with periods. `post-closed` is to post by hand to one that is closed. */
export type Verb = (typeof verbs)[number];

/**
 * The actions that this service authorises, and `./Journals` the last of
 * them, on `LedgerBooks::"<company id>"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"ledger-period", Verb> = Authorization.catalogue({
  resource: "ledger-period",
  entityType: Period.ENTITY,
  verbs,
});

/** What a call on the periods gives. */
type Called<A> = Effect.Effect<A, LedgerError, LedgerContext>;

/** What a command gives: the books as they are next. */
type Changed = Called<Period.Books>;

/**
 * The period service's shape. Each command takes the revision that the books
 * were read at, and is a `ConcurrencyConflict` if they changed since.
 */
export interface Service {
  /** What is closed, and what the company chose. */
  readonly books: Called<Period.Books>;
  /** The fiscal year that a day is in, with its periods. */
  readonly year: (input?: Period.YearInput) => Called<Period.Year>;
  /** What is still to be posted for the periods up to a day, which keeps them from closing. */
  readonly waiting: (input: Period.UpToInput) => Called<ReadonlyArray<Period.Waiting>>;
  /** Changes what the company chose. */
  readonly configure: (input: Period.ConfigureInput, revision?: Revision.Revision) => Changed;
  /**
   * Closes every period up to a day that one ends on
   * (`ledger.not-a-period-end`), unless something is still to be posted for
   * them (`ledger.postings-waiting`).
   */
  readonly close: (input: Period.UpToInput, revision?: Revision.Revision) => Changed;
  /** Reopens every period from a day that one starts on (`ledger.not-a-period-start`), unless it is locked. */
  readonly reopen: (input: Period.OnwardInput, revision?: Revision.Revision) => Changed;
  /** Locks every period up to a day that one ends on, and closes those that are open, as `close` does. */
  readonly lock: (input: Period.UpToInput, revision?: Revision.Revision) => Changed;
  /** Unlocks every period from a day that one starts on, unless its year is closed. They stay closed. */
  readonly unlock: (input: Period.OnwardInput, revision?: Revision.Revision) => Changed;
  /**
   * Closes the year after the last one that was closed, or the first: posts
   * the journal that takes what is in its income and expense accounts to
   * retained earnings, on its last day, and locks its periods.
   */
  readonly closeYear: (input: Period.EndsOnInput, revision?: Revision.Revision) => Changed;
  /** Reopens the last year that was closed: takes that journal back, and unlocks its periods, which stay closed. */
  readonly reopenYear: (input: Period.EndsOnInput, revision?: Revision.Revision) => Changed;
}

/**
 * The {@link Periods} service.
 *
 * @example
 * ```ts
 * import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
 *
 * console.log(Periods.actions.action("close-year")); // "ledger-period:close-year"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Periods extends Context.Service<Periods, Service>()(
  "@effect-biz/ledger/Periods/Periods",
) {}

/** What a provider writes of {@link Periods}. What waits to be posted is asked of the host. */
export type Implementation = Provider.Implementation<Omit<Service, "waiting">>;

/** The implementation of a provider that cannot close anything. */
export const unsupported = (service: string): Implementation => {
  const refuse = () => Effect.fail(new BizError.Unsupported({ service, feature: "periods" }));
  return {
    // A revision is not what it is refused for.
    comparesRevisions: true,
    books: refuse(),
    year: refuse,
    configure: refuse,
    close: refuse,
    reopen: refuse,
    lock: refuse,
    unlock: refuse,
    closeYear: refuse,
    reopenYear: refuse,
  };
};

/** How many of what waits a refusal names. */
const named = 10;

const nameOf = ({ subscriber, source, isDeadLettered }: Period.Waiting) =>
  `${source.entityKind}/${source.entityId} (${subscriber}${isDeadLettered ? ", dead-lettered" : ""})`;

/** The service over a provider's implementation: it checks the input, the caller and what waits first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer | WaitingPostings.WaitingPostings> =>
  Effect.gen(function* () {
    const authorizer = yield* Auth.Authorizer.Authorizer;
    const { list } = yield* WaitingPostings.WaitingPostings;

    const compare = comparing("Periods", provider);
    const authorize = (verb: Verb) =>
      Effect.flatMap(Tenancy.currentCompany, (companyId) =>
        authorizing(authorizer, actions)(verb, companyId),
      );
    const checkNothingWaits = Effect.fnUntraced(function* (to: CalendarDate.CalendarDate) {
      const waiting = yield* list(to);
      yield* refuseIf(Array.isReadonlyArrayNonEmpty(waiting), () =>
        Rules.violation("postings-waiting", "Something is still to be posted for the period", {
          count: `${waiting.length}`,
          postings: Array.join(Array.map(Array.take(waiting, named), nameOf), "; "),
        }),
      );
    });
    return {
      books: Effect.gen(function* () {
        yield* authorize("read");
        return yield* provider.books;
      }).pipe(Effect.withSpan("Periods.books")),
      year: Effect.fn("Periods.year")(function* (raw = {}) {
        const input = yield* validated(Period.YearInput, raw);
        yield* authorize("read");
        return yield* provider.year(input);
      }),
      waiting: Effect.fn("Periods.waiting")(function* (raw) {
        const { to } = yield* validated(Period.UpToInput, raw);
        yield* authorize("read");
        return yield* list(to);
      }),
      configure: Effect.fn("Periods.configure")(function* (raw, revision) {
        const input = yield* validated(Period.ConfigureInput, raw);
        yield* authorize("configure");
        yield* compare(revision);
        return yield* provider.configure(input, revision);
      }),
      close: Effect.fn("Periods.close")(function* (raw, revision) {
        const input = yield* validated(Period.UpToInput, raw);
        yield* authorize("close");
        yield* compare(revision);
        yield* checkNothingWaits(input.to);
        return yield* provider.close(input, revision);
      }),
      reopen: Effect.fn("Periods.reopen")(function* (raw, revision) {
        const input = yield* validated(Period.OnwardInput, raw);
        yield* authorize("reopen");
        yield* compare(revision);
        return yield* provider.reopen(input, revision);
      }),
      lock: Effect.fn("Periods.lock")(function* (raw, revision) {
        const input = yield* validated(Period.UpToInput, raw);
        yield* authorize("lock");
        yield* compare(revision);
        yield* checkNothingWaits(input.to);
        return yield* provider.lock(input, revision);
      }),
      unlock: Effect.fn("Periods.unlock")(function* (raw, revision) {
        const input = yield* validated(Period.OnwardInput, raw);
        yield* authorize("unlock");
        yield* compare(revision);
        return yield* provider.unlock(input, revision);
      }),
      closeYear: Effect.fn("Periods.closeYear")(function* (raw, revision) {
        const input = yield* validated(Period.EndsOnInput, raw);
        yield* authorize("close-year");
        yield* compare(revision);
        yield* checkNothingWaits(input.endsOn);
        return yield* provider.closeYear(input, revision);
      }),
      reopenYear: Effect.fn("Periods.reopenYear")(function* (raw, revision) {
        const input = yield* validated(Period.EndsOnInput, raw);
        yield* authorize("reopen-year");
        yield* compare(revision);
        return yield* provider.reopenYear(input, revision);
      }),
    };
  });
