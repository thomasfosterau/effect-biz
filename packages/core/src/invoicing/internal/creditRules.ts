/** What the commands on a credit note decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as BizError from "../../BizError.js";
import type * as Company from "../../Company.js";
import * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import type * as DomainEvent from "../../DomainEvent.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, happened } from "../../internal/service.js";
import * as Money from "../../Money.js";
import type * as NumberSequence from "../../NumberSequence.js";
import * as Quantity from "../../Quantity.js";
import * as Rounding from "../../Rounding.js";
import * as Crediting from "../../tax/Crediting.js";
import * as CreditNote from "../CreditNote.js";
import * as CreditNoteEvent from "../CreditNoteEvent.js";
import * as Document from "../Document.js";
import * as Invoice from "../Invoice.js";
import { type Asked, dayFrom, issuerOf, violation, voidedOn } from "./rules.js";

/** An invoice that may be credited, and what was credited of it so far. */
export interface Creditable {
  readonly invoice: Pick<Invoice.Invoice, "lines">;
  /** Its amounts, as it was issued. */
  readonly document: Crediting.Document;
  /** Its credit notes that are issued. */
  readonly earlier: ReadonlyArray<Pick<CreditNote.CreditNote, "lines" | "tax" | "base">>;
  /** How the company rounds. */
  readonly mode: Rounding.RoundingMode;
}

/** The amounts of an invoice, once it is issued. */
export const documentOf = ({
  tax,
  base,
  isTaxInclusive,
}: Pick<Invoice.Invoice, "tax" | "base" | "isTaxInclusive">): Option.Option<Crediting.Document> =>
  Option.map(Option.all({ tax, base }), (amounts) => ({ ...amounts, isTaxInclusive }));

const overCredited = (details: Readonly<Record<string, string>>) =>
  violation("over-credited", "More is credited than is left of the invoice", details);

/** How much of a line's quantity was credited so far. */
const countedOf = ({ earlier }: Creditable, id: Document.LineId) =>
  BigDecimal.sumAll(
    Array.flatMap(earlier, ({ lines }) =>
      Array.flatMap(lines, (line) =>
        line.id === id ? Option.toArray(Option.map(line.quantity, ({ amount }) => amount)) : [],
      ),
    ),
  );

/** What a part of a line's quantity comes to: what it adds to the share of all that is credited of it. */
const partOf = (
  amount: Money.Money,
  whole: Quantity.Quantity,
  before: BigDecimal.BigDecimal,
  quantity: Quantity.Quantity,
  mode: Rounding.RoundingMode,
) => {
  const policy = new Rounding.RoundingPolicy({
    mode,
    scale: Currency.minorUnits(amount.currency),
  });
  const shareOf = (part: BigDecimal.BigDecimal) =>
    Option.getOrElse(
      Decimal.divide(BigDecimal.multiply(amount.amount, part), whole.amount, policy),
      () => Decimal.zero,
    );
  return Money.make(
    BigDecimal.subtract(shareOf(BigDecimal.sum(before, quantity.amount)), shareOf(before)),
    amount.currency,
  );
};

/** What is credited of a line that is billed. */
const creditOf = (
  creditable: Creditable,
  line: Document.Line,
  { quantity, amount, description }: Omit<CreditNote.LineInput, "lineId">,
): Result.Result<Document.Line, BizError.ValidationError | BizError.BusinessRuleViolation> => {
  const { document, earlier, mode } = creditable;
  const before = countedOf(creditable, line.id);
  const counted = Option.filter(
    line.quantity,
    ({ unit }) => quantity === undefined || quantity.unit === unit,
  );
  if (quantity !== undefined && Option.isNone(counted)) {
    return Result.fail(BizError.invalid(["lines"], "The line is not billed in that unit"));
  }
  if (amount !== undefined && amount.currency !== line.amount.currency) {
    return Result.fail(BizError.invalid(["lines"], `The invoice is in ${line.amount.currency}`));
  }
  const rest = Option.filter(
    Option.map(
      counted,
      ({ amount: whole, unit }) =>
        new Quantity.Quantity({ amount: BigDecimal.subtract(whole, before), unit }),
    ),
    (left) => BigDecimal.isPositive(left.amount),
  );
  const isRest = quantity === undefined && amount === undefined;
  const credited = Option.orElse(Option.fromUndefinedOr(quantity), () =>
    isRest ? rest : Option.none(),
  );
  const own =
    amount ??
    Option.match(Option.all([Option.fromUndefinedOr(quantity), counted]), {
      onNone: () => Crediting.leftOf(document, earlier, line.id),
      onSome: ([part, whole]) => partOf(line.amount, whole, before, part, mode),
    });
  return Result.map(
    Money.toMinorUnits(own),
    () =>
      new Document.Line({
        ...fieldsOf(line),
        description: description ?? line.description,
        quantity: credited,
        unitPrice: Option.flatMap(credited, () => line.unitPrice),
        amount: own,
      }),
  );
};

/** The lines that a credit note is asked for, or all that is left of the invoice. */
export const linesOf = (
  creditable: Creditable,
  wanted: Option.Option<CreditNote.Lines>,
): Result.Result<
  ReadonlyArray<Document.Line>,
  BizError.ValidationError | BizError.BusinessRuleViolation
