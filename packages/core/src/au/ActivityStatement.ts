/**
 * The GST figures of a company's activity statement (BAS) for some days,
 * worked out from its invoices, credit notes and bills, each figure with the
 * documents that it comes from.
 *
 * It is pure arithmetic on the accruals basis, which the tax office calls
 * non-cash: a document counts in full on its own day, paid or not. What
 * changes in a later period is an adjustment of that period, as the tax
 * office's accounts method has it. `./ActivityStatements` reads the documents.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as BizError from "../BizError.js";
import * as Bill from "../bills/Bill.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as EntityRef from "../EntityRef.js";
import * as CreditNote from "../invoicing/CreditNote.js";
import * as Invoice from "../invoicing/Invoice.js";
import * as Money from "../Money.js";
import * as Rounding from "../Rounding.js";
import type * as Calculation from "../tax/Calculation.js";
import type * as Conversion from "../tax/Conversion.js";
import * as TaxCode from "../tax/TaxCode.js";
import * as GstCodes from "./GstCodes.js";

/** The currency of every figure. */
const AUD = Currency.make("AUD");

/**
 * A label that this works out: those of what was sold and bought, `1A`, the
 * GST on sales, and `1B`, the GST on purchases.
 */
export const Label = Schema.Literals([...GstCodes.AmountLabel.literals, "1A", "1B"]);

/** A label that this works out. */
export type Label = typeof Label.Type;

/** What a document adds to a label, or takes off it. */
export const Entry = Schema.Struct({
  /** The document. */
  document: EntityRef.EntityRef,
  /** The day it counts on: that of the document, or the one it was voided on. */
  on: CalendarDate.CalendarDate,
  /** The tax code; `None` for an adjustment that the host gave. */
  code: Schema.OptionFromNullOr(TaxCode.Code),
  /** How much, to the cent. */
  amount: Money.Money,
  /** Whether it changes what an earlier statement had, or is a supplier's credit. */
  isAdjustment: Schema.Boolean,
});

/** What a document adds to a label. */
export type Entry = typeof Entry.Type;

/** What goes at a label. */
export const Figure = Schema.Struct({
  /** The label. */
  label: Label,
  /** What to report: whole dollars, without the cents. */
  reported: Money.Money,
  /** What the entries come to. */
  exact: Money.Money,
  /** What it comes from, by day. */
  entries: Schema.Array(Entry),
});

/** What goes at a label. */
export type Figure = typeof Figure.Type;

/** Whether the amounts at `G1` to `G11` have the GST in them. The statement asks for the choice. */
export const Amounts = Schema.Literals(["inclusive", "exclusive"]);

/** Whether the amounts at `G1` to `G11` have the GST in them. */
export type Amounts = typeof Amounts.Type;

/** The GST figures of an activity statement. */
export class ActivityStatement extends Schema.Class<
  ActivityStatement,
  { readonly brand: unique symbol }
>("@effect-biz/au/ActivityStatement/ActivityStatement")({
  /** Its first day. */
  from: CalendarDate.CalendarDate,
  /** Its last day. */
  to: CalendarDate.CalendarDate,
  /** Whether the amounts at `G1` to `G11` have the GST in them. */
  amounts: Amounts,
  /** Each label, in the order of the form. */
  figures: Schema.Array(Figure),
  /** What is owed for GST: `1A` less `1B`, as reported. A negative amount is a refund. */
  net: Money.Money,
  /**
   * Sales of an earlier period that were issued after its statement was
   * lodged. They belong to that period, and are in no figure here.
   */
  missed: Schema.Array(
    Schema.Struct({ document: EntityRef.EntityRef, on: CalendarDate.CalendarDate }),
  ),
}) {}

/** A change to GST that no document makes, such as a bad debt or something taken for private use. */
export const Adjustment = Schema.Struct({
  /** What it is for, such as the invoice that was written off. */
  document: EntityRef.EntityRef,
  /** The day it counts on. */
  on: CalendarDate.CalendarDate,
  /** Whether more GST is owed (`increasing`, at `1A`) or less (`decreasing`, at `1B`). */
  kind: Schema.Literals(["increasing", "decreasing"]),
  /** How much GST, never below zero. */
  gst: Money.Money.check(
    Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
      identifier: "AdjustedGst",
      title: "Adjusted GST",
      description: "An amount of zero or more",
      expected: "an amount of zero or more",
    }),
  ),
});

