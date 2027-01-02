/** Unit: where the GST of a company's documents is reported, over generated quarters and told cases. */
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import { counterexample } from "../../../../tests/properties.ts";
import * as ActivityStatement from "../../src/au/ActivityStatement.ts";
import * as GstCodes from "../../src/au/GstCodes.ts";
import * as Bill from "../../src/bills/Bill.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Currency from "../../src/Currency.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import * as CreditNote from "../../src/invoicing/CreditNote.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
import * as Money from "../../src/Money.ts";
import * as Rate from "../../src/Rate.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import * as TaxCode from "../../src/tax/TaxCode.ts";
import { succeeded } from "../arbitraries.ts";
import { AUD, day, decimal, money, percent } from "../catalogue/fixtures.ts";

const idOf = (kind: number, index: number) =>
  `0190a6e4-1c2d-7abc-8def-0000000${kind}${String(index).padStart(4, "0")}`;

const names = Record.keys(GstCodes.codes);

/** What is before tax of a code, and what it is in the company's currency. */
const taxed = (
  lines: ReadonlyArray<readonly [name: GstCodes.Name, net: Money.Money]>,
  rate = "1",
  to = AUD,
) =>
  succeeded(
    Result.gen(function* () {
      const currency = lines[0]?.[1].currency ?? AUD;
      const tax = yield* Calculation.calculate(
        Array.map(lines, ([name, amount], index) => ({
          id: String(index),
          amount,
          code: {
            id: TaxCode.TaxCodeId.make(idOf(9, names.indexOf(name))),
            code: GstCodes.codes[name].code,
            kind: GstCodes.codes[name].kind,
          },
          percentage: percent(GstCodes.codes[name].kind === "taxable" ? "10" : "0"),
        })),
        { currency, isTaxInclusive: false, basis: "document", mode: "half-from-zero" },
      );

      const exchange = new ExchangeRate.ExchangeRate({
        from: currency,
        to,
        rate: new Rate.Rate({ value: decimal(rate) }),
        on: day("2026-07-01"),
        source: "test",
      });
      return { tax, base: yield* Conversion.convert(tax, exchange, "half-from-zero") };
    }),
  );

type Taxed = ReturnType<typeof taxed>;

/** A day, and when it was written down: at noon of it unless told. */
interface When {
  readonly on: string;
  readonly at?: string;
}

const markOf = ({ on, at = on }: When) => ({
  at: DateTime.makeUnsafe(`${at}T12:00:00Z`),
  by: "ana",
  reason: Option.none(),
});

const voidedOf = (when?: When) =>
  Option.map(Option.fromUndefinedOr(when), (each) => ({ ...markOf(each), on: day(each.on) }));

const invoice = (index: number, { tax, base }: Taxed, when: When, voided?: When) => ({
  id: Invoice.InvoiceId.make(idOf(1, index)),
  date: day(when.on),
  tax: Option.some(tax),
  base: Option.some(base),
  issued: Option.some(markOf(when)),
  voided: voidedOf(voided),
});

const credit = (index: number, of: number, amounts: Taxed, when: When, voided?: When) => ({
  ...amounts,
  id: CreditNote.CreditNoteId.make(idOf(2, index)),
  invoiceId: Invoice.InvoiceId.make(idOf(1, of)),
  date: day(when.on),
  issued: Option.some(markOf(when)),
  voided: voidedOf(voided),
});

const bill = (
  index: number,
  kind: Bill.Kind,
  amounts: Taxed,
  when: When,
  voided?: When,
): ActivityStatement.Documents["bills"][number] => ({
  ...amounts,
  id: Bill.BillId.make(idOf(3, index)),
  kind,
  date: day(when.on),
  approved: Option.some(markOf(when)),
  voided: voidedOf(voided),
});

const none: ActivityStatement.Documents = { invoices: [], creditNotes: [], bills: [] };

const first = { from: day("2026-07-01"), to: day("2026-09-30") };
const second = { from: day("2026-10-01"), to: day("2026-12-31") };

const statementOf = (
  documents: Partial<ActivityStatement.Documents>,
  terms: ActivityStatement.Terms,
  labels?: GstCodes.Labels,
) => ActivityStatement.make({ ...none, ...documents }, terms, labels);

