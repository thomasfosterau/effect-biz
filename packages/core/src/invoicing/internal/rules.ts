/** What the commands on an invoice decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Equivalence from "effect/Equivalence";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Company from "../../Company.js";
import * as Currency from "../../Currency.js";
import type * as DomainEvent from "../../DomainEvent.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, happened } from "../../internal/service.js";
import * as Money from "../../Money.js";
import type * as NumberSequence from "../../NumberSequence.js";
import type * as PaymentTerm from "../../payment-terms/PaymentTerm.js";
import * as Rounding from "../../Rounding.js";
import type * as Calculation from "../../tax/Calculation.js";
import type * as Conversion from "../../tax/Conversion.js";
import type * as Document from "../Document.js";
import * as Invoice from "../Invoice.js";
import * as InvoiceEvent from "../InvoiceEvent.js";

/** A rule of the module that a command would break. */
export const violation = (
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): BizError.BusinessRuleViolation =>
  new BizError.BusinessRuleViolation({
    code: `invoicing.${code}`,
    reason,
    details: Option.fromUndefinedOr(details),
  });

/** Refuses to raise a document for a request that has one. */
export const alreadyRaised = (requestKey: Document.RequestKey): BizError.BusinessRuleViolation =>
  violation("already-raised", "What was asked for is raised already", { requestKey });

/**
 * Refuses to bring back a draft that was raised for a request: whoever asked
 * was told that there is none, and may have asked again.
 */
export const restorable = ({
  status,
  requestKey,
}: Pick<Invoice.Invoice, "status" | "requestKey">): Result.Result<
  void,
  BizError.BusinessRuleViolation
> =>
  status === "draft" && Option.isSome(requestKey)
    ? Result.fail(violation("request-closed", "Whoever asked for it was told that there is none"))
    : Result.void;

/** Whether a day, or that there is none, is the same. */
const isSameDay = Option.makeEquivalence(Equivalence.String);

const policyFor = (mode: Rounding.RoundingMode, currency: Currency.CurrencyCode) =>
  new Rounding.RoundingPolicy({ mode, scale: Currency.minorUnits(currency) });

const totalOf = (currency: Currency.CurrencyCode, amounts: ReadonlyArray<Money.Money>) =>
  Money.make(BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount)), currency);

/**
 * What a line comes to: the amount given, which has to be in whole minor units
 * (`core.money-scale`), or its quantity at its price, rounded. A price in
 * another currency than the document's is a `ValidationError`.
 */
export const amountOf = (
  { quantity, unitPrice, amount }: Document.LineInput,
  currency: Currency.CurrencyCode,
  mode: Rounding.RoundingMode,
): Result.Result<Money.Money, BizError.ValidationError | BizError.BusinessRuleViolation> => {
  const isForeign = Array.some(
    [unitPrice, amount],
    (price) => price !== undefined && price.currency !== currency,
  );
  if (isForeign) {
    return Result.fail(BizError.invalid(["lines"], `The invoice is in ${currency}`));
  }
  return amount === undefined
    ? Result.succeed(
        // `LineInput` has a quantity and a price where it has no amount.
        quantity === undefined || unitPrice === undefined
          ? Money.zero(currency)
          : Money.round(Money.multiply(unitPrice, quantity.amount), policyFor(mode, currency)),
      )
    : Result.map(Money.toMinorUnits(amount), () => amount);
};

/** What the customer owes for some lines: with the tax, where that is known. */
export const totalDue = (
  currency: Currency.CurrencyCode,
  lines: ReadonlyArray<Pick<Document.Line, "amount">>,
  tax: Option.Option<Calculation.Calculation>,
): Money.Money =>
  Option.match(tax, {
    onNone: () =>
      totalOf(
        currency,
        Array.map(lines, ({ amount }) => amount),
      ),
    onSome: ({ gross }) => gross,
  });

/** What is due when, for a document without payment terms: all of it, on its own day. */
export const dueAtOnce = (
  on: CalendarDate.CalendarDate,
  total: Money.Money,
): ConstructorParameters<typeof PaymentTerm.Schedule>[0] => ({
  instalments: [{ dueOn: on, amount: total }],
  dueOn: on,
  earlyPayment: Option.none(),
});

/** Fields of an invoice with its status worked out. */
export const derived = (
  fields: Omit<ConstructorParameters<typeof Invoice.Invoice>[0], "status">,
): Invoice.Invoice => new Invoice.Invoice({ ...fields, status: Invoice.statusOf(fields) });

/** An invoice after a change, with what happened. */
const decided = <P>(
  invoice: Invoice.Invoice,
  changes: Partial<Invoice.Invoice>,
  event: DomainEvent.DomainEvent<string, P, unknown>,
  payload: (next: Invoice.Invoice) => P,
): Decided<Invoice.Invoice> => {
  const next = derived({ ...fieldsOf(invoice), ...changes });
  return { next, events: [happened(event, payload(next))] };
};