/** A change to GST that no document makes. */
export type Adjustment = typeof Adjustment.Type;

/** Which statement is wanted. */
export const Terms = Schema.Struct({
  /** Its first day. */
  from: CalendarDate.CalendarDate,
  /** Its last day. */
  to: CalendarDate.CalendarDate,
  /** Whether the amounts at `G1` to `G11` have the GST in them: they do unless given. */
  amounts: Schema.optionalKey(Amounts),
  /**
   * When the statement before this was lodged. What is dated before this one
   * and was recorded after that moment is then not lost: a bill is claimed
   * here, an adjustment is made here, and a sale is `missed`.
   */
  previousLodgedAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  /** When this one was lodged, if it was: what was recorded later is left out. */
  lodgedAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  /** Adjustments that no document makes. Those of other days are left out. */
  adjustments: Schema.optionalKey(Schema.Array(Adjustment)),
});

/** Which statement is wanted. */
export type Terms = typeof Terms.Type;

/** A company's documents. Drafts are left out, and so is what is not approved. */
export interface Documents {
  /** Its invoices: every one that a credit note here is for, too. */
  readonly invoices: ReadonlyArray<
    Pick<Invoice.Invoice, "id" | "date" | "tax" | "base" | "issued" | "voided">
  >;
  /** Its credit notes. */
  readonly creditNotes: ReadonlyArray<
    Pick<CreditNote.CreditNote, "id" | "invoiceId" | "date" | "tax" | "base" | "issued" | "voided">
  >;
  /** Its bills and supplier credits. */
  readonly bills: ReadonlyArray<
    Pick<Bill.Bill, "id" | "kind" | "date" | "tax" | "base" | "approved"> & {
      /** When it was voided, and the day that was for the company. */
      readonly voided: Option.Option<{
        readonly at: DateTime.Utc;
        readonly on: CalendarDate.CalendarDate;
      }>;
    }
  >;
}

const violation = (code: string, reason: string, details: Record<string, string>) =>
  new BizError.BusinessRuleViolation({
    code: `au.${code}`,
    reason,
    details: Option.some(details),
  });

/** What a document has of a tax code, in Australian dollars. */
interface Part {
  readonly code: TaxCode.Code;
  readonly net: BigDecimal.BigDecimal;
  readonly tax: BigDecimal.BigDecimal;
}

/** That a document counted from a day, or no longer did. */
interface Movement {
  readonly document: EntityRef.EntityRef;
  readonly on: CalendarDate.CalendarDate;
  /** When it was recorded. */
  readonly at: DateTime.Utc;
  readonly parts: ReadonlyArray<Part>;
}

/** Something sold or bought, and what changed of it afterwards. */
interface Supply {
  readonly use: TaxCode.Use;
  /** Whether it takes off a supply that it does not name. */
  readonly isCredit: boolean;
  readonly original: Movement;
  readonly changes: ReadonlyArray<Movement>;
}

const isOnOrBefore = O.isLessThanOrEqualTo(O.String);
const isBefore = O.isLessThan(O.String);
const later = O.max<CalendarDate.CalendarDate>(O.String);

/** What a document has of each tax code, in the company's own currency, which has to be the dollar. */
const partsOf = (
  document: EntityRef.EntityRef,
  { lines, codes }: Calculation.Calculation,
  base: Conversion.Conversion,
): Result.Result<ReadonlyArray<Part>, BizError.BusinessRuleViolation> =>
  base.gross.currency === AUD
    ? Result.succeed(
        Array.map(codes, ({ taxCodeId, code }) => ({
          code,
          net: BigDecimal.sumAll(
            Array.zipWith(lines, base.lines, (line, { net }) =>
              line.taxCodeId === taxCodeId ? net.amount : Decimal.zero,
            ),
          ),
          tax: BigDecimal.sumAll(
            Array.flatMap(base.codes, (each) =>
              each.taxCodeId === taxCodeId ? [each.tax.amount] : [],
            ),
          ),
        })),
      )
    : Result.fail(
        violation("not-in-dollars", "An activity statement is of a company that reports in AUD", {
          ...document,
          currency: base.gross.currency,
        }),
      );

