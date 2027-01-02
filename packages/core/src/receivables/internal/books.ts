/**
 * What allocations do to receivables. A command takes every receivable that
 * it touches into a `Books`, changes them there as often as it needs to, and
 * has each written once. Nothing here reads or writes.
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import * as Decimal from "../../Decimal.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import * as Money from "../../Money.js";
import * as Allocation from "../Allocation.js";
import * as AllocationEvent from "../AllocationEvent.js";
import * as Receivable from "../Receivable.js";
import * as ReceivableEvent from "../ReceivableEvent.js";

/** Something a command changes: as it was stored, if it was, and as it is next. */
interface Change<A> {
  readonly stored: Option.Option<A>;
  readonly next: A;
}

interface ReceivableChange extends Change<Receivable.Receivable> {
  /** The day of what changed it last. */
  readonly on: CalendarDate.CalendarDate;
}

/** The receivables that a command works on, and its allocations. */
export interface Books {
  readonly receivables: HashMap.HashMap<Receivable.ReceivableId, ReceivableChange>;
  readonly allocations: ReadonlyArray<Change<Allocation.Allocation>>;
}

/** Something to write: what is stored, if it is, and what was decided of it. */
export interface Written<A> {
  readonly stored: Option.Option<A>;
  readonly decided: Decided<A>;
}

/** A rule of the module that a command would break. */
export const violation = (
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): BizError.BusinessRuleViolation =>
  new BizError.BusinessRuleViolation({
    code: `receivables.${code}`,
    reason,
    details: Option.fromUndefinedOr(details),
  });

const later = O.max<CalendarDate.CalendarDate>(O.String);

const byDue: O.Order<Receivable.Receivable> = O.combineAll([
  O.mapInput(O.String, ({ dueOn }) => dueOn),
  O.mapInput(O.String, ({ date }) => date),
  O.mapInput(O.Number, ({ instalment }) => instalment),
  O.mapInput(O.String, ({ id }) => id),
]);

/** The day given, which is not before another, or today: a later one stands in for it. */
export const dayFrom = (
  first: CalendarDate.CalendarDate,
  given: Option.Option<CalendarDate.CalendarDate>,
  today: CalendarDate.CalendarDate,
  refusal: () => BizError.BusinessRuleViolation,
) =>
  Result.fromOption(
    Option.filter(
      Option.orElse(given, () => Option.some(later(today, first))),
      (on) => on >= first,
    ),
    refusal,
  );

/** The receivables that are stored, before anything is done to them. */
export const open = (stored: ReadonlyArray<Receivable.Receivable>): Books => ({
  receivables: HashMap.fromIterable(
    Array.map(stored, (next) => [next.id, { stored: Option.some(next), next, on: next.date }]),
  ),
  allocations: [],
});

/** A receivable as it is by now. */
export const receivableIn = (
  { receivables }: Books,
  id: Receivable.ReceivableId,
): Result.Result<Receivable.Receivable, BizError.NotFound> =>
  Result.fromOption(
    Option.map(HashMap.get(receivables, id), ({ next }) => next),
    () => new BizError.NotFound({ entity: Receivable.ENTITY, id }),
  );

/** What is owed, or the credits, the earliest due first. */
export const inTurn = (
  { receivables }: Books,
  wanted: Receivable.Kind,
): ReadonlyArray<Receivable.ReceivableId> =>
  Array.map(
    Array.sort(
      Array.filter(
        Array.map(HashMap.toValues(receivables), ({ next }) => next),
        ({ kind }) => kind === wanted,
      ),
      byDue,
    ),
    ({ id }) => id,
  );

/** Whether a receivable is open still, so that something is left of it. */
export const isLeft = (books: Books, id: Receivable.ReceivableId): boolean =>
  Result.match(receivableIn(books, id), {
    onFailure: () => false,
    onSuccess: ({ status }) => status === "open",
  });

type Fields = ConstructorParameters<typeof Receivable.Receivable>[0];

const derived = (fields: Omit<Fields, "status">) =>
  new Receivable.Receivable({ ...fields, status: Receivable.statusOf(fields) });

/** Takes a new receivable in, with all of it left. */
export const record = (
  books: Books,
  fields: Omit<Fields, "status" | "outstanding" | "outstandingBase" | "cancelled">,
): Books => ({
  ...books,
  receivables: HashMap.set(books.receivables, fields.id, {
    stored: Option.none(),
    next: derived({
      ...fields,
      outstanding: fields.amount,
      outstandingBase: fields.base,
      cancelled: Option.none(),
    }),
    on: fields.date,
  }),
});

