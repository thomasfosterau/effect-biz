/** What happens to a payable, and what payables come to. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as Struct from "effect/Struct";
import type * as AgeingBands from "../../AgeingBands.js";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import type * as Currency from "../../Currency.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import * as Money from "../../Money.js";
import type * as Party from "../../party/Party.js";
import type * as Ageing from "../Ageing.js";
import * as Payable from "../Payable.js";
import * as PayableEvent from "../PayableEvent.js";

type Fields = Omit<ConstructorParameters<typeof Payable.Payable>[0], "status" | "outstanding">;

/** What is left of a payable: nothing once it is cancelled. */
const outstandingOf = ({
  amount,
  currency,
  settlements,
  cancelled: taken,
}: Pick<Fields, "amount" | "currency" | "settlements" | "cancelled">): Money.Money =>
  Option.isSome(taken)
    ? Money.zero(currency)
    : Money.make(
        Array.reduce(Payable.settlementsOf({ settlements }), amount.amount, (left, each) =>
          BigDecimal.subtract(left, each.amount.amount),
        ),
        currency,
      );

/** Fields of a payable with what is left of it, and its status, worked out of the others. */
const derived = (fields: Fields): Payable.Payable => {
  const outstanding = outstandingOf(fields);
  return new Payable.Payable({
    ...fields,
    outstanding,
    status: Payable.statusOf({ ...fields, outstanding }),
  });
};

/** A new payable. */
export const recorded = (
  fields: Omit<Fields, "hold" | "disputed" | "paying" | "settlements" | "cancelled">,
): Decided<Payable.Payable> => {
  const next = derived({
    ...fields,
    hold: Option.none(),
    disputed: Option.none(),
    paying: Option.none(),
    settlements: Option.none(),
    cancelled: Option.none(),
  });
  return { next, events: [happened(PayableEvent.Recorded, PayableEvent.amountsOf(next))] };
};

/** One instalment of a document that is recorded. */
export interface Due extends Pick<Fields, "id" | "instalment" | "amount" | "dueOn"> {}

/** The payables of a document: one for each instalment, which share its base amount as they do its own. */
export const owing = (
  fields: Omit<Parameters<typeof recorded>[0], keyof Due | "base" | "currency">,
  due: Array.NonEmptyReadonlyArray<Due>,
  base: Money.Money,
): Result.Result<
  Array.NonEmptyReadonlyArray<Decided<Payable.Payable>>,
  BizError.BusinessRuleViolation
> =>
  Result.map(
    Money.allocate(
      base,
      Array.map(due, ({ amount }) => amount.amount),
      // It is whole minor units already, so nothing is rounded.
      Money.halfEven(base.currency),
    ),
    (shares) =>
      Array.zipWith(due, shares, (each, share) =>
        recorded({ ...fields, ...each, base: share, currency: each.amount.currency }),
      ),
  );

const violation = (code: string, reason: string) =>
  new BizError.BusinessRuleViolation({ code, reason, details: Option.none() });

/** Refuses what a module says is owed, unless it is so many whole cents of one currency, and as many of the base. */
export const checkOwed = (
  amounts: Array.NonEmptyReadonlyArray<Money.Money>,
  base: Money.Money,
  baseCurrency: Currency.CurrencyCode,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const { currency } = Array.headNonEmpty(amounts);
    if (!Array.every(amounts, (each) => each.currency === currency)) {
      yield* Result.fail(violation("payables.mixed-currencies", "A document is in one currency"));
    }
    const minor = yield* Result.all(Array.map(amounts, Money.toMinorUnits));
    if (!Array.every(minor, (each) => each > 0n)) {
      yield* Result.fail(violation("payables.wrong-amount", "What is owed is more than nothing"));
    }
    const inBase = yield* Money.toMinorUnits(base);
    const total = Array.reduce(minor, 0n, (sum, each) => sum + each);
    const isWrong =
      base.currency !== baseCurrency ||
      inBase < 0n ||
      (currency === baseCurrency && inBase !== total);
    if (isWrong) {
      yield* Result.fail(
        violation("payables.wrong-base", "The base amount is not what the instalments come to"),
      );
    }
  });