/** What is reported, of each label that has something. */
const reportOf = (
  documents: Partial<ActivityStatement.Documents>,
  terms: ActivityStatement.Terms,
  labels?: GstCodes.Labels,
) =>
  Result.match(statementOf(documents, terms, labels), {
    onFailure: ({ code }) => code,
    onSuccess: ({ figures, missed }) => ({
      ...Record.fromEntries(
        Array.flatMap(figures, ({ label, reported }) =>
          Money.isZero(reported) ? [] : [[label, BigDecimal.format(reported.amount)] as const],
        ),
      ),
      ...(Array.isReadonlyArrayNonEmpty(missed) && { missed: missed.length }),
    }),
  });

const sale = (net: string) => taxed([["sale", money(net)]]);
const purchase = (net: string) => taxed([["purchase", money(net)]]);

describe("the labels of an activity statement", () => {
  const sold = taxed([
    ["sale", money("1000")],
    ["exported", money("200")],
    ["freeSale", money("300")],
    ["inputTaxedSale", money("40")],
    ["outsideSale", money("5000")],
  ]);
  const bought = taxed([
    ["purchase", money("500")],
    ["capitalPurchase", money("2000")],
    ["freePurchase", money("30")],
    ["unclaimedPurchase", money("11")],
    ["freeCapitalPurchase", money("7")],
    ["unclaimedCapitalPurchase", money("3")],
    ["outsidePurchase", money("9000")],
  ]);
  const documents = {
    invoices: [invoice(1, sold, { on: "2026-07-01" })],
    bills: [bill(1, "bill", bought, { on: "2026-09-30" })],
  };

  it.each<readonly [ActivityStatement.Amounts, Record<string, string>]>([
    ["inclusive", { G1: "1640", G2: "200", G3: "300", G10: "2210", G11: "591" }],
    ["exclusive", { G1: "1540", G2: "200", G3: "300", G10: "2010", G11: "541" }],
  ])("has every code at its labels, %s of GST", (amounts, expected) => {
    expect(reportOf(documents, { ...first, amounts })).toEqual({
      ...expected,
      "1A": "100",
      "1B": "250",
    });
  });

  it("leaves out the cents, and takes the net from what is reported", () => {
    const statement = succeeded(
      statementOf(
        {
          invoices: [
            invoice(1, sale("19.90"), { on: "2026-07-01" }),
            invoice(2, sale("19.90"), { on: "2026-07-02" }),
          ],
          bills: [bill(1, "bill", purchase("1019.90"), { on: "2026-07-03" })],
        },
        first,
      ),
    );
    const { exact, reported, entries } = ActivityStatement.figure(statement, "1A");
    expect([exact, reported].map(({ amount }) => BigDecimal.format(amount))).toEqual(["3.98", "3"]);
    expect(entries.map(({ document }) => document.entityId)).toEqual([idOf(1, 1), idOf(1, 2)]);
    expect(BigDecimal.format(statement.net.amount)).toBe("-98");
  });

  it("is in the company's own currency, at each document's rate", () => {
    const abroad = taxed([["sale", money("100", Currency.make("USD"))]], "1.5");
    expect(reportOf({ invoices: [invoice(1, abroad, { on: "2026-07-01" })] }, first)).toEqual({
      G1: "165",
      "1A": "15",
    });
  });

  it("refuses what it can't place", () => {
    const abroad = taxed([["sale", money("100")]], "0.6", Currency.make("USD"));
    const on = { on: "2026-07-01" };
    expect([
      reportOf({ invoices: [invoice(1, abroad, on)] }, first),
      reportOf({ invoices: [invoice(1, sale("1"), on)] }, first, { VAT: ["G1"] }),
      reportOf({ creditNotes: [credit(1, 1, sale("1"), on)] }, first),
      reportOf({}, { from: first.to, to: first.from }),
    ]).toEqual([
      "au.not-in-dollars",
      "au.unknown-tax-code",
      "au.no-invoice",
      "au.period-backwards",
    ]);
  });
});