const changing = (
  books: Books,
  id: Receivable.ReceivableId,
  on: CalendarDate.CalendarDate,
  changesOf: (current: Receivable.Receivable) => Partial<Receivable.Receivable>,
): Books => ({
  ...books,
  receivables: HashMap.modify(books.receivables, id, ({ stored, next }) => ({
    stored,
    next: derived({ ...fieldsOf(next), ...changesOf(next) }),
    on,
  })),
});

const plus = ({ amount, currency }: Money.Money, other: Money.Money, sign: 1 | -1) =>
  Money.make(
    sign === 1 ? BigDecimal.sum(amount, other.amount) : BigDecimal.subtract(amount, other.amount),
    currency,
  );

/** Takes an amount off what is left of a receivable, or gives it back. */
const moving =
  (amount: Money.Money, base: Money.Money, sign: 1 | -1) =>
  ({ outstanding, outstandingBase }: Receivable.Receivable) => ({
    outstanding: plus(outstanding, amount, sign),
    outstandingBase: plus(outstandingBase, base, sign),
  });

/** What an amount of a receivable is in the base currency: its share of what is left, so that the last of it leaves nothing. */
const baseOf = (
  { outstanding, outstandingBase }: Receivable.Receivable,
  { amount }: Money.Money,
): Money.Money =>
  Money.make(
    Option.getOrElse(
      Decimal.divide(
        BigDecimal.multiply(outstandingBase.amount, amount),
        outstanding.amount,
        Money.halfEven(outstandingBase.currency),
      ),
      () => Decimal.zero,
    ),
    outstandingBase.currency,
  );

/** What to set against what, and when. */
export interface Allocate {
  readonly id: Allocation.AllocationId;
  readonly owedId: Receivable.ReceivableId;
  readonly creditId: Receivable.ReceivableId;
  /** How much: as much as the two allow unless given. */
  readonly amount: Option.Option<Money.Money>;
  readonly on: Option.Option<CalendarDate.CalendarDate>;
  readonly today: CalendarDate.CalendarDate;
  readonly audit: Audit.AuditFields;
}

type Refused =
  | BizError.BusinessRuleViolation
  | BizError.InvalidTransition
  | BizError.NotFound
  | BizError.ValidationError;

/** Refuses two receivables that are not a credit and something owed, of one account. */
const checkPair = (
  owed: Receivable.Receivable,
  credit: Receivable.Receivable,
): Result.Result<void, Refused> => {
  if (owed.kind !== "owed") {
    return Result.fail(BizError.invalid(["owedId"], "It is a credit, and nothing is owed by it"));
  }
  if (credit.kind !== "credit") {
    return Result.fail(BizError.invalid(["creditId"], "It is owed, and is no credit"));
  }
  const taken = Array.findFirst([owed, credit], ({ status }) => status === "cancelled");
  if (Option.isSome(taken)) {
    const { id, status: from } = taken.value;
    return Result.fail(
      new BizError.InvalidTransition({ entity: Receivable.ENTITY, id, from, command: "allocate" }),
    );
  }
  if (owed.customerId !== credit.customerId || owed.companyId !== credit.companyId) {
    return Result.fail(violation("other-account", "They are not of one customer and company"));
  }
  return owed.currency === credit.currency
    ? Result.void
    : Result.fail(violation("other-currency", "They are not in one currency"));
};

/** How much is set against what: the amount asked for, which both have left, or the lesser of them. */
const amountFor = (
  owed: Receivable.Receivable,
  credit: Receivable.Receivable,
  asked: Option.Option<Money.Money>,
): Result.Result<Money.Money, BizError.BusinessRuleViolation> => {
  const most = O.min(Money.Order)(owed.outstanding, credit.outstanding);
  const amount = Option.getOrElse(asked, () => most);
  if (amount.currency !== owed.currency) {
    return Result.fail(violation("other-currency", `They are in ${owed.currency}`));
  }
  return Money.isZero(amount) || O.isGreaterThan(Money.Order)(amount, most)
    ? Result.fail(
        violation("over-allocated", "That much is not left of both", {
          left: BigDecimal.format(most.amount),
        }),
      )
    : Result.map(Money.toMinorUnits(amount), () => amount);
};

/** Sets some of a credit against something owed. */
export const allocate = (
  books: Books,
  { id, owedId, creditId, amount: asked, on: given, today, audit }: Allocate,
): Result.Result<Books, Refused> =>
  Result.gen(function* () {
    const owed = yield* receivableIn(books, owedId);
    const credit = yield* receivableIn(books, creditId);
    yield* checkPair(owed, credit);
    const amount = yield* amountFor(owed, credit, asked);
    const on = yield* dayFrom(later(owed.date, credit.date), given, today, () =>
      violation("allocated-early", "Nothing is settled before both are there"),
    );
    const base = baseOf(owed, amount);
    const creditBase = baseOf(credit, amount);
    const next = new Allocation.Allocation({
      id,
      companyId: owed.companyId,
      owedId,
      creditId,
      amount,
      base,
      creditBase,
      on,
      status: "applied",
      undone: Option.none(),
      audit,
    });
    const taken = changing(books, owedId, on, moving(amount, base, -1));

    return {
      ...changing(taken, creditId, on, moving(amount, creditBase, -1)),
      allocations: Array.append(books.allocations, { stored: Option.none(), next }),
    };
  });

