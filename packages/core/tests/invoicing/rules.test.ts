/** Unit: what a line comes to, and what drafting, issuing and voiding an invoice decide. */
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import type * as BizError from "../../src/BizError.ts";
import * as Company from "../../src/Company.ts";
import * as Currency from "../../src/Currency.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Document from "../../src/invoicing/Document.ts";
import * as Rules from "../../src/invoicing/internal/rules.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";
import * as PaymentTerm from "../../src/payment-terms/PaymentTerm.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import { AUD, day, money, quantity, show } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const outcomeOf = <A>(
  result: Result.Result<A, BizError.ValidationError | BizError.BusinessRuleViolation>,
  show_: (value: A) => string,
) =>
  Result.match(result, {
    onSuccess: show_,
    onFailure: (error) => ("code" in error ? error.code : error._tag),
  });

describe("what a line comes to", () => {
  const foreign = money("5", Currency.make("USD"));

  it.each<readonly [string, Document.LineInput, string]>([
    ["its amount", { description: "Work", amount: money("12.34") }, "12.34 AUD"],
    [
      "its amount, over its quantity at its price",
      { description: "Work", quantity: quantity("3"), unitPrice: money("5"), amount: money("12") },
      "12 AUD",
    ],
    [
      "its quantity at a price finer than a cent, rounded",
      { description: "Screws", quantity: quantity("150"), unitPrice: money("0.0333") },
      "5 AUD",
    ],
    [
      "nothing with a finer amount than a cent",
      { description: "Work", amount: money("0.005") },
      "core.money-scale",
    ],
    [
      "nothing in another currency",
      { description: "Work", amount: money("5"), unitPrice: foreign },
      "ValidationError",
    ],
  ])("is %s", (_name, input, expected) => {
    expect(outcomeOf(Rules.amountOf(input, AUD, "half-from-zero"), show)).toBe(expected);
  });

  it.each([
    ["neither a variant nor a description", { amount: { amount: "5", currency: "AUD" } }],
    ["no price", { description: "Work", quantity: { amount: "5", unit: "HUR" } }],
    ["less than nothing", { description: "Work", amount: { amount: "-5", currency: "AUD" } }],
  ])("is not read from a line with %s", (_name, input) => {
    expect(Option.isNone(Schema.decodeOption(Document.LineInput)(input))).toBe(true);
  });
});

describe("issuing an invoice", () => {
  it.effect("fixes its number, its issuer and what it comes to, and says so", () =>
    Effect.gen(function* () {
      const sample = yield* sampleOf(Invoice.Invoice);
      const company = yield* sampleOf(Company.Company);
      const mark = yield* sampleOf(Document.Mark);
      const tax = yield* sampleOf(Calculation.Calculation);
      const base = yield* sampleOf(Conversion.Conversion);
      const none = { issued: Option.none(), voided: Option.none(), number: Option.none() };
      const draft = Rules.drafted(Rules.derived({ ...fieldsOf(sample), ...none }));
      const remarked = Rules.updated(draft.next, { note: Option.some("Thank you") });
      const schedule = new PaymentTerm.Schedule(Rules.dueAtOnce(day("2026-07-02"), tax.gross));
      const number = NumberSequence.DocumentNumber.make("INV-1");
      const issued = Rules.issued(remarked.next, company, {
        number,
        tax,
        base,
        schedule,
        accountCategory: sample.accountCategory,
        billTo: sample.billTo,
        lines: remarked.next.lines,
        date: day("2026-07-02"),
        dueOn: schedule.dueOn,
        total: Rules.totalDue(AUD, [], Option.some(tax)),
        issued: mark,
      });

      expect([draft.next.status, remarked.next.status, issued.next.status]).toEqual([
        "draft",
        "draft",
        "issued",
      ]);
      expect(issued.next).toMatchObject({
        note: Option.some("Thank you"),
        number: Option.some(number),
        issuer: Option.some(Rules.issuerOf(company)),
        total: tax.gross,
        dueOn: "2026-07-02",
      });
      const invoice = { kind: Invoice.ENTITY, id: sample.id, version: 2 };
      const told = yield* Effect.forEach(issued.events, (event) => event(invoice).encoded, {
        concurrency: 1,
      });
      expect(told).toMatchObject([{ number: "INV-1", date: "2026-07-02", dueOn: "2026-07-02" }]);
    }),
  );

  it("owes what its lines come to while its tax is not known", () => {
    const lines = [{ amount: money("5") }, { amount: money("7.25") }];
    expect(show(Rules.totalDue(AUD, lines, Option.none()))).toBe("12.25 AUD");
  });
});

