/**
 * What every provider of a ledger is tested with, so that an application may
 * change one for another.
 *
 * The cases know nothing of how a ledger is kept. Where providers may differ,
 * a case takes either answer: an entity that comes without a revision, or a
 * group that is `Unsupported`.
 *
 * See {@link contract} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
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
import * as Accounts from "./Accounts.js";
import * as Balances from "./Balances.js";
import type { LedgerContext } from "./internal/calling.js";
import * as Journal from "./Journal.js";
import * as JournalRecorder from "./JournalRecorder.js";
import * as Journals from "./Journals.js";

/** What a case runs with: the ledger's services, who asks, and for which company. */
export type Needs =
  | Accounts.Accounts
  | Journals.Journals
  | JournalRecorder.JournalRecorder
  | Balances.Balances
  | LedgerContext;

/** What the cases are told of where they run. */
export interface Options {
  /** Runs part of a case as somebody who may do nothing. */
  readonly denied: <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R | LedgerContext>;
  /** The base currency of the companies: Australian dollars unless given. */
  readonly currency?: Currency.CurrencyCode;
}

interface Setting {
  readonly denied: Options["denied"];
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
  return Arr.map(
    rows,
    (row) =>
      `${row.code} ${BigDecimal.format(BigDecimal.subtract(row.debit.amount, row.credit.amount))}`,
  );
});

const showing = ({ money }: Setting, ...balances: ReadonlyArray<readonly [string, bigint]>) =>
  Arr.map(balances, ([code, minor]) => `${code} ${BigDecimal.format(money(minor).amount)}`);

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
        Arr.map(items, ({ id }) => id).toSorted(),
        [bank.id, sales.id, owed.id].toSorted(),
        "find gives every account",
      );
      const assets = yield* accounts.find({ eq: { code: "110" } });
      yield* same(
        Arr.map(assets.items, ({ id }) => id),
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
        !Arr.some(items, (each) => each.id === bank.id),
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
        post(first, [...Arr.take(debit, 1), ...Arr.drop(credit, 1)]),
        "unbalanced",
        "debits that are not equal to the credits",
      );
      yield* breaks(post(first, between(bank, sales, 0n)), "no-amount", "a line of nothing");
      const accountId = Account.AccountId.make("contract-unknown");
      yield* breaks(
        post(first, [
          { accountId, side: "debit", amount: money(100n) },
          ...Arr.drop(between(bank, sales, 100n), 1),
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
        Arr.map(found.items, (each) => each.id),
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
        Arr.map(found.items, (each) => each.id),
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
      const amounts = [opening, closing, ...Arr.map(entries, ({ debit }) => debit)];
      yield* same(
        Arr.map(amounts, ({ amount }) => BigDecimal.format(amount)),
        Arr.map([100n, 125n, 25n], (minor) => BigDecimal.format(setting.money(minor).amount)),
        "the balance before, the one after, and what was posted between",
      );
      const all = yield* balances.activity(bank.id, { limit: 1 });
      const rest = yield* Option.match(all.nextCursor, {
        onNone: () => Effect.fail(new Unmet({ reason: "a page of one entry says where to go on" })),
        onSome: (cursor) => balances.activity(bank.id, { limit: 1, cursor }),
      });
      yield* same(
        Arr.map([...all.entries, ...rest.entries], ({ date }) => date),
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
    "somebody who may do nothing is refused everything",
    Effect.fnUntraced(function* ({ denied, between }) {
      const accounts = yield* Accounts.Accounts;
      const journals = yield* Journals.Journals;
      const recorder = yield* JournalRecorder.JournalRecorder;
      const balances = yield* Balances.Balances;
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
      ];
      yield* Effect.forEach(calls, ([name, call]) => failsWith(denied(call), "Forbidden", name), {
        concurrency: 1,
        discard: true,
      });
      const { items } = yield* accounts.find({ eq: { code: "900" } });
      yield* ensure(Arr.isReadonlyArrayEmpty(items), "what was refused is not done");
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
 * const cases = Testing.contract({
 *   denied: Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "nobody")),
 * });
 * // In your test suite: it.effect(name, () => run.pipe(Effect.provide(yourLayer)))
 * console.log(cases.length); // 10
 * ```
 */
export const contract = ({
  denied,
  currency = Currency.make("AUD"),
}: Options): ReadonlyArray<Case<Needs>> => {
  const money = (minor: bigint) => Money.fromMinorUnits(minor, currency);
  const setting: Setting = {
    denied,
    money,
    between: (debit, credit, minor) => [
      { accountId: debit.id, side: "debit", amount: money(minor) },
      { accountId: credit.id, side: "credit", amount: money(minor) },
    ],
  };
  return Arr.map(cases, ([name, body]) => ({
    name,
    run: Effect.mapError(body(setting), (error) => failureOf(name, error)),
  }));
};