const reversed = (movement: Movement): Movement => ({
  ...movement,
  parts: Array.map(movement.parts, ({ code, net, tax }) => ({
    code,
    net: BigDecimal.negate(net),
    tax: BigDecimal.negate(tax),
  })),
});

/** A document, and that it was taken back: never before its own day, as one dated ahead may be. */
const recorded = (
  movement: Movement,
  voided: Option.Option<Pick<Movement, "at" | "on">>,
): Array.NonEmptyReadonlyArray<Movement> => [
  movement,
  ...Array.map(Option.toArray(voided), ({ at, on }) => ({
    ...reversed(movement),
    at,
    on: later(on, movement.on),
  })),
];

const referTo = (entityKind: string, entityId: string): EntityRef.EntityRef => ({
  entityKind,
  entityId,
});

/** What was sold, with its credit notes. */
const salesOf = ({
  invoices,
  creditNotes,
}: Pick<Documents, "invoices" | "creditNotes">): Result.Result<
  ReadonlyArray<Supply>,
  BizError.BusinessRuleViolation
> =>
  Result.gen(function* () {
    const credits = yield* Result.all(
      Array.flatMap(creditNotes, ({ id, invoiceId, date, tax, base, issued, voided }) =>
        Array.map(Option.toArray(issued), ({ at }) => {
          const document = referTo(CreditNote.ENTITY, id);
          return Result.map(partsOf(document, tax, base), (parts) => ({
            invoiceId,
            movements: recorded(reversed({ document, on: date, at, parts }), voided),
          }));
        }),
      ),
    );
    const byInvoice = Array.reduce(
      credits,
      HashMap.empty<Invoice.InvoiceId, ReadonlyArray<Movement>>(),
      (all, { invoiceId, movements }) =>
        HashMap.modifyAt(all, invoiceId, (before) =>
          Option.some([...Option.getOrElse(before, () => []), ...movements]),
        ),
    );
    const sales = yield* Result.all(
      Array.flatMap(invoices, ({ id, date, tax, base, issued, voided }) =>
        Option.toArray(
          Option.map(Option.all([issued, tax, base]), ([{ at }, calculated, converted]) => {
            const document = referTo(Invoice.ENTITY, id);
            return Result.map(partsOf(document, calculated, converted), (parts) => {
              const [original, ...taken] = recorded({ document, on: date, at, parts }, voided);
              return {
                id,
                use: "sales" as const,
                isCredit: false,
                original,
                changes: [...Option.getOrElse(HashMap.get(byInvoice, id), () => []), ...taken],
              };
            });
          }),
        ),
      ),
    );
    const orphan = Array.findFirst(
      credits,
      ({ invoiceId }) => !Array.some(sales, ({ id }) => id === invoiceId),
    );

    return yield* Option.match(orphan, {
      onNone: () => Result.succeed(sales),
      onSome: ({ invoiceId }) =>
        Result.fail(
          violation("no-invoice", "A credit note is for an invoice that is not given", {
            invoiceId,
          }),
        ),
    });
  });

/** What was bought, and what suppliers took off. */
const purchasesOf = ({
  bills,
}: Pick<Documents, "bills">): Result.Result<
  ReadonlyArray<Supply>,
  BizError.BusinessRuleViolation
> =>
  Result.all(
    Array.flatMap(bills, ({ id, kind, date, tax, base, approved, voided }) =>
      Array.map(Option.toArray(approved), ({ at }) => {
        const document = referTo(Bill.ENTITY, id);
        return Result.map(partsOf(document, tax, base), (parts) => {
          const movement = { document, on: date, at, parts };
          const [original, ...changes] = recorded(
            kind === "bill" ? movement : reversed(movement),
            voided,
          );
          return {
            use: "purchases" as const,
            isCredit: kind === "credit",
            original,
            changes,
          };
        });
      }),
    ),
  );

