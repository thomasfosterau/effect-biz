/**
 * What every provider of a ledger is tested with, so that an application may
 * change one for another.
 *
 * The cases know nothing of how a ledger is kept. Where providers may differ,
 * a case takes either answer: an entity that comes without a revision, or a
 * group or a period that is `Unsupported`.
 *
 * See {@link contract} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as DimensionSet from "../DimensionSet.js";
import {
  type Case,
  ensure,
  type Failure,
  failsWith,
  failureOf,
  Unmet,
} from "../internal/contract.js";
import * as Money from "../Money.js";
import * as Revision from "../Revision.js";
import * as Account from "./Account.js";
import * as AccountMapping from "./AccountMapping.js";
import * as AccountMappings from "./AccountMappings.js";
import * as Accounts from "./Accounts.js";
import type * as Balance from "./Balance.js";
import * as Balances from "./Balances.js";
import type * as FinancialStatement from "./FinancialStatement.js";
import * as FinancialStatements from "./FinancialStatements.js";
import type { LedgerContext } from "./internal/calling.js";
import * as Journal from "./Journal.js";
import * as JournalRecorder from "./JournalRecorder.js";
import * as Journals from "./Journals.js";
import type * as Period from "./Period.js";
import * as Periods from "./Periods.js";

/** What a case runs with: the ledger's services, who asks, and for which company. */
export type Needs =
  | Accounts.Accounts
  | Journals.Journals
  | JournalRecorder.JournalRecorder
  | Balances.Balances
  | FinancialStatements.FinancialStatements
  | Periods.Periods
  | LedgerContext;

/** What the cases are told of where they run. */
export interface Options {
  /** Runs part of a case as somebody who may do nothing. */
  readonly denied: <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R | LedgerContext>;
  /** Runs part of a case as somebody who may do everything but post to a closed period. */
  readonly clerk: Options["denied"];
  /** The base currency of the companies: Australian dollars unless given. */
  readonly currency?: Currency.CurrencyCode;
}

interface Setting {
  readonly denied: Options["denied"];
  readonly clerk: Options["clerk"];
  /** An amount in the base currency. */
  readonly money: (minor: bigint) => Money.Money;
  /** Lines that debit one account and credit another. */
  readonly between: (
    debit: Account.Account,
    credit: Account.Account,
    minor: bigint,
  ) => ReadonlyArray<Journal.LineInput>;
}

type Body = (setting: Setting) => Effect.Effect<void, Failure, Needs>;

const first = CalendarDate.CalendarDate.make("2026-01-05");
const second = CalendarDate.addDays(first, 1);

/** Values of dimensions, which a ledger keeps without knowing any. */
const valueOf = (end: number) =>
  DimensionSet.ValueId.make(`0190a6e4-1c2d-7abc-8def-00000000000${end}`);
const tower = valueOf(1);
const bridge = valueOf(2);
const shop = valueOf(3);

const add = (code: string, kind: Account.Kind, input: Partial<Account.CreateInput> = {}) =>
  Accounts.Accounts.use((accounts) => accounts.create({ code, name: code, kind, ...input }));

/** Two accounts that people post to, and one that a module keeps. */
const chart = Effect.all(
  {
    bank: add("100", "asset"),
    sales: add("200", "income"),
    owed: add("110", "asset", { isControl: true }),
  },
  { concurrency: 1 },
);

const write = (date: CalendarDate.CalendarDate, lines: ReadonlyArray<Journal.LineInput>) =>
  Journals.Journals.use((journals) => journals.create({ date, description: "By hand", lines }));

const post = (date: CalendarDate.CalendarDate, lines: ReadonlyArray<Journal.LineInput>) =>
  Effect.flatMap(write(date, lines), ({ id }) =>
    Journals.Journals.use((journals) => journals.post(id)),
  );

/** Each account's code with what it came to: less than zero for a credit. */
const balancesAt = Effect.fnUntraced(function* (asAt: CalendarDate.CalendarDate) {
  const { rows, debit, credit } = yield* Balances.Balances.use((balances) =>
    balances.trialBalance({ asAt }),
  );
  yield* ensure(
    BigDecimal.equals(debit.amount, credit.amount),
    "the two sides of the trial balance are equal",
  );

  return Array.map(
    rows,
    (row) =>
      `${row.code} ${BigDecimal.format(BigDecimal.subtract(row.debit.amount, row.credit.amount))}`,
  );
});

const showing = ({ money }: Setting, ...balances: ReadonlyArray<readonly [string, bigint]>) =>
  Array.map(balances, ([code, minor]) => `${code} ${BigDecimal.format(money(minor).amount)}`);

const same = (actual: ReadonlyArray<string>, expected: ReadonlyArray<string>, rule: string) =>
  ensure(
    actual.join() === expected.join(),
    `${rule}: got [${actual.join(", ")}], not [${expected.join(", ")}]`,
  );

/** Fails with one of the module's rules. */
const breaks = <A, R>(self: Effect.Effect<A, BizError.BizError, R>, code: string, rule: string) =>
  Effect.flatMap(failsWith(self, "BusinessRuleViolation", rule), (error) =>
    ensure(error.code === `ledger.${code}`, `${rule}: it broke ${error.code}, not ledger.${code}`),
  );

/** A command sent the revision that something was read at before it changed. */
const staleRefused = <A, R>(
  before: { readonly revision: Option.Option<Revision.Revision> },
  after: { readonly revision: Option.Option<Revision.Revision> },
  command: (revision: Revision.Revision) => Effect.Effect<A, BizError.BizError, R>,
) =>
  Option.match(before.revision, {
    onNone: () =>
      Effect.andThen(
        ensure(Option.isNone(after.revision), "a revision is always given, or never"),
        failsWith(
          command(Revision.Revision.make("contract")),
          "Unsupported",
          "a revision that would not be compared",
        ),
      ),
    onSome: (revision) =>
      Effect.andThen(
        ensure(!Option.contains(after.revision, revision), "a change gives another revision"),
        failsWith(command(revision), "ConcurrencyConflict", "a command at an old revision"),
      ),
  });