describe("what changes afterwards", () => {
  const july = { on: "2026-07-10" };
  const august = { on: "2026-08-10" };
  const october = { on: "2026-10-10" };
  const november = { on: "2026-11-10" };
  const adjustments = (["increasing", "decreasing"] as const).map((kind) => ({
    document: { entityKind: "Invoice", entityId: "a" },
    on: day("2026-10-01"),
    kind,
    gst: money(kind === "increasing" ? "7" : "70"),
  }));

  it.each<
    readonly [
      what: string,
      documents: Partial<ActivityStatement.Documents>,
      first: Record<string, string>,
      second: Record<string, string>,
    ]
  >([
    [
      "a credit note of the same quarter takes off the sale",
      {
        invoices: [invoice(1, sale("1000"), july)],
        creditNotes: [credit(1, 1, sale("200"), august)],
      },
      { G1: "880", "1A": "80" },
      {},
    ],
    [
      "a credit note of a later quarter is a decreasing adjustment",
      {
        invoices: [invoice(1, sale("1000"), july)],
        creditNotes: [credit(1, 1, sale("200"), october)],
      },
      { G1: "1100", "1A": "100" },
      { "1B": "20" },
    ],
    [
      "a credit note that is voided in a later quarter is an increasing one",
      {
        invoices: [invoice(1, sale("1000"), july)],
        creditNotes: [credit(1, 1, sale("200"), august, october)],
      },
      { G1: "880", "1A": "80" },
      { "1A": "20" },
    ],
    [
      "an invoice voided in its own quarter was never a sale",
      { invoices: [invoice(1, sale("1000"), july, august)] },
      {},
      {},
    ],
    [
      "an invoice voided in a later one is a decreasing adjustment",
      { invoices: [invoice(1, sale("1000"), july, october)] },
      { G1: "1100", "1A": "100" },
      { "1B": "100" },
    ],
    [
      "what is credited and taken back in one later quarter comes to nothing",
      {
        invoices: [invoice(1, sale("1000"), july)],
        creditNotes: [credit(1, 1, sale("200"), october, november)],
      },
      { G1: "1100", "1A": "100" },
      {},
    ],
    [
      "a bill voided in a later quarter gives the credit back",
      { bills: [bill(1, "bill", purchase("500"), july, october)] },
      { G11: "550", "1B": "50" },
      { "1A": "50" },
    ],
    [
      "a supplier's credit is an increasing adjustment, and leaves the purchases",
      {
        bills: [bill(1, "bill", purchase("500"), july), bill(2, "credit", purchase("100"), august)],
      },
      { G11: "550", "1B": "50", "1A": "10" },
      {},
    ],
    [
      "a bill dated ahead and voided before that day is no purchase",
      { bills: [bill(1, "bill", purchase("500"), { on: "2026-10-10", at: "2026-07-10" }, july)] },
      {},
      {},
    ],
  ])("%s", (_, documents, expectedFirst, expectedSecond) => {
    expect(reportOf(documents, first)).toEqual(expectedFirst);
    expect(reportOf(documents, second)).toEqual(expectedSecond);
  });

  it("puts an adjustment of the host's where its kind says, in its own quarter", () => {
    expect(reportOf({}, { ...first, adjustments })).toEqual({});
    expect(reportOf({}, { ...second, adjustments })).toEqual({ "1A": "7", "1B": "70" });
  });
});

describe("what comes after the statement was lodged", () => {
  const lodged = DateTime.makeUnsafe("2026-10-28T00:00:00Z");
  const inTime = { on: "2026-09-20", at: "2026-10-27" };
  const tooLate = { on: "2026-09-20", at: "2026-10-28" };
  const cases: Partial<ActivityStatement.Documents> = {
    invoices: [
      invoice(1, sale("1000"), inTime),
      invoice(2, sale("3000"), tooLate),
      invoice(3, sale("50"), { on: "2026-07-01" }),
    ],
    creditNotes: [credit(1, 3, sale("50"), tooLate)],
    bills: [bill(1, "bill", purchase("200"), inTime), bill(2, "bill", purchase("700"), tooLate)],
  };

  it("keeps the lodged figures as they were", () => {
    expect(reportOf(cases, { ...first, lodgedAt: lodged })).toEqual({
      G1: "1155",
      "1A": "105",
      G11: "220",
      "1B": "20",
    });
  });

  it("claims late bills and credits next time, and tells of late sales", () => {
    expect(reportOf(cases, { ...second, previousLodgedAt: lodged })).toEqual({
      G11: "770",
      // 70 of the bill, and 5 of the credit note.
      "1B": "75",
      missed: 1,
    });
    // Nobody said when it was lodged: each counts by its day alone.
    expect(reportOf(cases, second)).toEqual({});
  });
});

/** Three quarters of documents: each has amounts, a day, and maybe one that it was voided on. */
const quarters = [first, second, { from: day("2027-01-01"), to: day("2027-03-31") }] as const;

const daysIn = CalendarDate.daysBetween(first.from, quarters[2].to);
const within = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

const Dated = {
  minor: Schema.Array(within(0, 99_999)).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
  day: within(0, daysIn),
  voidedAfter: Schema.OptionFromNullOr(within(0, 120)),
};

