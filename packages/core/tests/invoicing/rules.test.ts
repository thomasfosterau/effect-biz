/** Unit: what a line comes to, when an invoice is due, and what voiding one decides. */
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import type * as BizError from "../../src/BizError.ts";
import * as Currency from "../../src/Currency.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Document from "../../src/invoicing/Document.ts";
import * as Rules from "../../src/invoicing/internal/rules.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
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

describe("voiding an invoice", () => {
  const voidedOn = Effect.fnUntraced(function* (date: string, today: string, given?: string) {
    const sample = yield* sampleOf(Invoice.Invoice);
    const mark = { ...(yield* sampleOf(Document.Mark)), reason: Option.none() };
    const invoice = Rules.derived({
      ...fieldsOf(sample),
      date: day(date),
      issued: Option.some(mark),
      credited: Option.none(),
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
