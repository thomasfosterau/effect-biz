/** Integration: one journal a day of what stock is worth, on each database. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as DailyJournals from "@thomasfosterau/effect-biz/inventory/DailyJournals";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import type * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import type { On } from "../databases.ts";
import { booksOver, compared, mapAccounts, newAccount, newBooks } from "./books.fixtures.ts";
import {
  amountOf,
  as,
  day,
  handleAll,
  inCompany,
  issue,
  newProduct,
  newShelf,
  receive,
  refusalOf,
} from "./fixtures.ts";

/** Has the dispatcher deliver what waits. */
const deliver = Effect.flatMap(LedgerLink.postValuationsAsChosen, handleAll);

/** From tomorrow the company has one journal of each day. It is the first, or later, in Sydney. */
const chooseDays = (each: DailyJournals.Each = "day") =>
  DailyJournals.DailyJournals.use(({ choose }) => choose({ each }));

/** A journal: `"1970-01-02 Stock on 1970-01-02: 40 70 -70 -40"`. */
const show = ({ date, description, lines }: Journal.Journal) =>
  `${date} ${description}: ${Array.join(
    Array.map(lines, ({ side, amount }) => `${side === "debit" ? "" : "-"}${amountOf(amount)}`),
    " ",
  )}`;

const everyJournal = Journals.Journals.use(({ find }) =>
  Effect.map(find({ sort: [{ field: "date" }] }), ({ items }) => Array.map(items, show)),
);

const closeTo = (to: CalendarDate.CalendarDate) =>
  Periods.Periods.use(({ close }) => refusalOf(close({ to })));