/** The fiscal year that the first day is in, where the provider closes any. */
const theYear = Periods.Periods.use((periods) => periods.year({ on: first })).pipe(
  Effect.asSome,
  Effect.catchTag("Unsupported", () => Effect.succeedNone),
);

/** The period that the first day is in, and the day after it, which the next one starts on. */
const thePeriod = Effect.map(theYear, (year) =>
  Option.gen(function* () {
    const { periods } = yield* year;
    const period = yield* Array.findFirst(periods, ({ from, to }) => from <= first && first <= to);

    return { ...period, next: CalendarDate.addDays(period.to, 1) };
  }),
);

/** What a day's period is said to be. */
const statusAt = (on: CalendarDate.CalendarDate) =>
  Effect.map(
    Periods.Periods.use((periods) => periods.year({ on })),
    ({ periods }) =>
      Option.match(
        Array.findFirst(periods, ({ from, to }) => from <= on && on <= to),
        { onNone: () => "missing", onSome: ({ status }: Period.Period) => status },
      ),
  );

/** Equity, income and an expense, with a year's profit posted in them. */
const profitable = Effect.fnUntraced(function* ({ between }: Setting) {
  const periods = yield* Periods.Periods;
  const { bank, sales } = yield* chart;
  const rent = yield* add("300", "expense");
  const kept = yield* add("400", "equity");
  yield* post(first, between(bank, sales, 100n));
  yield* post(second, between(rent, bank, 30n));
  yield* periods.configure({ retainedEarningsId: kept.id });

  return { bank, sales, rent, kept };
});

const showAll = Array.map(({ amount }: Money.Money) => BigDecimal.format(amount));

/** Each row of a section with its amounts, a group's accounts after it, and then the totals. */
const sectionOf = ({ rows, totals }: FinancialStatement.Section) => [
  ...Array.map(rows, ({ code, depth, amounts }) =>
    Array.join([`${">".repeat(depth)}${code}`, ...showAll(amounts)], " "),
  ),
  ...showAll(totals),
];

/** What a profit and loss says: its income, its expense and its profit. */
const profitOf = (input: FinancialStatement.ProfitAndLossInput) =>
  Effect.map(
    FinancialStatements.FinancialStatements.use((statements) => statements.profitAndLoss(input)),
    ({ income, expense, profit }) => [
      ...sectionOf(income),
      ...sectionOf(expense),
      ...showAll(profit),
    ],
  );

/** What a balance sheet says of its earnings and its totals, having checked that it balances. */
const positionOf = Effect.fnUntraced(function* (input: FinancialStatement.BalanceSheetInput) {
  const { assets, equity, currentEarnings, earlierEarnings, netAssets, totalEquity } =
    yield* FinancialStatements.FinancialStatements.use((statements) =>
      statements.balanceSheet(input),
    );
  yield* same(showAll(totalEquity), showAll(netAssets), "the equity is equal to the net assets");

  return [
    ...sectionOf(assets),
    ...sectionOf(equity),
    ...showAll(earlierEarnings),
    ...showAll(currentEarnings),
  ];
});

/** What a cash flow statement says, having checked that its cash is what its accounts say. */
const cashFlowOf = Effect.fnUntraced(function* (input: FinancialStatement.CashFlowInput) {
  const { profit, adjustments, operating, investing, financing, change, opening, closing, cash } =
    yield* FinancialStatements.FinancialStatements.use((statements) => statements.cashFlow(input));
  yield* same(showAll(change), showAll(cash.totals), "the change is what the cash accounts show");
  yield* same(
    showAll(closing),
    Array.zipWith(opening, change, (one, other) =>
      BigDecimal.format(BigDecimal.sum(one.amount, other.amount)),
    ),
    "the cash at the end is the cash at the start with the change",
  );

  return [
    ...showAll(profit),
    ...sectionOf(adjustments),
    ...showAll(operating),
    ...sectionOf(investing),
    ...sectionOf(financing),
    ...showAll(closing),
  ];
});

