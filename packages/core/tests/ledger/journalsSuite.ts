import { expect } from "vite-plus/test";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Accounts from "../../src/ledger/Accounts.ts";
import type * as Journal from "../../src/ledger/Journal.ts";
import * as Journals from "../../src/ledger/Journals.ts";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import {
  amountOf,
  asLee,
  atOnce,
  AUD,
  balancesAt,
  between,
  day,
  decimal,
  inCompany,
  money,
  newAccount,
  newChart,
  posted,
  refusalOf,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const today = day("2026-01-05");
const USD = Currency.make("USD");
const EUR = Currency.make("EUR");

/** Records an invoice of what customers owe. */
const invoiced = Effect.fnUntraced(function* (
  key: string,
  lines: ReadonlyArray<Journal.LineInput>,
) {
  const journals = yield* Journals.Journals;
  return yield* journals.record({
    companyId: yield* Tenancy.currentCompany,
    key,
    source: { entityKind: "Invoice", entityId: key },
    date: today,
    description: "Invoice",
    lines,
  });
});

export const journalsSuite = <E>(storage: Storage<E>): void =>
  suite("Journals", storage, (test) => {
    test("a draft is changed until it is posted, and has its number from then on", () =>
      Effect.gen(function* () {
        const journals = yield* Journals.Journals;
        const { bank, sales, rent } = yield* newChart();
        const draft = yield* journals.create({ date: today, description: "Rent", lines: [] });
        expect(draft.number).toEqual(Option.none());
        expect(yield* refusalOf(journals.post(draft.id))).toBe("ledger.no-lines");
        yield* journals.update(draft.id, { lines: between(rent, bank, "50") });
        expect(yield* balancesAt(today)).toEqual([]);
        const stored = yield* journals.post(draft.id, 2);
        expect(stored.number).toEqual(Option.some("J-0001"));
        expect(yield* journals.get(draft.id)).toEqual(stored);
        const tooLate = [
          refusalOf(journals.update(draft.id, { lines: between(rent, sales, "1") })),
          refusalOf(journals.post(draft.id)),
          refusalOf(journals.cancel(draft.id)),
        ];
        expect(Arr.dedupe(yield* Effect.all(tooLate, { concurrency: 1 }))).toEqual([
          "InvalidTransition",
        ]);
        const other = yield* journals.create({ description: "Not needed", lines: [] });
        yield* journals.cancel(other.id);
        expect(yield* refusalOf(journals.post(other.id))).toBe("InvalidTransition");
        expect(yield* balancesAt(today)).toEqual(["100 -50", "300 50"]);
      }));

    test("what does not balance is not posted", () =>
      Effect.gen(function* () {
        const { bank, sales } = yield* newChart();
        const debit = Arr.take(between(bank, sales, "10"), 1);
        const credit = Arr.drop(between(bank, sales, "9.99"), 1);
        const refused = (lines: ReadonlyArray<Journal.LineInput>) =>
          refusalOf(posted(today, lines));
        expect(yield* refused([...debit, ...credit])).toBe("ledger.unbalanced");
        expect(yield* refused(debit)).toBe("ledger.unbalanced");
        expect(yield* refused(between(bank, sales, "0"))).toBe("ledger.no-amount");
        expect(yield* refused(between(bank, sales, "0.001"))).toBe("core.money-scale");
        expect(yield* refused(between(bank, sales, "10000000000000"))).toBe(
          "ledger.amount-too-large",
        );
        expect(yield* balancesAt(today)).toEqual([]);
      }));

    test("nothing is posted to a group, or to an archived, a control or another company's account", () =>
      Effect.gen(function* () {
        const journals = yield* Journals.Journals;
        const accounts = yield* Accounts.Accounts;
        const { bank, sales, receivable } = yield* newChart();
        const group = yield* newAccount("1", "asset", { isGroup: true });
        const old = yield* newAccount("190", "asset");
        const draft = yield* journals.create({
          description: "Written before",
          lines: between(old, sales, "10"),
        });
        yield* accounts.archive(old.id);
        const foreign = yield* inCompany(newAccount("100", "asset"));
        const refused = (account: typeof bank) =>
          refusalOf(posted(today, between(account, sales, "10")));
        expect(yield* refused(group)).toBe("ledger.account-is-group");
        expect(yield* refused(old)).toBe("ledger.account-archived");
        expect(yield* refused(receivable)).toBe("ledger.control-account");
        expect(yield* refused(foreign)).toBe("ledger.unknown-account");
        expect(yield* refusalOf(journals.post(draft.id))).toBe("ledger.account-archived");
        expect(yield* refusalOf(invoiced("1", between(foreign, sales, "10")))).toBe(
          "ledger.unknown-account",
        );
      }));

    test("another currency is converted at the rate of the day, or at what is given", () =>
      Effect.gen(function* () {
        const { bank, sales } = yield* newChart();
        const line = (side: Journal.Side, input: Partial<Journal.LineInput>) => ({
          accountId: side === "debit" ? bank.id : sales.id,
          side,
          amount: money("10"),
          ...input,
        });
        const amount = money("10", USD);
        const { lines } = yield* posted(today, [
          line("debit", { amount }),
          line("credit", { amount: money("15") }),
        ]);
        expect(Arr.map(lines, ({ amount: each }) => amountOf(each))).toEqual(["15", "15"]);
        expect(lines[0]?.original).toMatchObject({ value: { amount } });
        const rate = new ExchangeRate.ExchangeRate({
          from: USD,
          to: AUD,
          rate: new Rate.Rate({ value: decimal("1.6666") }),
          on: today,
          source: "manual",
        });
        yield* posted(today, [
          line("debit", { amount, rate }),
          line("credit", { amount: money("16.67") }),
        ]);
        // A gain on what was owed in dollars, which changes no dollars.
        yield* posted(today, [
          line("debit", { amount: money("0", USD), base: money("2") }),
          line("credit", { amount: money("2") }),
        ]);
        expect(yield* balancesAt(today)).toEqual(["100 33.67", "200 -33.67"]);
        const refused = (input: Partial<Journal.LineInput>) =>
          refusalOf(posted(today, [line("debit", input)]));
        expect(yield* refused({ rate })).toBe("ValidationError");
        expect(yield* refused({ amount: money("10", EUR), rate })).toBe("ValidationError");
        expect(yield* refused({ amount, base: amount })).toBe("ValidationError");
        expect(yield* refused({ amount: money("10", EUR) })).toBe("core.no-exchange-rate");
      }));

    test("a journal is taken back once, by its opposite", () =>
      Effect.gen(function* () {
        const journals = yield* Journals.Journals;
        const { bank, sales } = yield* newChart();
        const { id } = yield* posted(today, between(bank, sales, "10"));
        expect(yield* refusalOf(journals.reverse(id, { date: day("2026-01-04") }))).toBe(
          "ledger.reversed-before",
        );
        const back = yield* journals.reverse(id, { date: day("2026-01-07") });
        expect(back.reversesId).toEqual(Option.some(id));
        expect(yield* balancesAt(day("2026-01-06"))).toEqual(["100 10", "200 -10"]);
        expect(yield* balancesAt(day("2026-01-07"))).toEqual([]);
        expect(yield* refusalOf(journals.reverse(id))).toBe("ledger.already-reversed");
        expect(yield* refusalOf(journals.reverse(back.id))).toBe("ledger.is-a-reversal");
        const { items } = yield* journals.find({ reversesIds: [id] });
        expect(Arr.map(items, (each) => each.id)).toEqual([back.id]);
      }));

    test("two that take a journal back at once do so once", () =>
      Effect.gen(function* () {
        const journals = yield* Journals.Journals;
        const { bank, sales } = yield* newChart();
        const { id } = yield* posted(today, between(bank, sales, "10"));
        const outcomes = yield* atOnce(journals.reverse(id, { date: today }));
        expect(outcomes.filter(({ _tag }) => _tag === "Success")).toHaveLength(1);
        expect((yield* journals.find({ reversesIds: [id] })).items).toHaveLength(1);
      }));

    test("a module records a thing once, also when it does so twice at once", () =>
      Effect.gen(function* () {
        const journals = yield* Journals.Journals;
        const { receivable, sales } = yield* newChart();
        const record = invoiced("invoice/1", between(receivable, sales, "10"));
        const both = Arr.getSomes(Arr.map(yield* atOnce(record), Exit.getSuccess));
        const again = yield* record;
        expect(both).toHaveLength(2);
        expect(Arr.dedupe(Arr.map([...both, again], ({ id }) => id))).toHaveLength(1);
        expect(yield* balancesAt(today)).toEqual(["110 10", "200 -10"]);
        const { items } = yield* journals.find({ sourceIds: ["invoice/1"] });
        expect(items).toHaveLength(1);
        yield* inCompany(
          Effect.gen(function* () {
            const theirs = yield* newChart();
            const other = yield* invoiced(
              "invoice/1",
              between(theirs.receivable, theirs.sales, "10"),
            );
            expect(other.id).not.toBe(again.id);
          }),
        );
      }));

    test("a module takes back what it recorded, and nobody else does", () =>
      Effect.gen(function* () {
        const journals = yield* Journals.Journals;
        const companyId = yield* Tenancy.currentCompany;
        const { receivable, sales } = yield* newChart();
        const { id, source } = yield* invoiced("invoice/1", between(receivable, sales, "10"));
        expect(yield* refusalOf(journals.reverse(id))).toBe("ledger.recorded-by-module");
        const retract = (key: string, retracts: string) =>
          journals.retract({ companyId, key, retracts, date: today });
        expect(yield* refusalOf(retract("void/2", "invoice/2"))).toBe("NotFound");
        const back = yield* retract("void/1", "invoice/1");
        expect(back).toMatchObject({ reversesId: Option.some(id), source });
        expect((yield* retract("void/1", "invoice/1")).id).toBe(back.id);
        expect(yield* refusalOf(retract("void/3", "invoice/1"))).toBe("ledger.already-reversed");
        expect(yield* balancesAt(today)).toEqual([]);
      }));

    test("what a module records is kept only if the rest of its unit of work is", () =>
      Effect.gen(function* () {
        const journals = yield* Journals.Journals;
        const unitOfWork = yield* UnitOfWork.UnitOfWork;
        const { receivable, sales } = yield* newChart();
        const record = invoiced("invoice/1", between(receivable, sales, "10"));
        const failed = UnitOfWork.within(
          unitOfWork,
          Effect.andThen(record, Effect.fail("no" as const)),
        );
        expect(yield* Effect.flip(failed)).toBe("no");
        expect((yield* journals.find({ keys: ["invoice/1"] })).items).toEqual([]);
        const { number } = yield* UnitOfWork.within(unitOfWork, record);
        expect(number).toEqual(Option.some("J-0001"));
      }));

    test("it does what the caller may do", () =>
      Effect.gen(function* () {
        const journals = yield* Journals.Journals;
        const { bank, sales, receivable } = yield* newChart();
        const lines = between(bank, sales, "10");
        const { id } = yield* journals.create({ description: "Draft", lines });
        const refusals = yield* Effect.all(
          [
            refusalOf(asLee(journals.create({ description: "Draft", lines }))),
            refusalOf(asLee(journals.update(id, {}))),
            refusalOf(asLee(journals.post(id))),
            refusalOf(asLee(journals.cancel(id))),
            refusalOf(asLee(journals.reverse(id))),
            refusalOf(asLee(journals.get(id))),
            refusalOf(asLee(journals.find({}))),
            refusalOf(asLee(invoiced("invoice/1", between(receivable, sales, "10")))),
          ],
          { concurrency: 1 },
        );
        expect(Arr.dedupe(refusals)).toEqual(["Forbidden"]);
      }));
  });
