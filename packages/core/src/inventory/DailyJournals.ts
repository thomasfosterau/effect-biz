/**
 * One journal a day of what changed what stock is worth, for a company that
 * chooses it, in place of one for each posting.
 *
 * {@link DailyJournals} is the choice. {@link CollectedPostings} keeps what
 * is to go in a day's journal until the day is over: `./LedgerLink` collects
 * it there and posts it. A provider, such as effect-biz-orm's, has both.
 *
 * See {@link DailyJournals} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DimensionSet from "../DimensionSet.js";
import * as DomainEvent from "../DomainEvent.js";
import { authorizing, validated } from "../internal/service.js";
import * as AccountMapping from "../ledger/AccountMapping.js";
import * as Money from "../Money.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import * as Tenancy from "../Tenancy.js";

/** The entity kind of a company's choice in events, errors and policies. */
export const ENTITY = "DailyJournals";

/** The kind of document that a day's journal is for, in its `source`: its id is the day. */
export const DAY = "StockDay";

/** What there is a journal of: each `posting`, or each `day`. */
export const Each = Schema.Literals(["posting", "day"]);

/** What there is a journal of. */
export type Each = typeof Each.Type;

/** What there is a journal of from a day on, until the next change. */
export const Change = Schema.Struct({
  /** The first day. */
  from: CalendarDate.CalendarDate,
  /** What there is a journal of. */
  each: Each,
});

/** What there is a journal of from a day on, until the next change. */
export type Change = typeof Change.Type;