> => {
  const { invoice, document, earlier } = creditable;
  return Option.match(wanted, {
    onNone: () =>
      Result.flatMap(
        Result.all(
          Array.map(
            Array.filter(
              invoice.lines,
              ({ id }) => !Money.isZero(Crediting.leftOf(document, earlier, id)),
            ),
            (line) => creditOf(creditable, line, {}),
          ),
        ),
        (lines) =>
          Array.isReadonlyArrayEmpty(lines)
            ? Result.fail(violation("fully-credited", "Nothing is left of the invoice"))
            : Result.succeed(lines),
      ),
    onSome: (inputs) =>
      Result.all(
        Array.map(inputs, ({ lineId, ...input }) =>
          Result.flatMap(
            Result.fromOption(
              Array.findFirst(invoice.lines, ({ id }) => id === lineId),
              () => BizError.invalid(["lines"], "The invoice has no such line"),
            ),
            (line) => creditOf(creditable, line, input),
          ),
        ),
      ),
  });
};

/** What a credit note for some lines comes to, which is no more than is left of any of them. */
export const settle = (
  creditable: Creditable,
  lines: ReadonlyArray<Document.Line>,
): Result.Result<
  Pick<CreditNote.CreditNote, "lines" | "tax" | "base" | "total">,
  BizError.BusinessRuleViolation
> => {
  const { invoice, document, earlier, mode } = creditable;
  const billed = (id: Document.LineId) =>
    Option.flatMap(
      Array.findFirst(invoice.lines, (line) => line.id === id),
      ({ quantity }) => quantity,
    );
  const isOver = ({ id, quantity }: Document.Line) =>
    Option.exists(Option.all([quantity, billed(id)]), ([part, whole]) =>
      BigDecimal.isGreaterThan(
        BigDecimal.sum(countedOf(creditable, id), part.amount),
        whole.amount,
      ),
    );
  return Option.match(Array.findFirst(lines, isOver), {
    onSome: ({ id }) => Result.fail(overCredited({ lineId: id })),
    onNone: () =>
      Result.mapBoth(Crediting.credit(document, earlier, lines, mode), {
        onSuccess: ({ tax, base }) => ({ lines, tax, base, total: tax.gross }),
        onFailure: (error) =>
          error.code === "tax.over-credited"
            ? overCredited(Option.getOrElse(error.details, () => ({})))
            : error,
      }),
  });
};

/** The day of a credit note: that given or today, and not before its invoice's. */
export const creditedOn = ({ date }: Pick<Invoice.Invoice, "date">, asked: Asked) =>
  dayFrom(date, asked, () =>
    violation("credit-before-invoice", "An invoice is not credited before its own day", { date }),
  );

/** Fields of a credit note with its status worked out. */
export const creditNoteOf = (
  fields: Omit<ConstructorParameters<typeof CreditNote.CreditNote>[0], "status">,
): CreditNote.CreditNote =>
  new CreditNote.CreditNote({ ...fields, status: Invoice.statusOf(fields) });

/** A credit note after a change, with what happened. */
const decided = <P>(
  note: CreditNote.CreditNote,
  changes: Partial<CreditNote.CreditNote>,
  event: DomainEvent.DomainEvent<string, P, unknown>,
  payload: (next: CreditNote.CreditNote) => P,
): Decided<CreditNote.CreditNote> => {
  const next = creditNoteOf({ ...fieldsOf(note), ...changes });
  return { next, events: [happened(event, payload(next))] };
};

/** A new draft. */
export const creditDrafted = (next: CreditNote.CreditNote): Decided<CreditNote.CreditNote> => ({
  next,
  events: [happened(CreditNoteEvent.Created, CreditNoteEvent.payloadOf(next))],
});

/** A draft after a change. */
export const creditUpdated = (
  note: CreditNote.CreditNote,
  changes: Partial<CreditNote.CreditNote>,
): Decided<CreditNote.CreditNote> =>
  decided(note, changes, CreditNoteEvent.Updated, CreditNoteEvent.payloadOf);

/** What issuing a draft fixes. */
export interface CreditIssue extends Pick<
  CreditNote.CreditNote,
  "date" | "lines" | "tax" | "base" | "total"
> {
  readonly number: NumberSequence.DocumentNumber;
  readonly issued: Document.Mark;
}

/** A draft as it is issued. */
export const creditIssued = (
  note: CreditNote.CreditNote,
  company: Company.Company,
  { number, issued: mark, ...fixed }: CreditIssue,
): Decided<CreditNote.CreditNote> =>
  decided(
    note,
    {
      ...fixed,
      number: Option.some(number),
      issuer: Option.some(issuerOf(company)),
      issued: Option.some(mark),
    },
    CreditNoteEvent.Issued,
    (next) => ({
      ...CreditNoteEvent.payloadOf(next),
      number,
      date: next.date,
      total: next.total,
      tax: next.tax.tax,
      baseTotal: next.base.gross,
    }),
  );

/** A credit note as it is voided, on the day given or today. */
export const creditVoided = (
  note: CreditNote.CreditNote,
  mark: Document.Mark,
  asked: Asked,
): Result.Result<Decided<CreditNote.CreditNote>, BizError.BusinessRuleViolation> =>
  Result.map(voidedOn(note.date, asked), (on) =>
    decided(note, { voided: Option.some({ ...mark, on }) }, CreditNoteEvent.Voided, (next) => ({
      ...CreditNoteEvent.payloadOf(next),
      on,
    })),
  );
