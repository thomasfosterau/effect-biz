/** Unit: what allocations do to receivables, and what an ageing comes to. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import * as AgeingBands from "../../src/AgeingBands.ts";
import * as Currency from "../../src/Currency.ts";
import * as Money from "../../src/Money.ts";
import * as Party from "../../src/party/Party.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Allocation from "../../src/receivables/Allocation.ts";
import * as Books from "../../src/receivables/internal/books.ts";
import * as Rules from "../../src/receivables/internal/rules.ts";
import * as Receivable from "../../src/receivables/Receivable.ts";
import { day, money, show } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { refusalOf } from "./fixtures.ts";

const AUD = Currency.make("AUD");
const USD = Currency.make("USD");
const clay = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const kiln = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a2");

const receivableId = (digit: number) =>
  Receivable.ReceivableId.make(`0190a6e4-1c2d-7abc-8def-0000000000b${digit}`);
const allocationId = (digit: number) =>
  Allocation.AllocationId.make(`0190a6e4-1c2d-7abc-8def-0000000000c${digit}`);
const stamp = { at: audit.createdAt, by: "ana" };
const today = day("2026-07-20");

/** Something of one customer's, in US dollars, that came to this in Australian ones. */
const receivable = (
  digit: number,
  kind: Receivable.Kind,
  amount: string,
  base: string,
  date = "2026-07-10",
) =>
  Effect.map(sampleOf(Receivable.Receivable), (sample) => ({
    ...fieldsOf(sample),
    id: receivableId(digit),
    customerId: clay,
    kind,
    instalment: 1,
    currency: USD,
    amount: money(amount, USD),
    base: money(base),
    date: day(date),
    dueOn: day(date),
  }));

const allocating = (
  books: Books.Books,
  digit: number,
  owed: number,
  credit: number,
  amount: string,
) =>
  Effect.fromResult(
    Books.allocate(books, {
      id: allocationId(digit),
      owedId: receivableId(owed),
      creditId: receivableId(credit),
      amount: Option.some(money(amount, USD)),
      on: Option.none(),
      today,
      audit,
    }),
  );

/** What the entries of a receivable, and of its allocations, add up to in each currency. */
const balances = (books: Books.Books) =>
  Effect.gen(function* () {
    const all = Array.map(HashMap.toValues(books.receivables), ({ next }) => next);
    const entries = Array.flatten(
      yield* Effect.fromResult(
        Result.all([
          ...Array.map(all, Rules.entriesOf),
          ...Array.map(books.allocations, ({ next }) => Rules.allocationEntriesOf(next)),
        ]),
      ),
    );

    return Array.map(all, ({ id, kind, outstanding, outstandingBase }) => {
      const sign = kind === "owed" ? 1n : -1n;
      const own = Array.filter(entries, ({ receivableId: of }) => of === id);
      const sum = (of: (entry: Rules.Entry) => bigint) =>
        sign * Array.reduce(own, 0n, (total, entry) => total + of(entry));
      return {
        left: [show(outstanding), show(outstandingBase)],
        kept: [
          show(
            Money.fromMinorUnits(
              sum(({ amount }) => amount),
              USD,
            ),
          ),
          show(
            Money.fromMinorUnits(
              sum(({ base }) => base),
              AUD,
            ),
          ),
        ],
      };
    });
  });