/** A new draft. */
export const drafted = (next: Invoice.Invoice): Decided<Invoice.Invoice> => ({
  next,
  events: [happened(InvoiceEvent.Created, InvoiceEvent.payloadOf(next))],
});

/** A draft after a change. */
export const updated = (
  invoice: Invoice.Invoice,
  changes: Partial<Invoice.Invoice>,
): Decided<Invoice.Invoice> =>
  decided(invoice, changes, InvoiceEvent.Updated, InvoiceEvent.payloadOf);

/** What issuing a draft fixes. */
export interface Issue extends Pick<
  Invoice.Invoice,
  "accountCategory" | "billTo" | "date" | "dueOn" | "lines" | "schedule" | "total"
> {
  readonly number: NumberSequence.DocumentNumber;
  readonly tax: Calculation.Calculation;
  readonly base: Conversion.Conversion;
  readonly issued: Document.Mark;
}

/** The company, as an invoice names it. */
export const issuerOf = ({
  legalName,
  tradingName,
  registrations,
}: Pick<Company.Company, "legalName" | "tradingName" | "registrations">): Document.Issuer => ({
  legalName,
  tradingName,
  registrations,
});

/** A draft as it is issued. */
export const issued = (
  invoice: Invoice.Invoice,
  company: Company.Company,
  { number, tax, base, issued: mark, ...fixed }: Issue,
): Decided<Invoice.Invoice> =>
  decided(
    invoice,
    {
      ...fixed,
      number: Option.some(number),
      issuer: Option.some(issuerOf(company)),
      tax: Option.some(tax),
      base: Option.some(base),
      issued: Option.some(mark),
    },
    InvoiceEvent.Issued,
    (next) => ({
      ...InvoiceEvent.payloadOf(next),
      number,
      date: next.date,
      dueOn: next.dueOn,
      total: next.total,
      tax: tax.tax,
      baseTotal: base.gross,
    }),
  );

/** A day that was asked for, if any, and today. */
export interface Asked {
  readonly given: Option.Option<CalendarDate.CalendarDate>;
  readonly today: CalendarDate.CalendarDate;
}

/** The day given or today, which is not before another: a later one stands in for today. */
export const dayFrom = (
  date: CalendarDate.CalendarDate,
  { given, today }: Asked,
  refusal: () => BizError.BusinessRuleViolation,
): Result.Result<CalendarDate.CalendarDate, BizError.BusinessRuleViolation> =>
  Result.fromOption(
    Option.filter(
      Option.orElse(given, () => Option.some(today < date ? date : today)),
      (on) => on >= date,
    ),
    refusal,
  );

/** The day a document is taken back on, which is not before its own. */
export const voidedOn = (date: CalendarDate.CalendarDate, asked: Asked) =>
  dayFrom(date, asked, () =>
    violation("void-before-date", "Nothing is voided before its own day", { date }),
  );

/**
 * An invoice as it is voided, on the day given or today. One of a later day
 * than today is voided on its own.
 */
export const voided = (
  invoice: Invoice.Invoice,
  mark: Document.Mark,
  asked: Asked,
): Result.Result<Decided<Invoice.Invoice>, BizError.BusinessRuleViolation> =>
  Option.isSome(invoice.credited)
    ? Result.fail(violation("credited", "An invoice is not voided while it has a credit note"))
    : Result.map(voidedOn(invoice.date, asked), (on) =>
        decided(
          invoice,
          { voided: Option.some({ ...mark, on }), paidOn: Option.none() },
          InvoiceEvent.Voided,
          (next) => ({
            ...InvoiceEvent.payloadOf(next),
            on,
          }),
        ),
      );

/** An invoice that is paid, or no longer. Nothing happens to one that said so already. */
export const paid = (
  invoice: Invoice.Invoice,
  { paidOn }: Invoice.PaidInput,
): Decided<Invoice.Invoice> => {
  if (isSameDay(invoice.paidOn, paidOn)) return { next: invoice, events: [] };
  return Option.match(paidOn, {
    onNone: () => decided(invoice, { paidOn }, InvoiceEvent.Unpaid, InvoiceEvent.payloadOf),
    onSome: (on) =>
      decided(invoice, { paidOn }, InvoiceEvent.Paid, (next) => ({
        ...InvoiceEvent.payloadOf(next),
        on,
      })),
  });
};

/** An invoice after its credit notes have come to so much. */
export const credited = (
  invoice: Invoice.Invoice,
  notes: ReadonlyArray<{ readonly total: Money.Money }>,
): Decided<Invoice.Invoice> => {
  const sum = totalOf(
    invoice.currency,
    Array.map(notes, ({ total }) => total),
  );
  return decided(
    invoice,
    { credited: Array.isReadonlyArrayEmpty(notes) ? Option.none() : Option.some(sum) },
    InvoiceEvent.Credited,
    (next) => ({ ...InvoiceEvent.payloadOf(next), credited: sum }),
  );
};
