/** Unit: what may be credited of an invoice, and what the commands on a credit note decide. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import type * as BizError from "../../src/BizError.ts";
import * as Company from "../../src/Company.ts";
import * as Currency from "../../src/Currency.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as CreditNote from "../../src/invoicing/CreditNote.ts";
import * as Document from "../../src/invoicing/Document.ts";
import * as Rules from "../../src/invoicing/internal/creditRules.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";
import * as Rate from "../../src/Rate.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import { AUD, day, decimal, money, percent, quantity, show } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { codeOf } from "../tax/fixtures.ts";

const mode = "half-from-zero";

const lineId = (last: number) => Document.LineId.make(`0190a6e4-1c2d-7abc-8def-00000000000${last}`);

/** Three for 10 dollars. */
const counted = lineId(1);
/** 5 dollars, of nothing that is counted. */
const described = lineId(2);

type Earlier = Rules.Creditable["earlier"][number];

/** An invoice of the two lines at 10% tax, and what was credited of it so far. */
const invoiced = Effect.fnUntraced(function* (earlier: ReadonlyArray<Earlier> = []) {
  const fields = fieldsOf(yield* sampleOf(Document.Line));
  const lines = [
    new Document.Line({
      ...fields,
      id: counted,
      quantity: Option.some(quantity("3")),
      unitPrice: Option.some(money("3.3333")),
      amount: money("10"),
    }),
    new Document.Line({
      ...fields,
      id: described,
      quantity: Option.none(),
      unitPrice: Option.none(),
      amount: money("5"),
    }),
  ];
  const tax = yield* Effect.fromResult(
    Calculation.calculate(
      Array.map(lines, ({ id, amount }) => ({
        id,
        amount,
        code: codeOf(1),
        percentage: percent("10"),
      })),
      { currency: AUD, isTaxInclusive: false, basis: "line", mode },
    ),
  );
  const rate = new ExchangeRate.ExchangeRate({
    from: AUD,
    to: AUD,
    rate: new Rate.Rate({ value: decimal("1") }),
    on: day("2026-06-30"),
    source: "test",
  });
  const base = yield* Effect.fromResult(Conversion.convert(tax, rate, mode));
  const document = yield* Effect.fromOption(
    Rules.documentOf({ tax: Option.some(tax), base: Option.some(base), isTaxInclusive: false }),
  );

  return { invoice: { lines }, document, earlier, mode } satisfies Rules.Creditable;
});

/** The lines to credit, or all that is left. */
type Wanted = CreditNote.Lines | "rest";

const creditOf = (from: Rules.Creditable, wanted: Wanted) =>
  Result.flatMap(
    Rules.linesOf(from, wanted === "rest" ? Option.none() : Option.some(wanted)),
    (lines) => Rules.settle(from, lines),
  );

/** Credits one thing after another, and says what each came to, or why it was refused. */
const creditEach = Effect.fnUntraced(function* (wanted: ReadonlyArray<Wanted>) {
  const [, results] = yield* Effect.reduce(
    wanted,
    (): readonly [ReadonlyArray<Earlier>, ReadonlyArray<string>] => [[], []],
    ([earlier, outcomes], lines) =>
      Effect.map(invoiced(earlier), (from) =>
        Result.match(creditOf(from, lines), {
          onSuccess: (credit) =>
            [
              Array.append(earlier, credit),
              Array.append(
                outcomes,
                `${Array.join(
                  Array.map(credit.lines, ({ amount }) => show(amount)),
                  " + ",
                )}: ${show(credit.total)}`,
              ),
            ] as const,
          onFailure: (error: BizError.ValidationError | BizError.BusinessRuleViolation) =>
            [earlier, Array.append(outcomes, "code" in error ? error.code : error._tag)] as const,
        }),
      ),
  );

  return results;
});