/** Where a movement counts, as a statement's period and what was lodged have it. */
const timing = ({ from, to, previousLodgedAt, lodgedAt }: Terms) => {
  const isKnown = ({ at }: Movement) =>
    lodgedAt === undefined || DateTime.isLessThanOrEqualTo(at, lodgedAt);
  /** It is of an earlier period, and came too late for the statement that it belongs to. */
  const isLate = (movement: Movement) =>
    isBefore(movement.on, from) &&
    previousLodgedAt !== undefined &&
    DateTime.isGreaterThan(movement.at, previousLodgedAt);
  const isWithin = ({ on }: Pick<Movement, "on">) => isOnOrBefore(from, on) && isOnOrBefore(on, to);
  return {
    isLate,
    isWithin,
    counts: (movement: Movement) => isKnown(movement) && (isWithin(movement) || isLate(movement)),
  };
};

type Timing = ReturnType<typeof timing>;

/** An entry with its label. */
type Placed = readonly [Label, Entry];

const entryOf = (
  { document, on }: Movement,
  code: TaxCode.Code,
  amount: BigDecimal.BigDecimal,
  isAdjustment: boolean,
): Entry => ({
  document,
  on,
  code: Option.some(code),
  amount: Money.make(amount, AUD),
  isAdjustment,
});

/** The GST of what an earlier statement had: more owed goes to `1A`, and less to `1B`. */
const adjusted = (use: TaxCode.Use, movements: ReadonlyArray<Movement>): ReadonlyArray<Placed> => {
  const owed = (tax: BigDecimal.BigDecimal) => (use === "sales" ? tax : BigDecimal.negate(tax));
  const change = BigDecimal.sumAll(
    Array.flatMap(movements, ({ parts }) => Array.map(parts, ({ tax }) => owed(tax))),
  );
  const isIncreasing = !BigDecimal.isNegative(change);
  return Array.flatMap(movements, (movement) =>
    Array.map(movement.parts, ({ code, tax }): Placed => {
      const amount = owed(tax);
      return [
        isIncreasing ? "1A" : "1B",
        entryOf(movement, code, isIncreasing ? amount : BigDecimal.negate(amount), true),
      ];
    }),
  );
};

/** What is reported for the first time, with what had changed of it by then. */
const reported = (
  use: TaxCode.Use,
  movements: ReadonlyArray<Movement>,
  labels: GstCodes.Labels,
  amounts: Amounts,
): Result.Result<ReadonlyArray<Placed>, BizError.BusinessRuleViolation> =>
  Result.map(
    Result.all(
      Array.flatMap(movements, (movement) =>
        Array.map(movement.parts, ({ code, net, tax }) =>
          Result.map(
            Result.fromOption(GstCodes.reportedAt(labels, code), () =>
              violation("unknown-tax-code", `Nobody has said where ${code} is reported`, { code }),
            ),
            (at): ReadonlyArray<Placed> => {
              const amount = amounts === "inclusive" ? BigDecimal.sum(net, tax) : net;
              return [
                ...Array.map(at, (label): Placed => [
                  label,
                  entryOf(movement, code, amount, false),
                ]),
                [use === "sales" ? "1A" : "1B", entryOf(movement, code, tax, false)],
              ];
            },
          ),
        ),
      ),
    ),
    Array.flatten,
  );

/** What one supply brings to a statement. */
const placed = (
  { use, isCredit, original, changes }: Supply,
  { isLate, isWithin, counts }: Timing,
  labels: GstCodes.Labels,
  amounts: Amounts,
) => {
  const all = [original, ...changes];
  const counted = Array.filter(all, counts);
  const isNew = counts(original);
  if (isCredit) return Result.succeed(adjusted(use, counted));
  // A late sale belongs to its own period, with what was late of it.
  if (isNew && !isWithin(original) && use === "sales") {
    return Result.succeed(
      adjusted(
        use,
        Array.filter(counted, (each) => !isLate(each)),
      ),
    );
  }
  return isNew ? reported(use, counted, labels, amounts) : Result.succeed(adjusted(use, counted));
};

const toDollars = new Rounding.RoundingPolicy({ mode: "to-zero", scale: 0 });

const figureOf = (entries: ReadonlyArray<Placed>, label: Label): Figure => {
  const own = Array.sort(
    Array.flatMap(entries, ([at, entry]) =>
      at === label && !Money.isZero(entry.amount) ? [entry] : [],
    ),
    O.mapInput(O.String, ({ on }: Entry) => on),
  );
  const exact = Money.make(BigDecimal.sumAll(Array.map(own, ({ amount }) => amount.amount)), AUD);
  return { label, reported: Money.round(exact, toDollars), exact, entries: own };
};