/** The day an allocation is undone on, which is not before its own. */
export const undoneOn = (
  { on }: Allocation.Allocation,
  given: Option.Option<CalendarDate.CalendarDate>,
  today: CalendarDate.CalendarDate,
): Result.Result<CalendarDate.CalendarDate, BizError.BusinessRuleViolation> =>
  dayFrom(on, given, today, () =>
    violation("undone-early", "An allocation is not undone before its own day"),
  );

/** Gives back what an allocation that is stored took off both. */
export const undo = (
  books: Books,
  allocation: Allocation.Allocation,
  undone: Receivable.TakenBack,
): Books => {
  const { owedId, creditId, amount, base, creditBase } = allocation;
  const next = new Allocation.Allocation({
    ...fieldsOf(allocation),
    status: "undone",
    undone: Option.some(undone),
  });
  const given = changing(books, owedId, undone.on, moving(amount, base, 1));
  return {
    ...changing(given, creditId, undone.on, moving(amount, creditBase, 1)),
    allocations: Array.append(books.allocations, { stored: Option.some(allocation), next }),
  };
};

/**
 * Takes a receivable back from a day on, though never from before its own,
 * once what was allocated of it is undone: `allocations` are all of its that
 * are applied still, and `books` has the other receivable of each.
 */
export const cancel = (
  books: Books,
  { id, date }: Receivable.Receivable,
  allocations: ReadonlyArray<Allocation.Allocation>,
  { on, ...stamp }: Receivable.TakenBack,
): Books => {
  const undoneAll = Array.reduce(allocations, books, (current, allocation) =>
    undo(current, allocation, { ...stamp, on: later(on, allocation.on) }),
  );
  const from = later(on, date);
  return changing(undoneAll, id, from, ({ currency, base }) => ({
    outstanding: Money.zero(currency),
    outstandingBase: Money.zero(base.currency),
    cancelled: Option.some({ ...stamp, on: from }),
  }));
};

/** What happened to a receivable between how it was and how it is. */
const eventsOf = ({ stored, next, on }: ReceivableChange): ReadonlyArray<Happened> => {
  const payload = ReceivableEvent.payloadOf(next);
  const dated = { ...payload, on };
  const before = Option.match(stored, { onNone: () => "open" as const, onSome: (at) => at.status });
  const recorded = Option.isNone(stored) ? [happened(ReceivableEvent.Recorded, payload)] : [];
  if (before === next.status) return recorded;
  const event = {
    open: ReceivableEvent.Reopened,
    settled: ReceivableEvent.Settled,
    cancelled: ReceivableEvent.Cancelled,
  }[next.status];
  return [...recorded, happened(event, dated)];
};

const categoryIn = (
  receivables: Books["receivables"],
  id: Receivable.ReceivableId,
): Option.Option<Receivable.Text> =>
  Option.flatMap(HashMap.get(receivables, id), ({ next }) => next.accountCategory);

const allocationEventsOf = (
  next: Allocation.Allocation,
  receivables: Books["receivables"],
): ReadonlyArray<Happened> => {
  const payload: AllocationEvent.Payload = {
    ...AllocationEvent.payloadOf(next),
    ...Record.getSomes({
      owedCategory: categoryIn(receivables, next.owedId),
      creditCategory: categoryIn(receivables, next.creditId),
    }),
  };
  return [
    Option.match(next.undone, {
      onNone: () => happened(AllocationEvent.Created, payload),
      onSome: ({ on }) => happened(AllocationEvent.Undone, { ...payload, on }),
    }),
  ];
};

/** What a command writes. */
export interface Writes {
  readonly receivables: ReadonlyArray<Written<Receivable.Receivable>>;
  readonly allocations: ReadonlyArray<Written<Allocation.Allocation>>;
}

/** What to write of some books: each receivable and allocation once, with its events. */
export const writesOf = ({ receivables, allocations }: Books): Writes => ({
  receivables: Array.map(
    // One order of writes for every command, so that two of them never wait for each other.
    Array.sort(
      HashMap.toValues(receivables),
      O.mapInput(O.String, ({ next }: ReceivableChange) => next.id),
    ),
    (change) => ({
      stored: change.stored,
      decided: { next: change.next, events: eventsOf(change) },
    }),
  ),
  allocations: Array.map(allocations, ({ stored, next }) => ({
    stored,
    decided: { next, events: allocationEventsOf(next, receivables) },
  })),
});