/** What a day's journals must hold, whatever the database. */
export const dailyJournalsSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(booksOver(database), { buildPerTest: true })(`one journal a day, ${name}`, (it) => {
    it.effect("each day is posted one way, and has one journal once it is over", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug } = yield* newBooks();
        const wine = yield* newProduct("Wine");
        yield* chooseDays();
        yield* receive(sydney, mug, "10", "4");
        // Not delivered until the next day, which is posted otherwise.
        yield* TestClock.adjust("1 day");
        yield* receive(sydney, mug, "10", "6");
        yield* receive(sydney, wine, "1", "30");
        yield* issue(sydney, mug, "15");
        yield* deliver;
        expect(yield* LedgerLink.postDays()).toEqual([]);
        expect(yield* everyJournal).toEqual(["1970-01-01 Stock: receipt: 40 -40"]);
        yield* chooseDays("posting");
        yield* TestClock.adjust("1 day");
        yield* receive(sydney, mug, "1", "4");
        yield* deliver;
        expect(Array.map(yield* LedgerLink.postDays(), show)).toEqual([
          "1970-01-02 Stock on 1970-01-02: 90 70 -70 -90",
        ]);
        expect(yield* LedgerLink.postDays()).toEqual([]);
        expect(yield* everyJournal).toHaveLength(3);
        expect(yield* compared()).toEqual(["64", "64", 0]);
      }).pipe(inCompany),
    );

    it.effect("what arrives after its day was posted has another journal of that day", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug } = yield* newBooks();
        yield* chooseDays();
        yield* TestClock.adjust("1 day");
        yield* receive(sydney, mug, "10", "4");
        yield* deliver;
        yield* receive(sydney, mug, "1", "5");
        yield* TestClock.adjust("1 day");
        yield* LedgerLink.postDays();
        const { differences } = yield* LedgerLink.reconcile();
        expect(
          Array.map(differences, ({ source, valuation, ledger }) => [
            Option.map(source, ({ entityId }) => entityId),
            amountOf(valuation),
            amountOf(ledger),
          ]),
        ).toEqual([[Option.some("1970-01-02"), "45", "40"]]);
        yield* deliver;
        yield* LedgerLink.postDays();
        expect(yield* everyJournal).toEqual([
          "1970-01-02 Stock on 1970-01-02: 40 -40",
          "1970-01-02 Stock on 1970-01-02, posted late: 5 -5",
        ]);
        expect(yield* compared()).toEqual(["45", "45", 0]);
      }).pipe(inCompany),
    );

    it.effect("a run that stopped before it was done posts nothing twice", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const collected = yield* DailyJournals.CollectedPostings;
        const { sydney, mug } = yield* newBooks();
        yield* chooseDays();
        yield* TestClock.adjust("1 day");
        yield* receive(sydney, mug, "10", "4");
        yield* deliver;
        yield* TestClock.adjust("1 day");
        const on = day("1970-01-02");
        const taken = yield* collected.take(on);
        yield* LedgerLink.postDays().pipe(
          // It stops once the journal is recorded, before the day is settled.
          Effect.provideService(DailyJournals.CollectedPostings, {
            ...collected,
            settle: () => Effect.interrupt,
          }),
          Effect.exit,
        );
        expect(yield* everyJournal).toHaveLength(1);
        yield* collected.collect(
          on,
          Array.flatMap(Option.toArray(taken), ({ parts }) => parts),
        );
        expect(yield* collected.take(on)).toEqual(taken);
        yield* LedgerLink.postDays();
        expect(yield* everyJournal).toEqual([
          "1970-01-02 Stock on 1970-01-02: 40 -40",
          "1970-01-02 Stock on 1970-01-02, posted late: 40 -40",
        ]);
        // Another run that took the first journal may settle it late.
        yield* collected.settle({ date: on, number: 1 });
        expect(yield* collected.waiting(on)).toEqual([]);
      }).pipe(inCompany),
    );

    it.effect("no period closes on a day that is not posted, whatever it waits for", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const mappings = yield* AccountMappings.AccountMappings;
        const { goodsReceived: purpose } = LedgerLink.purposes;
        yield* mapAccounts([purpose]);
        const { sydney, mug } = yield* newShelf();
        yield* chooseDays();
        yield* TestClock.adjust("1 day");
        yield* receive(sydney, mug, "10", "4");
        const january = day("1970-01-31");
        expect(yield* closeTo(january)).toBe("ledger.postings-waiting");
        yield* deliver;
        yield* TestClock.adjust("1 day");
        expect(yield* closeTo(day("1969-12-31"))).toBe("Accepted");
        expect(yield* closeTo(january)).toBe("ledger.postings-waiting");
        expect(yield* refusalOf(LedgerLink.postDays())).toBe("ledger.account-mapping-missing");
        expect(yield* closeTo(january)).toBe("ledger.postings-waiting");
        const { id: accountId } = yield* newAccount("goods-received", "liability");
        yield* mappings.set({ rules: [{ purpose, accountId }] });
        yield* LedgerLink.postDays();
        expect(yield* closeTo(january)).toBe("Accepted");
      }).pipe(inCompany),
    );

    it.effect("a company's choice and days are its own", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug } = yield* newBooks();
        yield* chooseDays();
        const daily = yield* DailyJournals.DailyJournals;
        expect(yield* refusalOf(daily.choose({ each: "posting", from: day("1970-01-01") }))).toBe(
          "inventory.day-has-begun",
        );
        yield* TestClock.adjust("1 day");
        yield* receive(sydney, mug, "10", "4");
        yield* deliver;
        yield* TestClock.adjust("1 day");
        yield* inCompany(
          Effect.gen(function* () {
            expect(yield* daily.changes).toEqual([]);
            expect(yield* LedgerLink.postDays()).toEqual([]);
          }),
        );
        expect(yield* refusalOf(as("lee")(daily.choose({ each: "posting" })))).toBe("Forbidden");
        expect(yield* daily.changes).toEqual([{ from: "1970-01-02", each: "day" }]);
        expect(yield* LedgerLink.postDays()).toHaveLength(1);
      }).pipe(inCompany),
    );
  });