const changed = (
  payable: Payable.Payable,
  changes: Partial<
    Pick<Payable.Payable, "hold" | "disputed" | "paying" | "settlements" | "cancelled">
  >,
  eventOf: (next: Payable.Payable) => ReadonlyArray<Happened>,
): Decided<Payable.Payable> => {
  const next = derived({ ...fieldsOf(payable), ...changes });
  return { next, events: eventOf(next) };
};

const isHeld = ({ hold, disputed }: Pick<Payable.Payable, "hold" | "disputed">) =>
  Option.isSome(hold) || Option.isSome(disputed);

/** A payable with what holds it changed. The event is of the first that holds it, and the last that lets go. */
const holding = (
  payable: Payable.Payable,
  changes: Partial<Pick<Payable.Payable, "hold" | "disputed">>,
): Decided<Payable.Payable> =>
  changed(payable, changes, (next) => {
    if (isHeld(next) === isHeld(payable)) return [];
    const event = isHeld(next) ? PayableEvent.Held : PayableEvent.Released;
    return [happened(event, PayableEvent.payloadOf(next))];
  });

/** A payable that is not to be paid for now. */
export const held = (
  payable: Payable.Payable,
  reason: Option.Option<string>,
  stamp: Audit.Stamp,
): Decided<Payable.Payable> => holding(payable, { hold: Option.some({ ...stamp, reason }) });

/** A payable that nobody holds any more. */
export const released = (payable: Payable.Payable): Decided<Payable.Payable> =>
  holding(payable, { hold: Option.none() });

/** A payable whose document is disputed, or is so no more when `dispute` is `None`. */
export const disputed = (
  payable: Payable.Payable,
  dispute: Option.Option<Payable.Dispute>,
): Decided<Payable.Payable> => holding(payable, { disputed: dispute });

/** What is left of a payable's amount and base once payments are taken off, whether or not it is cancelled. */
const leftOf = ({ amount, base, settlements }: Pick<Fields, "amount" | "base" | "settlements">) =>
  Array.reduce(
    Payable.settlementsOf({ settlements }),
    { amount: amount.amount, base: base.amount },
    (left, each) => ({
      amount: BigDecimal.subtract(left.amount, each.amount.amount),
      base: BigDecimal.subtract(left.base, each.base.amount),
    }),
  );

/**
 * What paying some of a payable takes off its base amount. What is left of
 * the one is split as the other is, so that no part of it stays when all is paid.
 */
export const baseOf = (
  payable: Payable.Payable,
  { amount }: Money.Money,
): Result.Result<Money.Money, BizError.BusinessRuleViolation> => {
  const left = leftOf(payable);
  const { currency } = payable.base;
  return Result.map(
    Money.allocate(
      Money.make(left.base, currency),
      [amount, BigDecimal.subtract(left.amount, amount)],
      Money.halfEven(currency),
    ),
    ([base]) => base,
  );
};

const later = O.max<CalendarDate.CalendarDate>(O.String);

/**
 * What a payable that is cancelled leaves to be put right, as a payable of
 * its own: a payment of it is a credit, and the return of one is owed.
 */
export type Counter = Pick<Payable.Payable, "kind" | "amount" | "base" | "date">;

/** What is decided of a payable, and the other that it makes, if any. */
export interface Moved extends Decided<Payable.Payable> {
  readonly counter: Option.Option<Counter>;
}

/** A payable that nothing happens to. */
export const unchanged = (payable: Payable.Payable): Moved => ({
  next: payable,
  events: [],
  counter: Option.none(),
});

/** A payable that a batch is to pay, so that no other may. */
export const taken = (payable: Payable.Payable, paying: Payable.Paying): Moved => ({
  ...changed(payable, { paying: Option.some(paying) }, () => []),
  counter: Option.none(),
});

