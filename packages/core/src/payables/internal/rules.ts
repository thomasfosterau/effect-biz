/** What happens to a payable, and what payables come to. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import type * as Currency from "../../Currency.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import * as Money from "../../Money.js";
import type * as Party from "../../party/Party.js";
import type * as Ageing from "../Ageing.js";
import * as Payable from "../Payable.js";
import * as PayableEvent from "../PayableEvent.js";

type Fields = ConstructorParameters<typeof Payable.Payable>[0];

/** Fields of a payable with what is left of it, and its status, worked out of the others. */
const derived = (fields: Omit<Fields, "status" | "outstanding">): Payable.Payable =>
  new Payable.Payable({
    ...fields,
    outstanding: Option.isSome(fields.cancelled) ? Money.zero(fields.currency) : fields.amount,
    status: Payable.statusOf(fields),
  });

/** A new payable. */
export const recorded = (
  fields: Omit<Fields, "status" | "outstanding" | "hold" | "cancelled">,
): Decided<Payable.Payable> => {
  const next = derived({ ...fields, hold: Option.none(), cancelled: Option.none() });
  return { next, events: [happened(PayableEvent.Recorded, PayableEvent.amountsOf(next))] };
};

const changed = (
  payable: Payable.Payable,
  changes: Partial<Pick<Payable.Payable, "hold" | "cancelled">>,
  eventOf: (next: Payable.Payable) => Happened,
): Decided<Payable.Payable> => {
  const next = derived({ ...fieldsOf(payable), ...changes });
  return { next, events: [eventOf(next)] };
};

/** A payable that is not to be paid for now. */
export const held = (
  payable: Payable.Payable,
  reason: Option.Option<string>,
  stamp: Audit.Stamp,
): Decided<Payable.Payable> =>
  changed(payable, { hold: Option.some({ ...stamp, reason }) }, (next) =>
    happened(PayableEvent.Held, PayableEvent.payloadOf(next)),
  );

/** A payable that may be paid again. */
export const released = (payable: Payable.Payable): Decided<Payable.Payable> =>
  changed(payable, { hold: Option.none() }, (next) =>
    happened(PayableEvent.Released, PayableEvent.payloadOf(next)),
  );

const later = O.max<CalendarDate.CalendarDate>(O.String);

/** A payable that is owed no more, from a day on, but never from before it was owed. */
export const cancelled = (
  payable: Payable.Payable,
  on: CalendarDate.CalendarDate,
  stamp: Audit.Stamp,
): Decided<Payable.Payable> =>
  Option.isSome(payable.cancelled)
    ? { next: payable, events: [] }
    : changed(
        payable,
        { cancelled: Option.some({ ...stamp, on: later(on, payable.date) }) },
        (next) => happened(PayableEvent.Cancelled, PayableEvent.amountsOf(next)),
      );

/** A change of what a company owes: more above zero, and less below it. */
export interface Entry {
  /** What tells it from the payable's others. It never changes. */
  readonly key: string;
  /** The day it counts from. */
  readonly on: CalendarDate.CalendarDate;
  /** By how much, in minor units of the payable's currency. */
  readonly amount: bigint;
}

/** Every change of what is owed that a payable has made. One is only ever added. */
export const entriesOf = ({
  kind,
  amount,
  date,
  cancelled: taken,
}: Payable.Payable): Result.Result<ReadonlyArray<Entry>, BizError.BusinessRuleViolation> =>
  Result.map(Money.toMinorUnits(amount), (minor) => {
    const owed = kind === "owed" ? minor : -minor;
    return [
      { key: "recorded", on: date, amount: owed },
      ...Option.toArray(Option.map(taken, ({ on }) => ({ key: "cancelled", on, amount: -owed }))),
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
  bands: Ageing.Bands,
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
