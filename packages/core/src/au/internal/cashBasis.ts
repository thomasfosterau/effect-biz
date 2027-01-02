/**
 * What was sold and bought, on the cash basis: each document counts as far as
 * it is paid.
 *
 * What a document has of each tax code is shared out by how much of it is
 * settled, in the order that settlements were recorded. What each of them
 * brings is what has counted after it, less what had before, so that it never
 * changes once it is recorded, and a document that is paid in full has counted
 * in full, to the cent.
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import * as Bill from "../../bills/Bill.js";
import * as Decimal from "../../Decimal.js";
import type * as EntityRef from "../../EntityRef.js";
import * as CreditNote from "../../invoicing/CreditNote.js";
import * as Invoice from "../../invoicing/Invoice.js";
import * as Money from "../../Money.js";
import type * as Calculation from "../../tax/Calculation.js";
import type * as Conversion from "../../tax/Conversion.js";
import type * as ActivityStatement from "../ActivityStatement.js";
import { AUD, negated, partsOf, referTo, reversed, violation } from "./supplies.js";
import type { Movement, Part, Supply } from "./supplies.js";

type Settlement = ActivityStatement.Settlement;
type Refused = BizError.BusinessRuleViolation;

/** One thing recorded of a settlement: that it was made, or that it was taken back. */
interface Step extends Pick<Settlement, "on" | "at"> {
  readonly settlement: Settlement;
  readonly isUndo: boolean;
}

/** What a step brought, and whose it is. */
interface Counted extends Step {
  readonly movement: Movement;
}

const isSame = (one: EntityRef.EntityRef, other: EntityRef.EntityRef) =>
  one.entityKind === other.entityKind && one.entityId === other.entityId;

const isGiven = ({ amount }: Settlement) => BigDecimal.isPositive(amount.amount);

const grossOf = (parts: ReadonlyArray<Part>) =>
  BigDecimal.sumAll(Array.flatMap(parts, ({ net, tax }) => [net, tax]));

/** What some parts come to, each tax code once. */
const merged = (parts: ReadonlyArray<Part>): ReadonlyArray<Part> =>
  Array.map(Array.dedupe(Array.map(parts, ({ code }) => code)), (code) => {
    const own = Array.filter(parts, (part) => part.code === code);
    return {
      code,
      net: BigDecimal.sumAll(Array.map(own, ({ net }) => net)),
      tax: BigDecimal.sumAll(Array.map(own, ({ tax }) => tax)),
    };
  });

const less = (parts: ReadonlyArray<Part>, others: ReadonlyArray<Part>) =>
  merged([...parts, ...negated(others)]);

/** The share of some parts that an amount is of all of them, to the cent. */
const shareOf = (
  parts: ReadonlyArray<Part>,
  amount: BigDecimal.BigDecimal,
): ReadonlyArray<Part> => {
  const gross = grossOf(parts);
  const of = (each: BigDecimal.BigDecimal) =>
    Option.getOrElse(
      Decimal.divide(BigDecimal.multiply(each, amount), gross, Money.halfEven(AUD)),
      () => Decimal.zero,
    );

  return Array.map(parts, ({ code, net, tax }) => ({ code, net: of(net), tax: of(tax) }));
};

/** What happened to a document, in the order it was recorded. */
const stepsOf = (settlements: ReadonlyArray<Settlement>): ReadonlyArray<Step> =>
  Array.sort(
    Array.flatMap(settlements, (settlement): ReadonlyArray<Step> => [
      { settlement, isUndo: false, on: settlement.on, at: settlement.at },
      ...Array.map(Option.toArray(settlement.undone), ({ on, at }) => ({
        settlement,
        isUndo: true,
        on,
        at,
      })),
    ]),
    O.mapInput(DateTime.Order, ({ at }: Step) => at),
  );

/** What settles a document as things stand, and what has counted of it. */
interface Standing {
  readonly standing: ReadonlyArray<Settlement>;
  readonly before: ReadonlyArray<Part>;
}

/** A document, and what it has of each tax code. */
interface Known {
  readonly document: EntityRef.EntityRef;
  readonly parts: ReadonlyArray<Part>;
}

const isCredited = ({ by }: Settlement, notes: ReadonlyArray<Known>) =>
  Array.some(notes, ({ document }) => isSame(document, by));

const amountBy = (
  settlements: ReadonlyArray<Settlement>,
  matches: (settlement: Settlement) => boolean,
) =>
  BigDecimal.sumAll(
    Array.flatMap(settlements, (each) => (matches(each) ? [each.amount.amount] : [])),
  );

/**
 * What each step brought of a document. `notes` are its own credit notes:
 * one that is set against it is no money, and takes off what there is to pay.
 */
const counting = (
  { document, parts }: Known,
  settlements: ReadonlyArray<Settlement>,
  notes: ReadonlyArray<Known>,
): ReadonlyArray<Counted> => {
  const nothing: Standing = { standing: [], before: [] };
  const countedOf = (standing: ReadonlyArray<Settlement>) => {
    const due = less(
      parts,
      Array.flatMap(notes, (note) =>
        shareOf(
          note.parts,
          amountBy(standing, ({ by }) => isSame(by, note.document)),
        ),
      ),
    );
    const paid = amountBy(standing, (each) => !isCredited(each, notes));
    // With nothing to pay and something paid, it is taken back before long, at the rates it had.
    return shareOf(BigDecimal.isZero(grossOf(due)) ? parts : due, paid);
  };
  const [, counted] = Array.mapAccum(
    stepsOf(settlements),
    nothing,
    ({ standing, before }, step) => {
      const { settlement, isUndo, on, at } = step;
      const next = isUndo
        ? Array.filter(standing, (each) => each !== settlement)
        : [...standing, settlement];
      const after = countedOf(next);
      const movement: Movement = {
        document,
        on,
        at,
        parts: less(after, before),
        settledBy: Option.some(settlement.by),
      };

      return [
        { standing: next, before: after },
        { ...step, movement },
      ];
    },
  );

  return counted;
};