const cases: ReadonlyArray<readonly [string, Body]> = [
  [
    "an account is read back as it was made, and its code is its own",
    Effect.fnUntraced(function* () {
      const accounts = yield* Accounts.Accounts;
      const { bank, sales, owed } = yield* chart;
      const read = yield* accounts.get(bank.id);
      yield* ensure(
        read.code === "100" && read.kind === "asset" && !read.isControl && !read.isArchived,
        "get gives what was created",
      );
      const { items } = yield* accounts.find({});
      yield* same(
        Array.map(items, ({ id }) => id).toSorted(),
        [bank.id, sales.id, owed.id].toSorted(),
        "find gives every account",
      );
      const assets = yield* accounts.find({ eq: { code: "110" } });
      yield* same(
        Array.map(assets.items, ({ id }) => id),
        [owed.id],
        "find by code",
      );
      yield* failsWith(add("100", "income"), "AlreadyExists", "a code that is taken");
      yield* failsWith(
        accounts.get(Account.AccountId.make("contract-unknown")),
        "NotFound",
        "an id that no provider gave",
      );
    }),
  ],
  [
    "an account changes only as it is told to, and never from an old revision",
    Effect.fnUntraced(function* () {
      const accounts = yield* Accounts.Accounts;
      const before = yield* add("100", "asset", { description: "Everyday" });
      const after = yield* accounts.update(before.id, { name: "Bank" });
      yield* ensure(
        after.name === "Bank" &&
          after.code === "100" &&
          Option.contains(after.description, "Everyday"),
        "what an update leaves out stays",
      );
      yield* staleRefused(before, after, (revision) =>
        accounts.update(before.id, { name: "Lost" }, revision),
      );
      yield* ensure(
        (yield* accounts.get(before.id)).name === "Bank",
        "what was refused changes nothing",
      );
    }),
  ],
  [
    "a group holds accounts of its kind and takes no postings, where there are groups",
    Effect.fnUntraced(function* ({ between }) {
      const { sales } = yield* chart;
      const group = yield* add("1", "asset", { isGroup: true }).pipe(
        Effect.asSome,
        Effect.catchTag("Unsupported", () => Effect.succeedNone),
      );
      if (Option.isNone(group)) return;
      const { id } = group.value;
      const inside = yield* add("11", "asset", { parentId: id });
      yield* ensure(Option.contains(inside.parentId, id), "an account says which group it is in");
      yield* breaks(add("12", "income", { parentId: id }), "other-kind", "another kind");
      yield* breaks(
        post(first, between(group.value, sales, 100n)),
        "account-is-group",
        "a posting to a group",
      );
    }),
  ],
  [
    "an account is archived once nothing is left in it, and takes nothing until it is restored",
    Effect.fnUntraced(function* (setting) {
      const accounts = yield* Accounts.Accounts;
      const journals = yield* Journals.Journals;
      const { bank, sales } = yield* chart;
      const lines = setting.between(bank, sales, 100n);
      const { id } = yield* post(first, lines);
      yield* breaks(accounts.archive(bank.id), "account-has-balance", "archiving what has some");
      yield* journals.reverse(id, { date: second });
      const archived = yield* accounts.archive(bank.id);
      yield* ensure(archived.isArchived, "archive says that it is archived");
      const { items } = yield* accounts.find({});
      yield* ensure(
        !Array.some(items, (each) => each.id === bank.id),
        "find leaves archived accounts out",
      );
      yield* breaks(post(second, lines), "account-archived", "a posting to an archived account");
      const restored = yield* accounts.restore(bank.id);
      yield* ensure(!restored.isArchived, "restore says that it is not archived");
      yield* post(second, lines);
    }),
  ],
  [
    "a draft counts for nothing until it is posted, and is fixed from then on",
    Effect.fnUntraced(function* (setting) {
      const journals = yield* Journals.Journals;
      const { bank, sales } = yield* chart;
      const draft = yield* write(first, []);
      yield* ensure(draft.status === "draft", "create writes a draft");
      yield* breaks(journals.post(draft.id), "no-lines", "posting nothing");
      const changed = yield* journals.update(draft.id, {
        lines: setting.between(bank, sales, 100n),
      });
      yield* staleRefused(draft, changed, (revision) => journals.post(draft.id, revision));
      yield* same(yield* balancesAt(first), [], "a draft is in no balance");
      const posted = yield* journals.post(draft.id);
      yield* ensure(posted.status === "posted", "post says that it is posted");
      yield* ensure(
        (yield* journals.get(draft.id)).status === "posted",
        "get says that it is posted",
      );
      yield* failsWith(journals.update(draft.id, {}), "InvalidTransition", "changing it after");
      yield* failsWith(journals.cancel(draft.id), "InvalidTransition", "cancelling it after");
      yield* same(
        yield* balancesAt(first),
        showing(setting, ["100", 100n], ["200", -100n]),
        "what is posted is in the balances",
      );
      const other = yield* write(first, []);
      yield* ensure((yield* journals.cancel(other.id)).status === "cancelled", "cancel cancels");
      yield* failsWith(journals.post(other.id), "InvalidTransition", "posting what is cancelled");
      yield* failsWith(
        journals.get(Journal.JournalId.make("contract-unknown")),
        "NotFound",
        "an id that no provider gave",
      );
    }),
  ],
  [
    "what does not balance, or names no account, is not posted",
    Effect.fnUntraced(function* ({ between, money }) {
      const { bank, sales } = yield* chart;
      const [debit, credit] = [between(bank, sales, 100n), between(bank, sales, 99n)];
      yield* breaks(
        post(first, [...Array.take(debit, 1), ...Array.drop(credit, 1)]),
        "unbalanced",
        "debits that are not equal to the credits",
      );
      yield* breaks(post(first, between(bank, sales, 0n)), "no-amount", "a line of nothing");
      const accountId = Account.AccountId.make("contract-unknown");
      yield* breaks(
        post(first, [
          { accountId, side: "debit", amount: money(100n) },
          ...Array.drop(between(bank, sales, 100n), 1),
        ]),
        "unknown-account",
        "an account that is not there",
      );
      yield* same(yield* balancesAt(first), [], "nothing of it is in a balance");
    }),
  ],
  [
    "a posted journal is taken back once, by its opposite",
    Effect.fnUntraced(function* (setting) {
      const journals = yield* Journals.Journals;
      const { bank, sales } = yield* chart;
      const { id } = yield* post(second, setting.between(bank, sales, 100n));
      yield* breaks(journals.reverse(id, { date: first }), "reversed-before", "an earlier day");
      const back = yield* journals.reverse(id, { date: second });
      yield* ensure(Option.contains(back.reversesId, id), "it says what it takes back");
      yield* same(yield* balancesAt(second), [], "nothing is left");
      yield* breaks(journals.reverse(id, { date: second }), "already-reversed", "a second time");
      yield* breaks(journals.reverse(back.id), "is-a-reversal", "taking back what takes back");
      const found = yield* journals.find({ reversesIds: [id] });
      yield* same(
        Array.map(found.items, (each) => each.id),
        [back.id],
        "find by what is taken back",
      );
    }),
  ],
  [
    "a module records a thing once, where people may not, and takes it back once",
    Effect.fnUntraced(function* (setting) {
      const recorder = yield* JournalRecorder.JournalRecorder;
      const journals = yield* Journals.Journals;
      const { sales, owed } = yield* chart;
      const lines = setting.between(owed, sales, 100n);
      const taken = { key: "void/1", retracts: "invoice/1", date: second };
      yield* failsWith(recorder.retract(taken), "NotFound", "taking back what is not there yet");
      yield* breaks(post(first, lines), "control-account", "a person at a control account");
      const invoice = {
        key: "invoice/1",
        source: { entityKind: "Invoice", entityId: "1" },
        date: first,
        description: "Invoice",
        lines,
      };
      const { id, status } = yield* recorder.record(invoice);
      yield* ensure(status === "posted", "what is recorded is posted");
      const again = yield* recorder.record(invoice);
      yield* ensure(again.id === id, "a key that is recorded again gives the same journal");
      const found = yield* journals.find({ keys: ["invoice/1"], sourceIds: ["1"] });
      yield* same(
        Array.map(found.items, (each) => each.id),
        [id],
        "find by key and by document",
      );
      yield* same(
        yield* balancesAt(first),
        showing(setting, ["110", 100n], ["200", -100n]),
        "it is posted once",
      );
      yield* breaks(journals.reverse(id), "recorded-by-module", "a person taking it back");
      const back = yield* recorder.retract(taken);
      yield* ensure(Option.contains(back.reversesId, id), "it says what it takes back");
      yield* ensure(
        (yield* recorder.retract(taken)).id === back.id,
        "taking back again gives the same journal",
      );
      yield* breaks(
        recorder.retract({ ...taken, key: "void/2" }),
        "already-reversed",
        "taking back under another key",
      );
      yield* same(yield* balancesAt(second), [], "nothing is left");
    }),
  ],
  [
    "a balance is as at a day, and an account's activity goes from one to the next",
    Effect.fnUntraced(function* (setting) {
      const balances = yield* Balances.Balances;
      const { bank, sales } = yield* chart;
      yield* post(second, setting.between(bank, sales, 25n));
      yield* post(first, setting.between(bank, sales, 100n));
      yield* same(
        yield* balancesAt(first),
        showing(setting, ["100", 100n], ["200", -100n]),
        "a later day does not count",
      );
      const { opening, closing, entries } = yield* balances.activity(bank.id, { from: second });
      const amounts = [opening, closing, ...Array.map(entries, ({ debit }) => debit)];
      yield* same(
        Array.map(amounts, ({ amount }) => BigDecimal.format(amount)),
        Array.map([100n, 125n, 25n], (minor) => BigDecimal.format(setting.money(minor).amount)),
        "the balance before, the one after, and what was posted between",
      );
      const all = yield* balances.activity(bank.id, { limit: 1 });
      const rest = yield* Option.match(all.nextCursor, {
        onNone: () => Effect.fail(new Unmet({ reason: "a page of one entry says where to go on" })),
        onSome: (cursor) => balances.activity(bank.id, { limit: 1, cursor }),
      });
      yield* same(
        Array.map([...all.entries, ...rest.entries], ({ date }) => date),
        [first, second],
        "the entries are by day, a page at a time",
      );
      yield* failsWith(
        balances.activity(Account.AccountId.make("contract-unknown")),
        "NotFound",
        "an account that is not there",
      );
    }),
  ],
  [
    "what has a dimension is told apart by it, where there are dimensions",
    Effect.fnUntraced(function* (setting) {
      const { money } = setting;
      const balances = yield* Balances.Balances;
      const recorder = yield* JournalRecorder.JournalRecorder;
      const { bank, sales } = yield* chart;
      const project = "project";
      const sold = (minor: bigint, dimensions?: DimensionSet.DimensionSet): Journal.LineInput => ({
        accountId: sales.id,
        side: "credit",
        amount: money(minor),
        ...(dimensions !== undefined && { dimensions }),
      });
      const recorded = yield* recorder
        .record({
          key: "sale/1",
          date: first,
          description: "With dimensions",
          lines: [
            { accountId: bank.id, side: "debit", amount: money(100n) },
            sold(60n, { [project]: tower, "cost-centre": shop }),
            sold(25n, { [project]: bridge }),
            sold(15n),
          ],
        })
        .pipe(
          Effect.asSome,
          Effect.catchTag("Unsupported", () => Effect.succeedNone),
        );
      if (Option.isNone(recorded)) return;
      const { id } = recorded.value;
      const { lines } = yield* Journals.Journals.use((journals) => journals.get(id));
      yield* same(
        Array.map(lines, ({ dimensions }) => DimensionSet.keyOf(dimensions)).toSorted(),
        ["", "", `cost-centre=${shop};project=${tower}`, `project=${bridge}`],
        "a journal keeps the dimensions of its lines",
      );
      yield* post(second, [
        { accountId: bank.id, side: "debit", amount: money(7n) },
        sold(7n, { [project]: bridge }),
      ]);
      const soldBy = (input: Balance.ByDimensionInput) =>
        Effect.map(balances.byDimension(input), ({ rows }) =>
          Array.flatMap(rows, ({ accountId, valueId, credit }) =>
            accountId === sales.id
              ? [`${Option.getOrElse(valueId, () => "none")} ${BigDecimal.format(credit.amount)}`]
              : [],
          ),
        );
      const shown = (...all: ReadonlyArray<readonly [string, bigint]>) =>
        Array.map(all, ([value, minor]) => `${value} ${BigDecimal.format(money(minor).amount)}`);
      yield* same(
        yield* soldBy({ dimension: project, to: first }),
        shown([tower, 60n], [bridge, 25n], ["none", 15n]),
        "each value of a dimension, and what has none",
      );
      yield* same(
        yield* soldBy({ dimension: project, from: second, to: second }),
        shown([bridge, 7n]),
        "only what was posted on the days counts",
      );
      yield* same(
        yield* soldBy({ dimension: "cost-centre", to: second }),
        shown([shop, 60n], ["none", 47n]),
        "each dimension adds up to the whole",
      );
      const year = yield* theYear;
      if (Option.isSome(year)) {
        const endsOn = year.value.to;
        const kept = yield* add("400", "equity");
        const periods = yield* Periods.Periods;
        yield* periods.configure({ retainedEarningsId: kept.id });
        yield* periods.closeYear({ endsOn });
        yield* same(
          yield* soldBy({ dimension: project, to: endsOn }),
          shown([tower, 60n], [bridge, 32n], ["none", 15n]),
          "closing the year changes nothing",
        );
        yield* periods.reopenYear({ endsOn });
        yield* periods.reopen({ from: year.value.from });
      }
      yield* recorder.retract({ key: "void/1", retracts: "sale/1", date: second });
      yield* same(
        yield* soldBy({ dimension: project, to: second }),
        shown([bridge, 7n]),
        "what is taken back is taken off each value",
      );
    }),
  ],
  [
    "a profit and loss has what was posted on its days, beside that of others",
    Effect.fnUntraced(function* ({ between, money }) {
      const { bank, sales } = yield* chart;
      const rent = yield* add("300", "expense");
      const third = CalendarDate.addDays(second, 1);
      yield* post(first, between(bank, sales, 100n));
      yield* post(second, between(bank, sales, 25n));
      yield* post(second, between(rent, bank, 30n));
      yield* post(third, between(bank, sales, 7n));
      const shown = (...all: ReadonlyArray<bigint>) => showAll(Array.map(all, money));
      yield* same(
        yield* profitOf({
          from: second,
          to: second,
          comparedWith: [
            { from: first, to: first },
            { from: first, to: third },
          ],
        }),
        [
          Array.join(["200", ...shown(25n, 100n, 132n)], " "),
          ...shown(25n, 100n, 132n),
          Array.join(["300", ...shown(30n, 0n, 30n)], " "),
          ...shown(30n, 0n, 30n),
          ...shown(-5n, 100n, 102n),
        ],
        "each column has its own days",
      );
      yield* breaks(profitOf({ from: second, to: first }), "period-backwards", "no days at all");
    }),
  ],
  [
    "a statement has a group with its accounts after it, where there are groups",
    Effect.fnUntraced(function* ({ between, money }) {
      const group = yield* add("3", "expense", { isGroup: true }).pipe(
        Effect.asSome,
        Effect.catchTag("Unsupported", () => Effect.succeedNone),
      );
      if (Option.isNone(group)) return;
      const { bank } = yield* chart;
      const premises = yield* add("30", "expense", { isGroup: true, parentId: group.value.id });
      const rent = yield* add("301", "expense", { parentId: premises.id });
      const wages = yield* add("39", "expense", { parentId: group.value.id });
      yield* add("38", "expense", { parentId: group.value.id });
      yield* post(first, between(rent, bank, 30n));
      yield* post(first, between(wages, bank, 50n));
      const shown = (minor: bigint) => BigDecimal.format(money(minor).amount);
      yield* same(
        yield* profitOf({ from: first, to: first }),
        [
          shown(0n),
          `3 ${shown(80n)}`,
          `>30 ${shown(30n)}`,
          `>>301 ${shown(30n)}`,
          `>39 ${shown(50n)}`,
          shown(80n),
          shown(-80n),
        ],
        "a group comes to what is in it, and what comes to nothing is left out",
      );
    }),
  ],
  [
    "a balance sheet balances, and closing a year moves its profit to retained earnings",
    Effect.fnUntraced(function* (setting) {
      const year = yield* theYear;
      if (Option.isNone(year)) return;
      const { from, to: endsOn } = year.value;
      const periods = yield* Periods.Periods;
      const { bank, sales } = yield* profitable(setting);
      const last = CalendarDate.addDays(from, -1);
      const next = CalendarDate.addDays(endsOn, 1);
      yield* post(last, setting.between(bank, sales, 9n));
      yield* post(next, setting.between(bank, sales, 5n));
      const shown = (minor: bigint) => BigDecimal.format(setting.money(minor).amount);
      const says = (cash: bigint, kept: bigint, earlier: bigint, current: bigint) => [
        `100 ${shown(cash)}`,
        shown(cash),
        ...(kept === 0n ? [] : [`400 ${shown(kept)}`]),
        ...Array.map([kept, earlier, current], shown),
      ];
      const open = [says(109n, 0n, 9n, 100n), says(79n, 0n, 9n, 70n), says(84n, 0n, 79n, 5n)];
      const days = [first, endsOn, next];
      const all = Effect.forEach(days, (asAt) => positionOf({ asAt }), { concurrency: 1 });
      const earned = profitOf({ from, to: endsOn });
      const before = yield* earned;
      yield* same(Array.flatten(yield* all), Array.flatten(open), "before the year is closed");

      yield* periods.closeYear({ endsOn });
      yield* same(
        Array.flatten(yield* all),
        Array.flatten([says(109n, 0n, 9n, 100n), says(79n, 79n, 0n, 0n), says(84n, 79n, 0n, 5n)]),
        "once it is closed",
      );
      yield* same(yield* earned, before, "the profit and loss of a closed year is what it was");

      yield* periods.reopenYear({ endsOn });
      yield* same(Array.flatten(yield* all), Array.flatten(open), "and once it is open again");
      yield* same(yield* earned, before, "and so it is once the year is open again");
    }),
  ],
  [
    "a cash flow statement goes from the profit to the change in cash, where accounts say which are",
    Effect.fnUntraced(function* (setting) {
      const { between, money } = setting;
      const accounts = yield* Accounts.Accounts;
      const till = yield* add("101", "asset", { cashFlow: "cash" }).pipe(
        Effect.asSome,
        Effect.catchTag("Unsupported", () => Effect.succeedNone),
      );
      if (Option.isNone(till)) return;
      yield* ensure(
        Option.contains((yield* accounts.get(till.value.id)).cashFlow, "cash"),
        "an account says that it is cash",
      );
      yield* breaks(add("900", "income", { cashFlow: "cash" }), "not-cash", "income that is cash");

      const { bank, sales } = yield* chart;
      const before = yield* accounts.update(bank.id, { cashFlow: Option.some("cash") });
      yield* ensure(
        Option.contains(before.cashFlow, "cash"),
        "an account that is there becomes cash",
      );
      const owing = yield* add("120", "asset");
      const van = yield* add("150", "asset", { cashFlow: "investing" });
      const gain = yield* add("210", "income", { cashFlow: "investing" });
      const capital = yield* add("400", "equity");
      yield* post(first, between(bank, capital, 500n));
      yield* post(second, between(owing, sales, 100n));
      yield* post(second, between(bank, owing, 60n));
      yield* post(second, between(van, bank, 300n));
      // Sold for more than it was bought for, and the takings moved to the till.
      yield* post(second, between(bank, van, 50n));
      yield* post(second, between(bank, gain, 20n));
      yield* post(second, between(till.value, bank, 10n));

      const shown = (...all: ReadonlyArray<bigint>) => showAll(Array.map(all, money));
      const row = (code: string, ...all: ReadonlyArray<bigint>) =>
        Array.join([code, ...shown(...all)], " ");
      yield* same(
        yield* cashFlowOf({
          from: second,
          to: second,
          comparedWith: [{ from: first, to: first }],
        }),
        [
          ...shown(120n, 0n),
          row("120", -40n, 0n),
          row("210", -20n, 0n),
          ...shown(-60n, 0n),
          ...shown(60n, 0n),
          row("150", -250n, 0n),
          row("210", 20n, 0n),
          ...shown(-230n, 0n),
          row("400", 0n, 500n),
          ...shown(0n, 500n),
          ...shown(330n, 500n),
        ],
        "each account is where it says, and by its kind if it does not say",
      );
      yield* breaks(
        FinancialStatements.FinancialStatements.use((statements) =>
          statements.cashFlow({ from: second, to: first }),
        ),
        "period-backwards",
        "no days at all",
      );
    }),
  ],
  [
    "a closed period takes postings only from those who may post to it, where periods close",
    Effect.fnUntraced(function* (setting) {
      const period = yield* thePeriod;
      if (Option.isNone(period)) return;
      const { from, to, next } = period.value;
      const periods = yield* Periods.Periods;
      const journals = yield* Journals.Journals;
      const { bank, sales } = yield* chart;
      const lines = setting.between(bank, sales, 100n);
      const { id } = yield* post(first, lines);
      const before = yield* periods.books;
      yield* breaks(periods.close({ to: first }), "not-a-period-end", "a day in a period");
      const after = yield* periods.close({ to });
      yield* ensure(Option.contains(after.closedTo, to), "close says what is closed");
      yield* staleRefused(before, after, (revision) => periods.reopen({ from }, revision));
      yield* same(
        [yield* statusAt(first), yield* statusAt(next)],
        ["closed", "open"],
        "the period is closed, and not the next",
      );
      yield* breaks(setting.clerk(post(first, lines)), "period-closed", "posting to it");
      yield* breaks(
        setting.clerk(journals.reverse(id, { date: first })),
        "period-closed",
        "taking a journal back in it",
      );
      yield* setting.clerk(post(next, lines));
      yield* post(first, lines);
      yield* periods.reopen({ from });
      yield* setting.clerk(post(first, lines));
      yield* same(
        yield* balancesAt(to),
        showing(setting, ["100", 300n], ["200", -300n]),
        "what was refused is in no balance",
      );
    }),
  ],
  [
    "a locked period takes nothing from anybody, and is unlocked before it is reopened",
    Effect.fnUntraced(function* (setting) {
      const period = yield* thePeriod;
      if (Option.isNone(period)) return;
      const { from, to } = period.value;
      const periods = yield* Periods.Periods;
      const journals = yield* Journals.Journals;
      const { bank, sales } = yield* chart;
      const lines = setting.between(bank, sales, 100n);
      const { id } = yield* post(first, lines);
      yield* periods.lock({ to });
      yield* ensure((yield* statusAt(first)) === "locked", "the period is locked");
      yield* breaks(post(first, lines), "period-locked", "posting to it");
      yield* breaks(
        journals.reverse(id, { date: first }),
        "period-locked",
        "taking a journal back in it",
      );
      yield* breaks(periods.reopen({ from }), "period-locked", "reopening it");
      yield* periods.unlock({ from });
      yield* ensure((yield* statusAt(first)) === "closed", "it is closed still");
      yield* post(first, lines);
    }),
  ],
  [
    "what a module posts late goes to the first open day, or is refused",
    Effect.fnUntraced(function* (setting) {
      const period = yield* thePeriod;
      if (Option.isNone(period)) return;
      const { from, to, next } = period.value;
      const periods = yield* Periods.Periods;
      const recorder = yield* JournalRecorder.JournalRecorder;
      const { bank, sales } = yield* chart;
      const late = {
        date: first,
        description: "Late",
        lines: setting.between(bank, sales, 100n),
      };
      const early = yield* recorder.record({ ...late, key: "early" });
      yield* periods.lock({ to });
      yield* periods.configure({ latePostings: "refuse" });
      yield* breaks(recorder.record({ ...late, key: "late" }), "period-locked", "recording late");
      const again = yield* recorder.record({ ...late, key: "early" });
      yield* ensure(again.id === early.id, "what was recorded before is there still");
      yield* periods.configure({ latePostings: "next-open" });
      const moved = yield* recorder.record({ ...late, key: "late" });
      yield* ensure(moved.date === next, "it counts on the first open day");
      const back = yield* recorder.retract({ key: "void", retracts: "early", date: second });
      yield* ensure(back.date === next, "and so does taking something back");
      yield* periods.unlock({ from });
      yield* periods.reopen({ from });
      const other = yield* recorder.retract({ key: "other", retracts: "late", date: second });
      yield* ensure(other.date === next, "nothing is taken back before the day it counts on");
    }),
  ],
  [
    "closing a year takes income and expense to retained earnings, and reopening it takes that back",
    Effect.fnUntraced(function* (setting) {
      const year = yield* theYear;
      if (Option.isNone(year)) return;
      const { from, to: endsOn } = year.value;
      const next = CalendarDate.addDays(endsOn, 1);
      const periods = yield* Periods.Periods;
      const journals = yield* Journals.Journals;
      yield* breaks(periods.closeYear({ endsOn }), "no-retained-earnings", "nowhere to take it");
      const { bank, sales } = yield* profitable(setting);
      yield* breaks(periods.closeYear({ endsOn: first }), "not-a-year-end", "a day in the year");
      const open = yield* balancesAt(endsOn);
      const { closedYears } = yield* periods.closeYear({ endsOn });
      const closed = showing(setting, ["100", 70n], ["400", -70n]);
      yield* same(yield* balancesAt(endsOn), closed, "income and expense are at zero");
      yield* ensure((yield* statusAt(first)) === "locked", "its periods are locked");
      const { id } = yield* Effect.fromOption(
        Option.flatMap(Array.last(closedYears), ({ closingJournalId }) =>
          Option.map(closingJournalId, (journalId) => ({ id: journalId })),
        ),
      ).pipe(Effect.mapError(() => new Unmet({ reason: "the year says which journal closed it" })));
      yield* breaks(journals.reverse(id), "recorded-by-module", "a person taking that back");
      yield* breaks(periods.unlock({ from }), "year-closed", "unlocking its periods");
      yield* breaks(periods.closeYear({ endsOn }), "year-closed", "closing it again");
      yield* post(next, setting.between(bank, sales, 5n));
      yield* same(
        yield* balancesAt(next),
        showing(setting, ["100", 75n], ["200", -5n], ["400", -70n]),
        "the next year starts at zero",
      );
      const { to: after } = yield* periods.year({ on: next });
      yield* periods.closeYear({ endsOn: after });
      yield* breaks(periods.reopenYear({ endsOn }), "not-last-year", "reopening an earlier one");
      yield* periods.reopenYear({ endsOn: after });
      yield* periods.reopenYear({ endsOn });
      yield* same(yield* balancesAt(endsOn), open, "it is as it was before");
      yield* ensure((yield* statusAt(first)) === "closed", "its periods are closed, not locked");
      yield* periods.closeYear({ endsOn });
      yield* same(yield* balancesAt(endsOn), closed, "it closes again");
    }),
  ],
  [
    "somebody who may do nothing is refused everything",
    Effect.fnUntraced(function* ({ denied, between }) {
      const accounts = yield* Accounts.Accounts;
      const journals = yield* Journals.Journals;
      const recorder = yield* JournalRecorder.JournalRecorder;
      const balances = yield* Balances.Balances;
      const statements = yield* FinancialStatements.FinancialStatements;
      const periods = yield* Periods.Periods;
      const { bank, sales } = yield* chart;
      const lines = between(bank, sales, 100n);
      const { id } = yield* write(first, lines);
      const input = { date: first, description: "Denied", lines };
      const calls: ReadonlyArray<
        readonly [string, Effect.Effect<unknown, BizError.BizError, LedgerContext>]
      > = [
        ["Accounts.create", accounts.create({ code: "900", name: "Denied", kind: "asset" })],
        ["Accounts.update", accounts.update(bank.id, { name: "Denied" })],
        ["Accounts.archive", accounts.archive(bank.id)],
        ["Accounts.restore", accounts.restore(bank.id)],
        ["Accounts.get", accounts.get(bank.id)],
        ["Accounts.find", accounts.find({})],
        ["Journals.create", journals.create(input)],
        ["Journals.update", journals.update(id, { description: "Denied" })],
        ["Journals.post", journals.post(id)],
        ["Journals.cancel", journals.cancel(id)],
        ["Journals.reverse", journals.reverse(id)],
        ["Journals.get", journals.get(id)],
        ["Journals.find", journals.find({})],
        ["JournalRecorder.record", recorder.record({ ...input, key: "denied/1" })],
        [
          "JournalRecorder.retract",
          recorder.retract({ key: "denied/2", retracts: "denied/1", date: first }),
        ],
        ["Balances.trialBalance", balances.trialBalance()],
        ["Balances.activity", balances.activity(bank.id)],
        ["Balances.byDimension", balances.byDimension({ dimension: "project" })],
        ["FinancialStatements.profitAndLoss", statements.profitAndLoss()],
        ["FinancialStatements.balanceSheet", statements.balanceSheet()],
        ["FinancialStatements.cashFlow", statements.cashFlow()],
        ["Periods.books", periods.books],
        ["Periods.year", periods.year()],
        ["Periods.waiting", periods.waiting({ to: first })],
        ["Periods.configure", periods.configure({ latePostings: "refuse" })],
        ["Periods.close", periods.close({ to: first })],
        ["Periods.reopen", periods.reopen({ from: first })],
        ["Periods.lock", periods.lock({ to: first })],
        ["Periods.unlock", periods.unlock({ from: first })],
        ["Periods.closeYear", periods.closeYear({ endsOn: first })],
        ["Periods.reopenYear", periods.reopenYear({ endsOn: first })],
      ];
      yield* Effect.forEach(calls, ([name, call]) => failsWith(denied(call), "Forbidden", name), {
        concurrency: 1,
        discard: true,
      });
      const { items } = yield* accounts.find({ eq: { code: "900" } });
      yield* ensure(Array.isReadonlyArrayEmpty(items), "what was refused is not done");
      yield* ensure((yield* journals.get(id)).status === "draft", "a draft stays one");
    }),
  ],
];