/** What to choose. */
export const ChooseInput = Schema.Struct({
  /** What there is to be a journal of. */
  each: Each,
  /** The first day of it, which has not begun: tomorrow, where the company is, unless given. */
  from: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** What to choose. */
export type ChooseInput = typeof ChooseInput.Type;

/** What there is a journal of on a day, by a company's changes in order: each posting, until one says otherwise. */
export const eachOn = (changes: ReadonlyArray<Change>, day: CalendarDate.CalendarDate): Each =>
  Option.match(
    Array.findLast(changes, ({ from }) => from <= day),
    { onNone: () => "posting", onSome: ({ each }) => each },
  );

/**
 * A company's changes with another, in place of any from that day or later.
 * A day that has begun stays as it is, so that each day is posted one way
 * (`inventory.day-has-begun`).
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as DailyJournals from "@thomasfosterau/effect-biz/inventory/DailyJournals";
 *
 * const today = CalendarDate.CalendarDate.make("2026-06-30");
 * const changes = DailyJournals.choose([], { each: "day" }, today);
 *
 * console.log(Result.getOrThrow(changes)); // [{ from: "2026-07-01", each: "day" }]
 * ```
 */
export const choose = (
  changes: ReadonlyArray<Change>,
  { each, from: given }: ChooseInput,
  today: CalendarDate.CalendarDate,
): Result.Result<ReadonlyArray<Change>, BizError.BusinessRuleViolation> => {
  const from = given ?? CalendarDate.addDays(today, 1);
  if (from <= today) {
    return Result.fail(
      new BizError.BusinessRuleViolation({
        code: "inventory.day-has-begun",
        reason: "What there is a journal of changes only from a day that has not begun",
        details: Option.some({ from, today }),
      }),
    );
  }
  const before = Array.filter(changes, (change) => change.from < from);
  return Result.succeed(
    eachOn(before, from) === each ? before : Array.append(before, { from, each }),
  );
};

/** An amount for an account that is looked up when it is posted: a debit, or a credit when less than zero. */
export const Part = Schema.Struct({
  /** What the account is for. */
  purpose: AccountMapping.Purpose,
  /** What is known of what is posted. */
  facts: AccountMapping.Facts,
  /** What is told apart of it beside its account. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
  /** How much, in the company's base currency. */
  amount: Money.Money,
});

/** An amount for an account that is looked up when it is posted. */
export type Part = typeof Part.Type;

const dimensionsOf = ({ dimensions = DimensionSet.empty }: Part) => DimensionSet.keyOf(dimensions);

const isSameSide = (left: Part, right: Part) =>
  left.purpose === right.purpose &&
  left.amount.currency === right.amount.currency &&
  BigDecimal.isNegative(left.amount.amount) === BigDecimal.isNegative(right.amount.amount) &&
  Equal.equals(left.facts, right.facts) &&
  dimensionsOf(left) === dimensionsOf(right);

/**
 * Parts with more added: one for each purpose, facts, dimensions and side, so that there
 * are no more of them however much is posted in a day.
 */
export const addParts = (
  parts: ReadonlyArray<Part>,
  more: ReadonlyArray<Part>,
): ReadonlyArray<Part> =>
  Array.reduce(more, parts, (all, part) =>
    Option.match(
      Array.findFirstIndex(all, (each) => isSameSide(each, part)),
      {
        onNone: () => Array.append(all, part),
        onSome: (index) =>
          Array.map(all, (each, at) =>
            at === index
              ? {
                  ...each,
                  amount: Money.make(
                    BigDecimal.sum(each.amount.amount, part.amount.amount),
                    each.amount.currency,
                  ),
                }
              : each,
          ),
      },
    ),
  );

/** What goes in one journal of a day. */
export interface Batch {
  /** The day. */
  readonly date: CalendarDate.CalendarDate;
  /** Which of the day's journals it is: the first is 1, and what arrives later has the next. */
  readonly number: number;
  /** What it comes to. */
  readonly parts: ReadonlyArray<Part>;
}

/** The collection's shape. Everything is of the current company. */
export interface Collection {
  /** What there is a journal of on a day. */
  readonly eachOn: (
    day: CalendarDate.CalendarDate,
  ) => Effect.Effect<Each, BizError.Unavailable, Tenancy.TenantContext | Tenancy.CompanyContext>;
  /**
   * Adds to what is to go in a day's next journal. It commits with the unit
   * of work it is called in, so that a subscriber collects an event once.
   */
  readonly collect: (
    day: CalendarDate.CalendarDate,
    parts: ReadonlyArray<Part>,
  ) => Effect.Effect<void, Parties.CommandError, Parties.CallContext | Tenancy.CompanyContext>;
  /** The days with something in them that is not settled, up to one, in order. */
  readonly waiting: (
    to: CalendarDate.CalendarDate,
  ) => Effect.Effect<
    ReadonlyArray<CalendarDate.CalendarDate>,
    BizError.Unavailable,
    Tenancy.TenantContext | Tenancy.CompanyContext
  >;
  /**
   * What goes in a day's next journal, which is fixed from then on: until it
   * is settled, the same is given again, and what is collected meanwhile goes
   * in the one after it. `None` when nothing waits.
   */
  readonly take: (
    day: CalendarDate.CalendarDate,
  ) => Effect.Effect<
    Option.Option<Batch>,
    Parties.CommandError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Says that what was taken is in the ledger. Saying so again changes nothing. */
  readonly settle: (
    batch: Pick<Batch, "date" | "number">,
  ) => Effect.Effect<void, Parties.CommandError, Parties.CallContext | Tenancy.CompanyContext>;
}

/**
 * What is collected for the journals of days, which a provider keeps. Like
 * the outbox it authorises nobody: only `./LedgerLink` calls it, so never
 * serve it.
 *
 * @example
 * ```ts
 * import * as DailyJournals from "@thomasfosterau/effect-biz/inventory/DailyJournals";
 *
 * console.log(DailyJournals.CollectedPostings.key);
 * // "@effect-biz/inventory/DailyJournals/CollectedPostings"
 * ```
 */
export class CollectedPostings extends Context.Service<CollectedPostings, Collection>()(
  "@effect-biz/inventory/DailyJournals/CollectedPostings",
) {}

const actionVerbs = ["read", "configure"] as const;

/** What a caller may do with the choice. */
export type Verb = (typeof actionVerbs)[number];

/** The actions this service authorises, on `DailyJournals::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-journals", Verb> = Authorization.catalogue({
  resource: "stock-journals",
  entityType: ENTITY,
  verbs: actionVerbs,
});

/** The choice's shape. */
export interface Service {
  /** What the current company chose, in order; nothing for one that has a journal of each posting. */
  readonly changes: Effect.Effect<
    ReadonlyArray<Change>,
    BizError.Forbidden | BizError.Unavailable,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /**
   * Chooses what there is a journal of, from a day that has not begun
   * (`inventory.day-has-begun`), in place of any change from that day or
   * later. It gives the changes as they are then.
   */
  readonly choose: (
    input: ChooseInput,
  ) => Effect.Effect<
    ReadonlyArray<Change>,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link DailyJournals} service.
 *
 * @example
 * ```ts
 * import * as DailyJournals from "@thomasfosterau/effect-biz/inventory/DailyJournals";
 *
 * // From tomorrow, the current company has one journal a day.
 * export const daily = DailyJournals.DailyJournals.use(({ choose }) => choose({ each: "day" }));
 *
 * console.log(DailyJournals.actions.action("configure")); // "stock-journals:configure"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class DailyJournals extends Context.Service<DailyJournals, Service>()(
  "@effect-biz/inventory/DailyJournals/DailyJournals",
) {}

/** What a provider writes of {@link DailyJournals}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      changes: Effect.andThen(authorize("read", "*"), provider.changes).pipe(
        Effect.withSpan("DailyJournals.changes"),
      ),
      choose: Effect.fn("DailyJournals.choose")(function* (raw) {
        const input = yield* validated(ChooseInput, raw);
        yield* authorize("configure", "*");
        return yield* provider.choose(input);
      }),
    };
  });

/** A company chose what there is a journal of. Version 1 carries the change. */
export const Chosen = DomainEvent.make(
  "inventory.daily-journals.chosen",
  Schema.Struct({ companyId: Tenancy.CompanyId, changes: Schema.Array(Change) }),
);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Chosen]);