describe("allocations", () => {
  it.effect("keep what is left the same as what the entries add up to, to the cent", () =>
    Effect.gen(function* () {
      const recorded = Array.reduce(
        [
          yield* receivable(1, "owed", "10.01", "15.02"),
          yield* receivable(2, "owed", "0.03", "0.05"),
          yield* receivable(3, "credit", "7.77", "11.11"),
          yield* receivable(4, "credit", "3.33", "5.55"),
        ],
        Books.open([]),
        Books.record,
      );
      const first = yield* allocating(recorded, 1, 1, 3, "3.34");
      const second = yield* allocating(first, 2, 1, 4, "3.33");
      const third = yield* allocating(second, 3, 2, 3, "0.01");
      const fourth = yield* allocating(third, 4, 1, 3, "3.34");
      const all = yield* balances(fourth);
      expect(Array.map(all, ({ kept }) => kept)).toEqual(Array.map(all, ({ left }) => left));
      // Three parts of 10.01 settle all of its 15.02.
      expect(all).toContainEqual({ left: ["0 USD", "0 AUD"], kept: ["0 USD", "0 AUD"] });
    }),
  );

  it.effect("are undone with the receivable they settled, on no day before their own", () =>
    Effect.gen(function* () {
      const owed = yield* receivable(1, "owed", "10.01", "15.02");
      const recorded = Array.reduce(
        [owed, yield* receivable(3, "credit", "7.77", "11.11", "2026-07-15")],
        Books.open([]),
        Books.record,
      );
      const settled = yield* allocating(recorded, 1, 1, 3, "7.77");
      const applied = Array.map(settled.allocations, ({ next }) => next);
      const stored = Books.open(
        Array.map(HashMap.toValues(settled.receivables), ({ next }) => next),
      );
      const invoice = yield* Effect.fromResult(Books.receivableIn(stored, owed.id));
      const cancelled = Books.cancel(stored, invoice, applied, { ...stamp, on: day("2026-07-12") });
      const { receivables, allocations } = Books.writesOf(cancelled);

      expect(
        Array.map(receivables, ({ decided: { next, events } }) => [
          next.status,
          show(next.outstanding),
          show(next.outstandingBase),
          Option.map(next.cancelled, ({ on }) => on),
          Array.map(
            events,
            (happened) => happened({ kind: Receivable.ENTITY, id: next.id, version: 1 }).type,
          ),
        ]),
      ).toEqual([
        [
          "cancelled",
          "0 USD",
          "0 AUD",
          Option.some("2026-07-12"),
          ["receivables.receivable.cancelled"],
        ],
        ["open", "7.77 USD", "11.11 AUD", Option.none(), ["receivables.receivable.reopened"]],
      ]);
      expect(
        Array.map(allocations, ({ decided: { next } }) => Option.map(next.undone, ({ on }) => on)),
      ).toEqual([Option.some(today)]);
      const all = yield* balances(cancelled);
      expect(Array.map(all, ({ kept }) => kept)).toEqual(Array.map(all, ({ left }) => left));
    }),
  );

  it.effect("are refused for two that don't belong together, or on a day before either", () =>
    Effect.gen(function* () {
      const theirs = { customerId: kiln };
      const books = Array.reduce(
        [
          yield* receivable(1, "owed", "10", "15"),
          yield* receivable(2, "credit", "10", "15", "2026-07-15"),
          { ...(yield* receivable(3, "credit", "10", "15")), ...theirs },
          {
            ...(yield* receivable(4, "credit", "10", "10")),
            currency: AUD,
            amount: money("10"),
          },
        ],
        Books.open([]),
        Books.record,
      );
      const refused = (input: Partial<Books.Allocate>) =>
        refusalOf(
          Effect.fromResult(
            Books.allocate(books, {
              id: allocationId(1),
              owedId: receivableId(1),
              creditId: receivableId(2),
              amount: Option.none(),
              on: Option.none(),
              today,
              audit,
              ...input,
            }),
          ),
        );
      expect([
        yield* refused({}),
        yield* refused({ creditId: receivableId(9) }),
        yield* refused({ creditId: receivableId(1) }),
        yield* refused({ owedId: receivableId(2) }),
        yield* refused({ creditId: receivableId(3) }),
        yield* refused({ creditId: receivableId(4) }),
        yield* refused({ amount: Option.some(money("10")) }),
        yield* refused({ amount: Option.some(money("10.01", USD)) }),
        yield* refused({ on: Option.some(day("2026-07-14")) }),
      ]).toEqual([
        "Accepted",
        "NotFound",
        "ValidationError",
        "ValidationError",
        "receivables.other-account",
        "receivables.other-currency",
        "receivables.other-currency",
        "receivables.over-allocated",
        "receivables.allocated-early",
      ]);
    }),
  );

  it.effect("go by the earliest due, and then the earliest instalment", () =>
    Effect.gen(function* () {
      const first = yield* receivable(3, "owed", "10", "15");
      const books = Array.reduce(
        [
          yield* receivable(1, "owed", "10", "15", "2026-08-01"),
          { ...(yield* receivable(2, "owed", "10", "15")), instalment: 2 },
          first,
          yield* receivable(4, "credit", "10", "15", "2026-06-01"),
        ],
        Books.open([]),
        Books.record,
      );
      expect(Books.inTurn(books, "owed")).toEqual([
        receivableId(3),
        receivableId(2),
        receivableId(1),
      ]);

      const settled = yield* allocating(books, 1, 3, 4, "10");
      expect([Books.isLeft(settled, first.id), Books.isLeft(settled, receivableId(2))]).toEqual([
        false,
        true,
      ]);
    }),
  );
});