/**
 * The cases that every provider of a ledger passes. Run each for a new
 * company that has nothing in its ledger, as somebody who may do everything.
 *
 * @example
 * ```ts
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Testing from "@thomasfosterau/effect-biz/ledger/Testing";
 *
 * const as = (user: string) =>
 *   Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user));
 *
 * // Your policies let the clerk do everything but `ledger-period:post-closed`.
 * const cases = Testing.contract({ denied: as("nobody"), clerk: as("clerk") });
 * // In your test suite: it.effect(name, () => run.pipe(Effect.provide(yourLayer)))
 * console.log(cases.length); // 19
 * ```
 */
export const contract = ({
  denied,
  clerk,
  currency = Currency.make("AUD"),
}: Options): ReadonlyArray<Case<Needs>> => {
  const money = (minor: bigint) => Money.fromMinorUnits(minor, currency);
  const setting: Setting = {
    denied,
    clerk,
    money,
    between: (debit, credit, minor) => [
      { accountId: debit.id, side: "debit", amount: money(minor) },
      { accountId: credit.id, side: "credit", amount: money(minor) },
    ],
  };
  return Array.map(cases, ([name, body]) => ({
    name,
    run: Effect.mapError(body(setting), (error) => failureOf(name, error)),
  }));
};

/** What a case of an account mapping runs with. */
export type MappingNeeds = AccountMappings.AccountMappings | Accounts.Accounts | LedgerContext;

