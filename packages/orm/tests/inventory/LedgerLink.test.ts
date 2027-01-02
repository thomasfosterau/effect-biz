/** Integration: what stock is worth, posted to the ledger and compared with it. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import type * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as JournalRecorder from "@thomasfosterau/effect-biz/ledger/JournalRecorder";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as TestClock from "effect/testing/TestClock";
import {
  amountOf,
  day,
  first,
  handleAll,
  inCompany,
  inside,
  issue,
  money,
  newProduct,
  newShelf,
  newWarehouse,
  outside,
  post,
  quantity,
  receive,
  refusalOf,
  type What,
} from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { booksOver, compared, mapAccounts, newAccount, newBooks } from "./books.fixtures.ts";

/**
 * Posts what waits, and gives each journal: `"Stock: receipt | stock 40 | goods-received -40"`.
 * A line with dimensions names them: `"scrap (project) 4"`.
 */
const booked = Effect.fnUntraced(function* () {
  const journals = yield* Journals.Journals;
  const { items: accounts } = yield* Accounts.Accounts.use(({ find }) => find({}));
  const nameOf = (id: Account.AccountId) =>
    Option.match(
      Array.findFirst(accounts, (each) => each.id === id),
      { onNone: () => id, onSome: ({ name }) => name },
    );
  const events = yield* handleAll(yield* LedgerLink.postValuations);
  const posted = yield* Effect.forEach(
    events,
    ({ aggregate }) => journals.find({ keys: [`inventory.valuation/${aggregate.id}`] }),
    { concurrency: 1 },
  );

  return Array.map(
    Array.flatMap(posted, ({ items }) => items),
    ({ description, lines }) =>
      Array.join(
        [
          description,
          ...Array.map(
            lines,
            ({ accountId, side, amount, dimensions }) =>
              `${nameOf(accountId)}${Array.join(
                Array.map(Record.keys(dimensions), (code) => ` (${code})`),
                "",
              )} ${side === "debit" ? "" : "-"}${amountOf(amount)}`,
          ),
        ],
        " | ",
      ),
  );
});

/** Moves some of a variant between two places. */
const move = (
  kind: Parameters<typeof post>[0],
  { variantId }: What,
  amount: string,
  [from, to]: readonly [ReturnType<typeof outside>, ReturnType<typeof outside>],
  cost?: string,
) =>
  post(kind, [
    {
      variantId,
      quantity: quantity(amount),
      from,
      to,
      ...(cost !== undefined && { unitCost: money(cost) }),
    },
  ]);