/**
 * A supply for each payment, with its being taken back. Whatever else changed
 * goes with the payment that was recorded first, so that it is an adjustment
 * once that one is reported.
 */
const supplied = (
  use: Supply["use"],
  counted: ReadonlyArray<Counted>,
  isPayment: (settlement: Settlement) => boolean,
): ReadonlyArray<Supply> => {
  const made = Array.filter(counted, ({ isUndo }) => !isUndo);
  const undoing = (one: Settlement) =>
    Array.flatMap(counted, ({ settlement, isUndo, movement }) =>
      isUndo && settlement === one ? [movement] : [],
    );
  const [payments, others] = Array.partition(made, (each) =>
    isGiven(each.settlement) && isPayment(each.settlement)
      ? Result.succeed(each)
      : Result.fail(each),
  );
  const rest = Array.flatMap(others, ({ settlement, movement }) => [
    movement,
    ...undoing(settlement),
  ]);

  return Array.match(payments, {
    onEmpty: () =>
      Array.map(others, ({ settlement, movement }) => ({
        use,
        isCredit: true,
        original: movement,
        changes: undoing(settlement),
      })),
    onNonEmpty: (some) =>
      Array.map(some, ({ settlement, movement }, index) => ({
        use,
        isCredit: false,
        original: movement,
        changes: [...undoing(settlement), ...(index === 0 ? rest : [])],
      })),
  });
};

/** What credits brought, which takes off what was sold or bought. */
const takenOff = (counted: ReadonlyArray<Counted>): ReadonlyArray<Counted> =>
  Array.map(counted, (each) => ({ ...each, movement: reversed(each.movement) }));

/** Refuses a settlement of what is not given, or that is not in dollars. */
const checked = (
  settlements: ReadonlyArray<Settlement>,
  known: ReadonlyArray<Known>,
): Result.Result<void, Refused> =>
  Option.match(
    Array.findFirst(
      settlements,
      ({ document, amount }) =>
        amount.currency !== AUD || !Array.some(known, (each) => isSame(each.document, document)),
    ),
    {
      onNone: () => Result.void,
      onSome: ({ document, amount: { currency } }) =>
        Result.fail(
          currency === AUD
            ? violation("no-document", "What was settled is not given", { ...document })
            : violation("not-in-dollars", "What was settled is to be given in AUD", {
                ...document,
                currency,
              }),
        ),
    },
  );

/** A document, and what it has of each tax code. */
const knownOf = (
  entityKind: string,
  id: string,
  tax: Calculation.Calculation,
  base: Conversion.Conversion,
): Result.Result<Known, Refused> => {
  const document = referTo(entityKind, id);
  return Result.map(partsOf(document, tax, base), (parts) => ({ document, parts }));
};

/** What was sold and bought, as far as it was paid. */
export const suppliesOf = ({
  invoices,
  creditNotes,
  bills,
  settlements,
}: Omit<ActivityStatement.Paid, "unallocated">): Result.Result<ReadonlyArray<Supply>, Refused> =>
  Result.gen(function* () {
    const sold = yield* Result.all(
      Array.flatMap(invoices, ({ id, tax, base }) =>
        Array.map(Option.toArray(Option.all([tax, base])), (amounts) =>
          knownOf(Invoice.ENTITY, id, ...amounts),
        ),
      ),
    );
    const credited = yield* Result.all(
      Array.map(creditNotes, ({ id, invoiceId, tax, base }) =>
        Result.map(knownOf(CreditNote.ENTITY, id, tax, base), (note) => ({ ...note, invoiceId })),
      ),
    );
    const bought = yield* Result.all(
      Array.map(bills, ({ id, kind, tax, base }) =>
        Result.map(knownOf(Bill.ENTITY, id, tax, base), (note) => ({ ...note, kind })),
      ),
    );
    yield* checked(settlements, [...sold, ...credited, ...bought]);

    const settling = ({ document }: Known) =>
      Array.filter(settlements, (each) => isSame(each.document, document));
    const sales = Array.flatMap(sold, (invoice) => {
      const notes = Array.filter(
        credited,
        ({ invoiceId }) => invoiceId === invoice.document.entityId,
      );
      // What a note took off its own invoice is counted there, and nothing of it was paid back.
      const repaid = Array.flatMap(notes, (note) =>
        takenOff(
          counting(
            note,
            Array.filter(settling(note), ({ by }) => !isSame(by, invoice.document)),
            [],
          ),
        ),
      );

      return supplied(
        "sales",
        [...counting(invoice, settling(invoice), notes), ...repaid],
        (each) => isSame(each.document, invoice.document) && !isCredited(each, notes),
      );
    });
    const purchases = Array.flatMap(bought, ({ kind, ...bill }) => {
      const counted = counting(bill, settling(bill), []);
      return kind === "bill"
        ? supplied("purchases", counted, () => true)
        : supplied("purchases", takenOff(counted), () => false);
    });

    return [...sales, ...purchases];
  });