/** A payable that a batch is to pay no more. */
export const given = (payable: Payable.Payable, batchId: Payable.PaymentBatchId): Moved =>
  Option.exists(payable.paying, (each) => each.batchId === batchId)
    ? { ...changed(payable, { paying: Option.none() }, () => []), counter: Option.none() }
    : unchanged(payable);

const opposite = { owed: "credit", credit: "owed" } as const;

/** A payable that is owed no more, from a day on, but never from before it was owed. */
export const cancelled = (
  payable: Payable.Payable,
  on: CalendarDate.CalendarDate,
  stamp: Audit.Stamp,
): Moved => {
  if (Option.isSome(payable.cancelled)) {
    return unchanged(payable);
  }
  const date = later(on, payable.date);
  const left = leftOf(payable);
  const paid = BigDecimal.subtract(payable.amount.amount, left.amount);
  return {
    ...changed(payable, { cancelled: Option.some({ ...stamp, on: date }) }, (next) => [
      happened(PayableEvent.Cancelled, PayableEvent.amountsOf(next)),
    ]),
    counter: BigDecimal.isZero(paid)
      ? Option.none()
      : Option.some({
          kind: opposite[payable.kind],
          amount: Money.make(paid, payable.currency),
          base: Money.make(
            BigDecimal.subtract(payable.base.amount, left.base),
            payable.base.currency,
          ),
          date,
        }),
  };
};

/** A payable that a payment took something off. */
export const settled = (
  payable: Payable.Payable,
  settlement: Omit<Payable.Settlement, "returnedOn">,
): Moved => {
  const on = later(settlement.on, payable.date);
  if (Option.isSome(payable.cancelled)) {
    return {
      ...given(payable, settlement.batchId),
      counter: Option.some({
        kind: opposite[payable.kind],
        ...Struct.pick(settlement, ["amount", "base"]),
        date: on,
      }),
    };
  }
  const made = { ...settlement, on, returnedOn: Option.none() };
  return {
    ...changed(
      payable,
      {
        paying: Option.none(),
        settlements: Option.some(
          Option.match(payable.settlements, {
            onNone: () => Array.of(made),
            onSome: Array.append(made),
          }),
        ),
      },
      (next) => [happened(PayableEvent.Settled, PayableEvent.settlingOf(next, made, on))],
    ),
    counter: Option.none(),
  };
};

/** A payable whose payment came back, if that payment settled it. */
export const reopened = (
  payable: Payable.Payable,
  { paymentId, amount, base }: Pick<Payable.Settlement, "paymentId" | "amount" | "base">,
  day: CalendarDate.CalendarDate,
): Moved => {
  const on = later(day, payable.date);
  if (Option.isSome(payable.cancelled)) {
    return {
      next: payable,
      events: [],
      counter: Option.some({ kind: payable.kind, amount, base, date: on }),
    };
  }
  const settlement = Array.findFirst(
    Payable.settlementsOf(payable),
    (each) => each.paymentId === paymentId,
  );
  return Option.match(settlement, {
    onNone: () => unchanged(payable),
    onSome: (made) => {
      const returnedOn = later(on, made.on);
      return {
        ...changed(
          payable,
          {
            settlements: Option.map(
              payable.settlements,
              Array.map((each) =>
                each === made ? { ...each, returnedOn: Option.some(returnedOn) } : each,
              ),
            ),
          },
          (next) => [
            happened(PayableEvent.Reopened, PayableEvent.settlingOf(next, made, returnedOn)),
          ],
        ),
        counter: Option.none(),
      };
    },
  });
};