describe("voiding an invoice", () => {
  const voidedOn = Effect.fnUntraced(function* (date: string, today: string, given?: string) {
    const sample = yield* sampleOf(Invoice.Invoice);
    const mark = { ...(yield* sampleOf(Document.Mark)), reason: Option.none() };
    const invoice = Rules.derived({
      ...fieldsOf(sample),
      date: day(date),
      issued: Option.some(mark),
      credited: Option.none(),
      paidOn: Option.none(),
      voided: Option.none(),
    });

    return outcomeOf(
      Rules.voided(invoice, mark, {
        given: Option.map(Option.fromUndefinedOr(given), day),
        today: day(today),
      }),
      ({ next }) =>
        `${next.status} ${Option.match(next.voided, { onNone: () => "", onSome: ({ on }) => on })}`,
    );
  });

  it.effect.each([
    ["today", "2026-06-10", "2026-07-02", undefined, "voided 2026-07-02"],
    [
      "its own day when that is still to come",
      "2026-08-01",
      "2026-07-02",
      undefined,
      "voided 2026-08-01",
    ],
    ["the day given", "2026-06-10", "2026-07-02", "2026-06-30", "voided 2026-06-30"],
    [
      "never a day before its own",
      "2026-06-10",
      "2026-07-02",
      "2026-06-09",
      "invoicing.void-before-date",
    ],
  ] as const)("is on %s", ([, date, today, given, expected]) =>
    Effect.gen(function* () {
      expect(yield* voidedOn(date, today, given)).toBe(expected);
    }),
  );
});

describe("an invoice that was raised for a request", () => {
  const key = Document.RequestKey.make("sales.order/1/1");

  it.each<readonly [Invoice.Status, Option.Option<Document.RequestKey>, string]>([
    ["draft", Option.some(key), "invoicing.request-closed"],
    ["draft", Option.none(), "restored"],
    ["voided", Option.some(key), "restored"],
  ])("is brought back or not: %s, %s", (status, requestKey, expected) => {
    expect(outcomeOf(Rules.restorable({ status, requestKey }), () => "restored")).toBe(expected);
  });

  it("is the only one, and the refusal names the request", () => {
    expect(Rules.alreadyRaised(key)).toMatchObject({
      code: "invoicing.already-raised",
      details: Option.some({ requestKey: key }),
    });
  });
});

describe("an invoice that is paid", () => {
  it.effect("says so once, and is not paid once it is voided", () =>
    Effect.gen(function* () {
      const sample = yield* sampleOf(Invoice.Invoice);
      const mark = { ...(yield* sampleOf(Document.Mark)), reason: Option.none() };
      const invoice = Rules.derived({
        ...fieldsOf(sample),
        date: day("2026-06-10"),
        issued: Option.some(mark),
        paidOn: Option.none(),
        voided: Option.none(),
      });
      const paidOn = Option.some(day("2026-07-01"));
      const { next, events } = Rules.paid(invoice, { paidOn });
      expect([next.paidOn, events.length]).toEqual([paidOn, 1]);
      const again = Rules.paid(next, { paidOn: Option.some(day("2026-07-01")) });
      expect(again).toEqual({ next, events: [] });
      const unpaid = Rules.paid(next, { paidOn: Option.none() });
      expect(unpaid.next.paidOn).toEqual(Option.none());

      const { next: voided } = yield* Effect.fromResult(
        Rules.voided(Rules.derived({ ...fieldsOf(next), credited: Option.none() }), mark, {
          given: Option.none(),
          today: day("2026-07-02"),
        }),
      );
      expect(voided.paidOn).toEqual(Option.none());
    }),
  );
});