/** The account that each rule of a mapping gives, by what it is for. */
const rulesOf = ({ rules }: AccountMapping.AccountMapping) =>
  Array.map(rules, ({ purpose, when, accountId }) =>
    Array.join(
      [purpose, ...Option.toArray(Option.fromUndefinedOr(when.productCategory)), accountId],
      " ",
    ),
  ).toSorted();

const purpose = AccountMapping.Purpose.make("contract.goods");
const when = { productCategory: "wine" };

const mappingCases: ReadonlyArray<
  readonly [string, (denied: Options["denied"]) => Effect.Effect<void, Failure, MappingNeeds>]
> = [
  [
    "a mapping has no rules until some are set, and keeps those that are",
    Effect.fnUntraced(function* () {
      const mappings = yield* AccountMappings.AccountMappings;
      const { bank, owed } = yield* chart;
      yield* ensure(
        Array.isReadonlyArrayEmpty((yield* mappings.mapping).rules),
        "a new company has no rules",
      );
      yield* breaks(mappings.resolve({ purpose }), "account-mapping-missing", "no rule");
      yield* mappings.set({ rules: [{ purpose, accountId: bank.id }] });
      yield* mappings.set({ rules: [{ purpose, when, accountId: bank.id }] });
      const set = yield* mappings.set({ rules: [{ purpose, when, accountId: owed.id }] });
      const expected = [`${purpose} ${bank.id}`, `${purpose} wine ${owed.id}`].toSorted();
      yield* same(rulesOf(set), expected, "a rule takes the place of the one it is like");
      yield* same(rulesOf(yield* mappings.mapping), expected, "they are read back");
      const { accountId } = yield* mappings.resolve({ purpose, facts: when });
      yield* ensure(accountId === owed.id, "resolve gives the account of the closer rule");
      const left = yield* mappings.remove({ rules: [{ purpose, when }] });
      yield* same(rulesOf(left), [`${purpose} ${bank.id}`], "remove takes one away");
    }),
  ],
  [
    "a mapping never changes from an old revision",
    Effect.fnUntraced(function* () {
      const mappings = yield* AccountMappings.AccountMappings;
      const { bank, owed } = yield* chart;
      const none = yield* mappings.mapping;
      const one = yield* mappings.set({ rules: [{ purpose, accountId: bank.id }] });
      yield* staleRefused(none, one, (revision) =>
        mappings.set({ rules: [{ purpose, accountId: owed.id }] }, revision),
      );
      const two = yield* mappings.set({ rules: [{ purpose, when, accountId: owed.id }] });
      yield* staleRefused(one, two, (revision) =>
        mappings.remove({ rules: [{ purpose }] }, revision),
      );
      yield* same(rulesOf(yield* mappings.mapping), rulesOf(two), "what was refused is not done");
    }),
  ],
  [
    "somebody who may do nothing is refused a mapping",
    Effect.fnUntraced(function* (denied) {
      const mappings = yield* AccountMappings.AccountMappings;
      const { bank } = yield* chart;
      const calls: ReadonlyArray<
        readonly [string, Effect.Effect<unknown, BizError.BizError, LedgerContext>]
      > = [
        ["AccountMappings.mapping", mappings.mapping],
        ["AccountMappings.set", mappings.set({ rules: [{ purpose, accountId: bank.id }] })],
        ["AccountMappings.remove", mappings.remove({ rules: [{ purpose }] })],
        ["AccountMappings.resolve", mappings.resolve({ purpose })],
        ["AccountMappings.readiness", mappings.readiness()],
      ];
      yield* Effect.forEach(calls, ([name, call]) => failsWith(denied(call), "Forbidden", name), {
        concurrency: 1,
        discard: true,
      });
      yield* ensure(
        Array.isReadonlyArrayEmpty((yield* mappings.mapping).rules),
        "what was refused is not done",
      );
    }),
  ],
];

/**
 * The cases that every provider of `AccountMappings` passes, over any ledger's
 * accounts. Run each as the cases of {@link contract}.
 *
 * @example
 * ```ts
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Testing from "@thomasfosterau/effect-biz/ledger/Testing";
 *
 * const cases = Testing.mappingContract({
 *   denied: Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "nobody")),
 * });
 * console.log(cases.length); // 3
 * ```
 */
export const mappingContract = ({
  denied,
}: Pick<Options, "denied">): ReadonlyArray<Case<MappingNeeds>> =>
  Array.map(mappingCases, ([name, body]) => ({
    name,
    run: Effect.mapError(body(denied), (error) => failureOf(name, error)),
  }));
