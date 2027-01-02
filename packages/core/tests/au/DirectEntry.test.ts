/** Unit: the direct entry file of a payment batch, place by place, and what it refuses. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { describe, expect } from "vite-plus/test";
import * as DirectEntry from "../../src/au/DirectEntry.ts";
import * as Identifiers from "../../src/au/Identifiers.ts";
import * as Currency from "../../src/Currency.ts";
import * as Identifier from "../../src/Identifier.ts";
import type * as BankFiles from "../../src/payables/BankFiles.ts";
import * as Payable from "../../src/payables/Payable.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { day, money } from "../catalogue/fixtures.ts";

const payer = DirectEntry.Payer.make({
  institution: "NAB",
  userId: "012345",
  name: "Example Pty Ltd",
  remitter: "Example",
  bsb: Identifiers.Bsb.make("000001"),
  account: Identifiers.BankAccount.make("001234567"),
  description: "Suppliers",
  isSelfBalanced: false,
});

const idOf = (index: number) =>
  Payable.PaymentId.make(`0190a6e4-1c2d-7abc-8def-${String(index).padStart(12, "0")}`);

interface Given {
  readonly amount: string;
  readonly holder?: string;
  readonly account?: string;
  readonly bsb?: string;
  readonly scheme?: string;
  readonly references?: ReadonlyArray<string>;
}

const batchOf = (payments: ReadonlyArray<Given>, currency = "AUD"): BankFiles.Batch => ({
  companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-00000000000a"),
  number: "PAY-0007",
  payOn: day("2027-01-08"),
  currency: Currency.make(currency),
  total: money("0", Currency.make(currency)),
  payments: Array.map(
    payments,
    (
      {
        amount,
        holder = "Ana Example",
        account = "12345678",
        bsb = "000002",
        scheme = "AU.BANK-ACCOUNT",
        references = ["INV-1"],
      },
      index,
    ) => ({
      id: idOf(index + 1),
      amount: money(amount, Currency.make(currency)),
      payee: {
        holder,
        account: new Identifier.Identifier({ scheme, value: account }),
        bank: Option.some(new Identifier.Identifier({ scheme: "AU.BSB", value: bsb })),
      },
      references,
    }),
  ),
});

const linesOf = (batch: BankFiles.Batch, by = payer) =>
  Effect.map(DirectEntry.write(by, Redacted.make(batch)), ({ content }) =>
    Redacted.value(content).split("\r\n"),
  );

const two = batchOf([
  { amount: "1234.5", references: ["INV-1", "INV-2"] },
  { amount: "0.05", holder: "Zoë O\u2019Brien", account: "099", references: ["00042"] },
]);

const TWO = [
  "0                 01NAB       Example Pty Ltd           012345Suppliers   080127                                        ",
  "1000-002 12345678 500000123450Ana Example                     INV-1 INV-2       000-001001234567Example         00000000",
  "1000-002      099 500000000005Zoe O'Brien                     42                000-001001234567Example         00000000",
];

describe("a direct entry file", () => {
  it.effect("has a line for who pays, for each payment and for the total", () =>
    Effect.gen(function* () {
      expect(yield* linesOf(two)).toEqual([
        ...TWO,
        "7999-999            000012345500001234550000000000                        000002                                        ",
      ]);
    }),
  );

  it.effect("takes the total from who pays when it balances itself", () =>
    Effect.gen(function* () {
      expect(yield* linesOf(two, { ...payer, isSelfBalanced: true })).toEqual([
        ...TWO,
        "1000-001001234567 130000123455Example Pty Ltd                 PAY-0007          000-001001234567Example         00000000",
        "7999-999            000000000000001234550000123455                        000003                                        ",
      ]);
    }),
  );

  it.effect("keeps each line at 120 places, whatever the name, the reference and the amount", () =>
    Effect.gen(function* () {
      const lines = yield* linesOf(
        batchOf([
          { amount: "99999999.98", holder: "名 X", references: ["a".repeat(19)] },
          { amount: "0.01", holder: "Łong name ".repeat(5), references: [] },
        ]),
      );
      expect(Array.map(lines, (line) => line.length)).toEqual([120, 120, 120, 120]);
    }),
  );

  it.effect("marks pay as pay", () =>
    Effect.gen(function* () {
      const lines = yield* linesOf(batchOf([{ amount: "1" }]), { ...payer, kind: "pay" });
      expect(lines[1]?.slice(18, 20)).toBe("53");
    }),
  );

  it.effect("names the payment that it refuses, and nothing of the payee", () =>
    Effect.gen(function* () {
      const secret = "87654321";
      const refusals = yield* Effect.forEach(
        [
          batchOf([{ amount: "1" }, { amount: "1.005" }]),
          batchOf([{ amount: "1" }, { amount: "100000000" }]),
          batchOf([{ amount: "1" }, { amount: "1", account: secret, scheme: "IBAN" }]),
          batchOf([{ amount: "1" }, { amount: "1", holder: "名前" }]),
          batchOf([{ amount: "99999999.99" }, { amount: "0.01" }]),
          batchOf([{ amount: "1" }], "USD"),
        ],
        (batch) => Effect.flip(linesOf(batch)),
        { concurrency: 1 },
      );
      expect(
        Array.map(refusals, ({ code, details }) => [code, Option.getOrElse(details, () => ({}))]),
      ).toEqual([
        ["au.amount-not-payable", { paymentId: idOf(2) }],
        ["au.amount-not-payable", { paymentId: idOf(2) }],
        ["au.not-a-bsb-account", { paymentId: idOf(2) }],
        ["au.holder-not-writable", { paymentId: idOf(2) }],
        ["au.total-not-payable", {}],
        ["au.not-in-dollars", {}],
      ]);
      expect(Formatter.format(refusals)).not.toMatch(new RegExp(`${secret}|名前`));
    }),
  );
});