describe("the bands of an ageing", () => {
  it("are in order, and start on the day after the one before ends", () => {
    const isBands = Schema.is(AgeingBands.AgeingBands);
    expect([isBands([30, 60]), isBands([60, 30]), isBands([30, 30])]).toEqual([true, false, false]);
    expect(AgeingBands.startsOf(day("2026-07-31"), [30, 60])).toEqual([
      "2026-07-31",
      "2026-07-01",
      "2026-06-01",
    ]);
  });
});

describe("the rows of an ageing", () => {
  it("keeps customers and currencies apart, and credits out of the bands", () => {
    const rows = Rules.rowsOf(
      [
        { customerId: kiln, currency: AUD, index: 2, amount: 500n },
        { customerId: clay, currency: USD, index: 0, amount: 100n },
        { customerId: clay, currency: AUD, index: 1, amount: 300n },
        { customerId: clay, currency: AUD, index: 3, amount: -300n },
        { customerId: kiln, currency: USD, index: 1, amount: 0n },
      ],
      [30],
    );
    expect(
      Array.map(rows, ({ customerId, notDue, overdue, credit, total }) => [
        customerId === clay ? "clay" : "kiln",
        ...Array.map([notDue, ...overdue, credit, total], show),
      ]),
    ).toEqual([
      // Late and in credit at once: it comes to nothing, and is there to be seen.
      ["clay", "0 AUD", "3 AUD", "0 AUD", "3 AUD", "0 AUD"],
      ["clay", "1 USD", "0 USD", "0 USD", "0 USD", "1 USD"],
      ["kiln", "0 AUD", "0 AUD", "5 AUD", "0 AUD", "5 AUD"],
    ]);
  });
});

describe("a statement", () => {
  const moved = (
    on: string,
    number: string,
    amount: bigint,
    { currency = AUD, isTakenBack = false } = {},
  ): Rules.Movement => ({
    on: day(on),
    document: { entityKind: "Invoice", entityId: number },
    number,
    isTakenBack,
    currency,
    amount,
  });

  it("runs from what was owed before, in order, each currency by itself", () => {
    const accounts = Rules.accountsOf(
      [
        { currency: AUD, amount: 1000n },
        { currency: USD, amount: 0n },
      ],
      [
        moved("2026-07-03", "INV-2", -500n, { isTakenBack: true }),
        moved("2026-07-03", "INV-3", 250n),
        moved("2026-07-02", "INV-2", 500n),
        moved("2026-07-04", "PAY-1", -100n, { currency: USD }),
      ],
    );
    expect(
      Array.map(accounts, ({ opening, lines, closing }) => [
        show(opening),
        ...Array.map(lines, ({ number, amount, balance }) =>
          [number, show(amount), show(balance)].join(" "),
        ),
        show(closing),
      ]),
    ).toEqual([
      [
        "10 AUD",
        "INV-2 5 AUD 15 AUD",
        "INV-3 2.5 AUD 17.5 AUD",
        "INV-2 -5 AUD 12.5 AUD",
        "12.5 AUD",
      ],
      ["0 USD", "PAY-1 -1 USD -1 USD", "-1 USD"],
    ]);
    expect(Rules.accountsOf([{ currency: USD, amount: 0n }], [])).toEqual([]);
  });
});