describe("crediting an invoice", () => {
  const one = [{ lineId: counted, quantity: quantity("1") }];

  it.effect.each<readonly [string, ReadonlyArray<Wanted>, Array<string>]>([
    [
      "all of it, and then nothing",
      ["rest", "rest"],
      ["10 AUD + 5 AUD: 16.5 AUD", "invoicing.fully-credited"],
    ],
    [
      "one at a time, to the cent",
      [one, one, one, one],
      ["3.33 AUD: 3.66 AUD", "3.34 AUD: 3.68 AUD", "3.33 AUD: 3.66 AUD", "invoicing.over-credited"],
    ],
    [
      "what is left after a part",
      [one, [{ lineId: described }], "rest"],
      ["3.33 AUD: 3.66 AUD", "5 AUD: 5.5 AUD", "6.67 AUD: 7.34 AUD"],
    ],
    [
      "an amount, up to what is left",
      [
        [{ lineId: described, amount: money("4") }],
        [{ lineId: described, amount: money("1.01") }],
        [{ lineId: described, amount: money("1") }],
      ],
      ["4 AUD: 4.4 AUD", "invoicing.over-credited", "1 AUD: 1.1 AUD"],
    ],
    [
      "not what is not on it",
      [
        [{ lineId: lineId(3) }],
        [{ lineId: counted, quantity: quantity("1", "KGM") }],
        [{ lineId: described, quantity: quantity("1") }],
        [{ lineId: described, amount: money("1", Currency.make("USD")) }],
      ],
      ["ValidationError", "ValidationError", "ValidationError", "ValidationError"],
    ],
  ])("credits %s", ([, wanted, expected]) =>
    Effect.gen(function* () {
      expect(yield* creditEach(wanted)).toEqual(expected);
    }),
  );

  it.effect("keeps how many and what they are called", () =>
    Effect.gen(function* () {
      const from = yield* invoiced();
      const lines = yield* Effect.fromResult(
        Rules.linesOf(
          from,
          Option.some([
            { lineId: counted },
            { lineId: described, amount: money("1"), description: "Goodwill" },
          ]),
        ),
      );
      expect(
        Array.map(lines, (line) => [
          Option.getOrNull(Option.map(line.quantity, show)),
          line.description,
        ]),
      ).toEqual([
        ["3 EA", from.invoice.lines[0]?.description],
        [null, "Goodwill"],
      ]);
    }),
  );

  it.each([
    [undefined, "2026-07-02", "2026-07-02"],
    [undefined, "2026-06-01", "2026-06-30"],
    ["2026-06-30", "2026-07-02", "2026-06-30"],
    ["2026-06-29", "2026-07-02", "invoicing.credit-before-invoice"],
  ])("is on the day given (%s), on %s", (given, today, expected) => {
    const on = Rules.creditedOn(
      { date: day("2026-06-30") },
      { given: Option.map(Option.fromUndefinedOr(given), day), today: day(today) },
    );
    expect(Result.match(on, { onSuccess: String, onFailure: ({ code }) => code })).toBe(expected);
  });
});

describe("a credit note", () => {
  it.effect("is a draft until it is issued, and keeps its number when it is voided", () =>
    Effect.gen(function* () {
      const credit = yield* Effect.fromResult(creditOf(yield* invoiced(), "rest"));
      const drafted = Rules.creditDrafted(
        Rules.creditNoteOf({
          ...fieldsOf(yield* sampleOf(CreditNote.CreditNote)),
          ...credit,
          date: day("2026-07-01"),
          number: Option.none(),
          issued: Option.none(),
          voided: Option.none(),
        }),
      );
      const updated = Rules.creditUpdated(drafted.next, { note: Option.none() });
      const mark = { ...(yield* sampleOf(Document.Mark)), reason: Option.none() };
      const issued = Rules.creditIssued(updated.next, yield* sampleOf(Company.Company), {
        ...credit,
        date: day("2026-07-02"),
        number: NumberSequence.DocumentNumber.make("CN-1"),
        issued: mark,
      });
      const asked = { given: Option.none(), today: day("2026-07-03") };
      const voided = yield* Effect.fromResult(Rules.creditVoided(issued.next, mark, asked));
      const steps = [drafted, updated, issued, voided];
      expect(Array.map(steps, ({ next }) => [next.status, Option.getOrNull(next.number)])).toEqual([
        ["draft", null],
        ["draft", null],
        ["issued", "CN-1"],
        ["voided", "CN-1"],
      ]);
      const recorded = Array.flatMap(steps, ({ next, events }) =>
        Array.map(
          events,
          (event) => event({ kind: CreditNote.ENTITY, id: next.id, version: 1 }).type,
        ),
      );
      expect(recorded).toEqual([
        "invoicing.credit-note.created",
        "invoicing.credit-note.updated",
        "invoicing.credit-note.issued",
        "invoicing.credit-note.voided",
      ]);
    }),
  );
});