/**
 * The GST figures of a period, on the accruals basis.
 *
 * - A sale or a purchase is reported in full in the period of its own day,
 *   less what was credited or voided in that period.
 * - What is credited or voided in a later one is an adjustment of that
 *   period, and leaves `G1` to `G11` alone. More GST owed goes to `1A`, and
 *   less to `1B`.
 * - A supplier's credit does not say which bill it is for, so it is always an
 *   adjustment, at `1A`.
 *
 * It is for a company whose base currency is the Australian dollar
 * (`au.not-in-dollars`). A tax code that `labels` lacks is refused
 * (`au.unknown-tax-code`), as is a period that ends before it begins
 * (`au.period-backwards`).
 *
 * @example
 * ```ts
 * import { BigDecimal, Result } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as ActivityStatement from "@thomasfosterau/effect-biz/au/ActivityStatement";
 *
 * const day = CalendarDate.CalendarDate.make;
 *
 * // A quarter with nothing in it but a customer's debt, written off.
 * const statement = Result.getOrThrow(
 *   ActivityStatement.make(
 *     { invoices: [], creditNotes: [], bills: [] },
 *     {
 *       from: day("2026-07-01"),
 *       to: day("2026-09-30"),
 *       adjustments: [
 *         {
 *           document: { entityKind: "Invoice", entityId: "0190a6e4-1c2d-7abc-8def-000000000001" },
 *           on: day("2026-08-14"),
 *           kind: "decreasing",
 *           gst: Money.make(Decimal.make("150.90"), Currency.make("AUD")),
 *         },
 *       ],
 *     },
 *   ),
 * );
 *
 * console.log(BigDecimal.format(statement.net.amount)); // "-150"
 * ```
 */
export const make = (
  documents: Documents,
  terms: Terms,
  /** Where each tax code is reported: those of `./GstCodes` unless given. */
  labels: GstCodes.Labels = GstCodes.labels,
): Result.Result<ActivityStatement, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const { from, to, amounts = "inclusive", adjustments = [] } = terms;
    if (isBefore(to, from)) {
      return yield* Result.fail(
        violation("period-backwards", "A period ends before it begins", { from, to }),
      );
    }
    const time = timing(terms);
    const supplies = [...(yield* salesOf(documents)), ...(yield* purchasesOf(documents))];
    const fromDocuments = yield* Result.all(
      Array.map(supplies, (supply) => placed(supply, time, labels, amounts)),
    );
    const given = Array.map(
      Array.filter(adjustments, time.isWithin),
      ({ document, on, kind, gst }): Placed => [
        kind === "increasing" ? "1A" : "1B",
        { document, on, code: Option.none(), amount: gst, isAdjustment: true },
      ],
    );
    yield* Money.sum(
      AUD,
      Array.map(adjustments, ({ gst }) => gst),
    );
    const entries = [...Array.flatten(fromDocuments), ...given];
    const figures = Array.map(Label.literals, (label) => figureOf(entries, label));
    const reportedAt = (wanted: Label) =>
      BigDecimal.sumAll(
        Array.flatMap(figures, ({ label, reported: { amount } }) =>
          label === wanted ? [amount] : [],
        ),
      );

    return new ActivityStatement({
      from,
      to,
      amounts,
      figures,
      net: Money.make(BigDecimal.subtract(reportedAt("1A"), reportedAt("1B")), AUD),
      missed: Array.flatMap(supplies, ({ use, original }) =>
        use === "sales" && time.isLate(original) && time.counts(original)
          ? [{ document: original.document, on: original.on }]
          : [],
      ),
    });
  });

const zero = Money.zero(AUD);

/** What a statement reports at a label. */
export const figure = ({ figures }: Pick<ActivityStatement, "figures">, wanted: Label): Figure =>
  Option.getOrElse(
    Array.findFirst(figures, ({ label }) => label === wanted),
    () => ({ label: wanted, reported: zero, exact: zero, entries: [] }),
  );