/** The payable that puts right what one that is cancelled left. */
export const countering = (
  payable: Payable.Payable,
  { date, ...counter }: Counter,
  fields: Pick<Fields, "id" | "instalment" | "audit">,
): Decided<Payable.Payable> =>
  recorded({
    ...Struct.pick(payable, [
      "companyId",
      "payeeId",
      "number",
      "reference",
      "accountCategory",
      "currency",
    ]),
    ...fields,
    ...counter,
    entityKind: Payable.ENTITY,
    entityId: payable.id,
    date,
    dueOn: date,
  });

/** A change of what a company owes: more above zero, and less below it. */
export interface Entry {
  /** What tells it from the payable's others. It never changes. */
  readonly key: string;
  /** The day it counts from. */
  readonly on: CalendarDate.CalendarDate;
  /** By how much, in minor units of the payable's currency. */
  readonly amount: bigint;
}

/** What one payment changed of what was owed: by how much it is less, and is more again once it came back. */
const settling =
  (sign: bigint) =>
  ({ paymentId, on, returnedOn, amount }: Payable.Settlement) =>
    Result.map(Money.toMinorUnits(amount), (minor): ReadonlyArray<Entry> => {
      const paid = sign * minor;
      return [
        { key: `paid:${paymentId}`, on, amount: -paid },
        ...Option.toArray(
          Option.map(returnedOn, (day) => ({
            key: `returned:${paymentId}`,
            on: day,
            amount: paid,
          })),
        ),
      ];
    });

/** Every change of what is owed that a payable has made. One is only ever added. */
export const entriesOf = (
  payable: Payable.Payable,
): Result.Result<ReadonlyArray<Entry>, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const sign = payable.kind === "owed" ? 1n : -1n;
    const first: Entry = {
      key: "recorded",
      on: payable.date,
      amount: sign * (yield* Money.toMinorUnits(payable.amount)),
    };
    const changes = yield* Result.all(
      Array.map(
        Option.getOrElse(payable.settlements, () => Array.empty<Payable.Settlement>()),
        settling(sign),
      ),
    );
    const entries = [first, ...Array.flatten(changes)];
    const left = Array.reduce(entries, 0n, (sum, { amount }) => sum + amount);

    return left === 0n
      ? entries
      : [
          ...entries,
          ...Option.toArray(
            Option.map(payable.cancelled, ({ on }) => ({ key: "cancelled", on, amount: -left })),
          ),
        ];
  });

/** What is outstanding of a payee in one part of an ageing, in minor units. */
export interface Part {
  readonly payeeId: Party.PartyId;
  readonly currency: Currency.CurrencyCode;
  /** Which part: 0 is what is not past due, and 1 the first band. */
  readonly index: number;
  readonly amount: bigint;
}

const byPayee: O.Order<Part> = O.combine(
  O.mapInput(O.String, ({ payeeId }) => payeeId),
  O.mapInput(O.String, ({ currency }) => currency),
);

const sumOf = (parts: ReadonlyArray<Part>, currency: Currency.CurrencyCode) =>
  Money.fromMinorUnits(
    Array.reduce(parts, 0n, (sum, { amount }) => sum + amount),
    currency,
  );

/** The rows of an ageing with so many bands, without those who are owed nothing in any. */
export const rowsOf = (
  parts: ReadonlyArray<Part>,
  bands: AgeingBands.AgeingBands,
): ReadonlyArray<Ageing.Row> =>
  Array.match(
    Array.sort(
      Array.filter(parts, ({ amount }) => amount !== 0n),
      byPayee,
    ),
    {
      onEmpty: () => [],
      onNonEmpty: (owed) =>
        Array.map(
          Array.groupWith(owed, (left, right) => byPayee(left, right) === 0),
          (own) => {
            const { payeeId, currency } = Array.headNonEmpty(own);
            const inPart = (at: number) =>
              sumOf(
                Array.filter(own, ({ index }) => index === at),
                currency,
              );
            return {
              payeeId,
              currency,
              notDue: inPart(0),
              overdue: Array.makeBy(bands.length + 1, (band) => inPart(band + 1)),
              total: sumOf(own, currency),
            };
          },
        ),
    },
  );