layer(booksOver(sqlite.database), { buildPerTest: true })("inventory and the ledger", (it) => {
  it.effect("what comes from a supplier and goes to a customer is posted in base currency", () =>
    Effect.gen(function* () {
      const { sydney, mug } = yield* newBooks();
      yield* receive(sydney, mug, "10", "4");
      yield* receive(sydney, mug, "10", "4", { unitCost: money("4", Currency.make("USD")) });
      yield* issue(sydney, mug, "15");
      yield* move("transfer", mug, "1", [inside(sydney), inside(sydney, "quality")]);
      expect(yield* booked()).toEqual([
        "Stock: receipt | stock 40 | goods-received -40",
        "Stock: receipt | stock 60 | goods-received -60",
        "Stock: issue | cost-of-goods-sold 70 | stock -70",
      ]);
      expect(yield* compared()).toEqual(["30", "30", 0]);
    }).pipe(inCompany),
  );

  it.effect("each other reason for a move has an account of its own", () =>
    Effect.gen(function* () {
      const { sydney, mug } = yield* newBooks();
      const [here, supplier, customer] = [inside(sydney), outside("supplier"), outside("customer")];
      const [nowhere, production] = [outside("adjustment"), outside("production")];
      yield* receive(sydney, mug, "20", "4");
      yield* booked();
      yield* move("return", mug, "1", [here, supplier]);
      yield* move("return", mug, "1", [customer, here], "4");
      yield* move("adjustment", mug, "2", [here, nowhere]);
      yield* move("adjustment", mug, "3", [nowhere, here], "4");
      yield* move("scrap", mug, "1", [here, nowhere]);
      yield* move("production-consume", mug, "2", [here, production]);
      yield* move("production-output", mug, "1", [production, here], "8");
      yield* move("transfer", mug, "1", [here, supplier]);
      expect(yield* booked()).toEqual([
        "Stock: return | goods-received 4 | stock -4",
        "Stock: return | stock 4 | cost-of-goods-sold -4",
        "Stock: adjustment | adjustment 8 | stock -8",
        "Stock: adjustment | stock 12 | adjustment -12",
        "Stock: scrap | scrap 4 | stock -4",
        "Stock: production-consume | work-in-progress 8 | stock -8",
        "Stock: production-output | stock 8 | work-in-progress -8",
        "Stock: transfer | transfer 4 | stock -4",
      ]);
      expect(yield* compared()).toEqual(["76", "76", 0]);
    }).pipe(inCompany),
  );

  it.effect("a posting that is taken back leaves nothing", () =>
    Effect.gen(function* () {
      const stock = yield* Stock.Stock;
      const { sydney, mug } = yield* newBooks();
      const { id: postingId } = yield* receive(sydney, mug, "10", "4");
      yield* stock.reverse({ postingId });
      expect(yield* booked()).toEqual([
        "Stock: receipt | stock 40 | goods-received -40",
        "Stock: receipt | goods-received 40 | stock -40",
      ]);
      expect(yield* compared()).toEqual(["0", "0", 0]);
    }).pipe(inCompany),
  );

  it.effect("only what was spent has the dimensions of what moved", () =>
    Effect.gen(function* () {
      const stock = yield* Stock.Stock;
      const adjustments = yield* Adjustments.Adjustments;
      const valuations = yield* Valuations.Valuations;
      const { sydney, mug } = yield* newBooks({ negativeStock: "allow" });
      const { variantId } = mug;
      const companyId = yield* Tenancy.currentCompany;
      const dimensions = {
        project: DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000001"),
      };
      const came = yield* receive(sydney, mug, "10", "4", { dimensions });
      const { id: postingId } = yield* issue(sydney, mug, "1", { dimensions });
      yield* stock.reverse({ postingId });
      const { id } = yield* adjustments.create({
        warehouseId: sydney.id,
        reason: "damaged",
        lines: [
          {
            locationId: sydney.defaults.stock,
            variantId,
            change: quantity("-1"),
            dimensions,
          },
        ],
      });
      yield* adjustments.submit(id);
      yield* post("scrap", [
        {
          variantId,
          quantity: quantity("1"),
          from: inside(sydney),
          to: outside("adjustment"),
          dimensions,
        },
      ]);
      yield* valuations.land({
        companyId,
        postingIds: [came.id],
        cost: money("10"),
        basis: "quantity",
      });
      // What is found to have cost more left with another move than the one that says so.
      yield* issue(sydney, mug, "9");
      yield* receive(sydney, mug, "5", "6", { dimensions });
      expect(yield* booked()).toEqual([
        "Stock: receipt | stock 40 | goods-received -40",
        "Stock: issue | cost-of-goods-sold (project) 4 | stock -4",
        "Stock: issue | stock 4 | cost-of-goods-sold (project) -4",
        "Stock: adjustment | adjustment (project) 4 | stock -4",
        "Stock: scrap | scrap (project) 4 | stock -4",
        "Stock: landed | stock 7 | variance 3 | landed-cost -10",
        "Stock: issue | cost-of-goods-sold 43 | stock -43",
        "Stock: receipt, true-up | stock 30 | cost-of-goods-sold 2 | stock -2 | goods-received -30",
      ]);
      expect((yield* compared())[2]).toBe(0);
    }).pipe(inCompany),
  );

  it.effect("what left before it came in is put right by what it turns out to cost", () =>
    Effect.gen(function* () {
      const { sydney, mug } = yield* newBooks({ negativeStock: "allow" });
      yield* receive(sydney, mug, "1", "4");
      yield* issue(sydney, mug, "3");
      yield* receive(sydney, mug, "5", "6");
      expect(yield* booked()).toEqual([
        "Stock: receipt | stock 4 | goods-received -4",
        "Stock: issue | cost-of-goods-sold 12 | stock -12",
        "Stock: receipt, true-up | stock 30 | cost-of-goods-sold 4 | stock -4 | goods-received -30",
      ]);
      expect(yield* compared()).toEqual(["18", "18", 0]);
    }).pipe(inCompany),
  );

  it.effect("a landed cost is owed whole, and what is of goods gone is a variance", () =>
    Effect.gen(function* () {
      const valuations = yield* Valuations.Valuations;
      const { sydney, mug } = yield* newBooks();
      const mugs = yield* receive(sydney, mug, "10", "4");
      yield* issue(sydney, mug, "5");
      yield* booked();
      yield* valuations.land({
        companyId: yield* Tenancy.currentCompany,
        postingIds: [mugs.id],
        cost: money("10"),
        basis: "quantity",
      });
      expect(yield* booked()).toEqual(["Stock: landed | stock 5 | variance 5 | landed-cost -10"]);
      expect(yield* compared()).toEqual(["25", "25", 0]);
    }).pipe(inCompany),
  );

  it.effect("a standard cost leaves what was paid beside it to a variance", () =>
    Effect.gen(function* () {
      const valuations = yield* Valuations.Valuations;
      const companyId = yield* Tenancy.currentCompany;
      const { sydney, mug } = yield* newBooks();
      yield* receive(sydney, mug, "10", "4");
      yield* valuations.setStandard({ companyId, variantId: mug.variantId, cost: money("7") });
      yield* valuations.revalue({ companyId, method: "standard", reason: "New policy" });
      yield* receive(sydney, mug, "10", "9");
      yield* receive(sydney, mug, "10", "5");
      yield* valuations.setStandard({ companyId, variantId: mug.variantId, cost: money("6") });
      expect(yield* booked()).toEqual([
        "Stock: receipt | stock 40 | goods-received -40",
        "Stock: revaluation | stock 30 | revaluation -30",
        "Stock: receipt | stock 70 | variance 20 | goods-received -90",
        "Stock: receipt | stock 70 | goods-received -50 | variance -20",
        "Stock: revaluation | revaluation 30 | stock -30",
      ]);
      expect(yield* compared()).toEqual(["180", "180", 0]);
    }).pipe(inCompany),
  );

  it.effect("the category, the warehouse and the document choose the account", () =>
    Effect.gen(function* () {
      const mappings = yield* AccountMappings.AccountMappings;
      const { sydney, mug } = yield* newBooks();
      const wine = yield* newProduct("Wine", { accountCategory: "wine" });
      const perth = yield* newWarehouse("PER");
      const { goodsReceived, costOfGoodsSold, stock } = LedgerLink.purposes;
      const cellar = yield* newAccount("cellar", "asset");
      const west = yield* newAccount("west", "expense");
      const imports = yield* newAccount("imports", "liability");
      yield* mappings.set({
        rules: [
          { purpose: stock, when: { productCategory: "wine" }, accountId: cellar.id },
          { purpose: costOfGoodsSold, when: { warehouse: perth.id }, accountId: west.id },
          { purpose: goodsReceived, when: { documentType: "Import" }, accountId: imports.id },
        ],
      });
      const line = (each: What) => ({
        variantId: each.variantId,
        quantity: quantity("1"),
        from: outside("supplier"),
        to: inside(perth),
        unitCost: money("4"),
      });
      yield* post("receipt", [line(mug), line(wine)], { source: { kind: "Import", id: "I-1" } });
      yield* receive(sydney, mug, "1", "4");
      yield* issue(perth, wine, "1");
      yield* issue(sydney, mug, "1");
      const journals = yield* booked();
      expect(Array.map(journals, (each) => each.split(" | ").toSorted())).toEqual([
        ["Stock: receipt", "cellar 4", "imports -8", "stock 4"],
        ["Stock: receipt", "goods-received -4", "stock 4"],
        ["Stock: issue", "cellar -4", "west 4"],
        ["Stock: issue", "cost-of-goods-sold 4", "stock -4"],
      ]);
      expect(yield* compared()).toEqual(["4", "4", 0]);
    }).pipe(inCompany),
  );

  it.effect("a purpose with no account posts nothing, and once it has one, what waited", () =>
    Effect.gen(function* () {
      const mappings = yield* AccountMappings.AccountMappings;
      yield* mapAccounts([LedgerLink.purposes.goodsReceived]);
      expect((yield* mappings.readiness({ module: LedgerLink.MODULE })).isReady).toBe(false);
      const { sydney, mug } = yield* newShelf();
      const subscriber = yield* LedgerLink.postValuations;
      yield* receive(sydney, mug, "10", "4");
      const [waiting] = yield* Outbox.Outbox.use(({ undelivered }) => undelivered([subscriber]));
      const { envelope } = waiting ?? expect.unreachable("Nothing waits");
      const failed = yield* Effect.flip(subscriber.handle(envelope));
      expect(failed.message).toContain("inventory.goods-received");
      expect(yield* compared()).toEqual(["40", "0", 1]);
      const { id: accountId } = yield* newAccount("goods-received", "liability");
      yield* mappings.set({ rules: [{ purpose: LedgerLink.purposes.goodsReceived, accountId }] });
      yield* subscriber.handle(envelope);
      expect(yield* compared()).toEqual(["40", "40", 0]);
    }).pipe(inCompany),
  );

  it.effect(
    "a journal is on the day it was where the company is, once however often it comes",
    () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newBooks();
        const subscriber = yield* LedgerLink.postValuations;
        // Three in the afternoon UTC is the next morning in Sydney.
        yield* TestClock.adjust("15 hours");
        yield* receive(sydney, mug, "10", "4");
        const [envelope] = yield* handleAll(subscriber);
        if (envelope !== undefined) yield* subscriber.handle(envelope);
        const { items } = yield* Journals.Journals.use(({ find }) => find({}));
        expect(Array.map(items, ({ date }) => date)).toEqual(["1970-01-02"]);
        expect(yield* compared({ asAt: day("1970-01-01") })).toEqual(["0", "0", 0]);
        expect(yield* compared({ asAt: day("1970-01-02") })).toEqual(["40", "40", 0]);
      }).pipe(inCompany),
  );

  it.effect("no period closes while stock is still to be posted in it", () =>
    Effect.gen(function* () {
      const periods = yield* Periods.Periods;
      const { sydney, mug } = yield* newBooks();
      yield* receive(sydney, mug, "10", "4");
      const close = periods.close({ to: day("1970-01-31") });
      expect(yield* refusalOf(close)).toBe("ledger.postings-waiting");
      yield* booked();
      expect(yield* refusalOf(close)).toBe("Accepted");
    }).pipe(inCompany),
  );

  it.effect("a comparison names the documents that do not agree, even when they cancel out", () =>
    Effect.gen(function* () {
      const recorder = yield* JournalRecorder.JournalRecorder;
      const { sydney, mug } = yield* newBooks();
      const received = (id: string) =>
        post(
          "receipt",
          [
            {
              variantId: mug.variantId,
              quantity: quantity("1"),
              from: outside("supplier"),
              to: inside(sydney),
              unitCost: money("4"),
            },
          ],
          { source: { kind: "Delivery", id } },
        );
      yield* received("D-1");
      yield* booked();
      yield* received("D-2");
      const { rules } = yield* AccountMappings.AccountMappings.use(({ mapping }) => mapping);
      const accountFor = (purpose: AccountMapping.Purpose) =>
        first(Array.filter(rules, (rule) => rule.purpose === purpose)).accountId;
      yield* recorder.record({
        key: "by-another-module",
        source: { entityKind: "Bill", entityId: "B-1" },
        date: day("1970-01-01"),
        description: "Not stock's",
        lines: [
          { accountId: accountFor(LedgerLink.purposes.stock), side: "debit", amount: money("4") },
          {
            accountId: accountFor(LedgerLink.purposes.goodsReceived),
            side: "credit",
            amount: money("4"),
          },
        ],
      });
      const { difference, differences } = yield* LedgerLink.reconcile();
      expect(BigDecimal.isZero(difference.amount)).toBe(true);
      expect(
        Array.map(differences, ({ source, valuation, ledger }) => [
          Option.map(source, ({ entityId }) => entityId),
          amountOf(valuation),
          amountOf(ledger),
        ]),
      ).toEqual([
        [Option.some("B-1"), "0", "4"],
        [Option.some("D-2"), "4", "0"],
      ]);
      yield* booked();
      expect((yield* LedgerLink.reconcile()).differences).toHaveLength(1);
    }).pipe(inCompany),
  );
});