const Case = Schema.Struct({
  sales: Schema.Array(
    Schema.Struct({
      ...Dated,
      credit: Schema.OptionFromNullOr(Schema.Struct({ ...Dated })),
    }),
  ).check(Schema.isMaxLength(5)),
  purchases: Schema.Array(Schema.Struct({ ...Dated, isCredit: Schema.Boolean })).check(
    Schema.isMaxLength(5),
  ),
});

const sellable = ["sale", "exported", "inputTaxedSale"] as const;
const buyable = ["purchase", "capitalPurchase", "freePurchase"] as const;

const dayOf = (index: number) => CalendarDate.addDays(first.from, index);

const voidOf = ({ day: index, voidedAfter }: { day: number; voidedAfter: Option.Option<number> }) =>
  Option.match(voidedAfter, {
    onNone: () => undefined,
    onSome: (after) => ({ on: dayOf(index + after) }),
  });

const amountsOf = (codes: ReadonlyArray<GstCodes.Name>, minor: ReadonlyArray<number>) =>
  taxed(
    Array.map(minor, (each, index) => [
      codes[index] ?? "sale",
      Money.fromMinorUnits(BigInt(each), AUD),
    ]),
  );

const documentsOf = ({ sales, purchases }: typeof Case.Type): ActivityStatement.Documents => ({
  invoices: Array.map(sales, (each, index) =>
    invoice(index, amountsOf(sellable, each.minor), { on: dayOf(each.day) }, voidOf(each)),
  ),
  creditNotes: Array.flatMap(sales, (each, index) =>
    Array.map(Option.toArray(each.credit), (credited) => {
      // Never before the invoice.
      const on = { ...credited, day: each.day + credited.day };
      return credit(
        index,
        index,
        amountsOf(sellable, credited.minor),
        { on: dayOf(on.day) },
        voidOf(on),
      );
    }),
  ),
  bills: Array.map(purchases, (each, index) =>
    bill(
      index,
      each.isCredit ? "credit" : "bill",
      amountsOf(buyable, each.minor),
      { on: dayOf(each.day) },
      voidOf(each),
    ),
  ),
});

type Kept = {
  readonly date: CalendarDate.CalendarDate;
  readonly base: Conversion.Conversion;
  readonly voided: Option.Option<{ readonly on: CalendarDate.CalendarDate }>;
};

/** What the GST accounts of the ledger move by in a quarter: each document on its day, and back again. */
const postedIn = (
  { from, to }: (typeof quarters)[number],
  { invoices, creditNotes, bills }: ActivityStatement.Documents,
) => {
  const isIn = (on: string) => from <= on && on <= to;
  const of = (sign: string, { date, base, voided }: Kept) =>
    BigDecimal.sumAll([
      ...(isIn(date) ? [BigDecimal.multiply(base.tax.amount, decimal(sign))] : []),
      ...(Option.exists(voided, ({ on }) => isIn(on))
        ? [BigDecimal.negate(BigDecimal.multiply(base.tax.amount, decimal(sign)))]
        : []),
    ]);
  return BigDecimal.sumAll([
    ...Array.flatMap(invoices, (each) =>
      Array.map(Option.toArray(each.base), (base) => of("1", { ...each, base })),
    ),
    ...Array.map(creditNotes, (each) => of("-1", each)),
    ...Array.map(bills, (each) => of(each.kind === "credit" ? "1" : "-1", each)),
  ]);
};

describe("generated quarters", () => {
  it.effect("come to what the GST accounts moved by, each figure to its documents", () =>
    Effect.gen(function* () {
      const found = yield* counterexample(Arbitrary.schema(Case), (each) => {
        const documents = documentsOf(each);
        return Array.every(quarters, (quarter) => {
          const statement = succeeded(statementOf(documents, quarter));
          const exactly = (label: ActivityStatement.Label) =>
            ActivityStatement.figure(statement, label).exact.amount;
          return (
            BigDecimal.equals(
              BigDecimal.subtract(exactly("1A"), exactly("1B")),
              postedIn(quarter, documents),
            ) &&
            Array.every(statement.figures, ({ exact, entries }) =>
              BigDecimal.equals(
                exact.amount,
                BigDecimal.sumAll(Array.map(entries, ({ amount }) => amount.amount)),
              ),
            )
          );
        });
      });
      expect(found).toEqual(Option.none());
    }),
  );
});
