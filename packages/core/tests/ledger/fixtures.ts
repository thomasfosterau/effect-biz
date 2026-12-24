import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as Account from "../../src/ledger/Account.ts";
import * as AccountRepository from "../../src/ledger/AccountRepository.ts";
import * as Accounts from "../../src/ledger/Accounts.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as Journal from "../../src/ledger/Journal.ts";
import * as JournalRepository from "../../src/ledger/JournalRepository.ts";
import * as Journals from "../../src/ledger/Journals.ts";
import { money } from "../catalogue/fixtures.ts";
import * as Sales from "../sales/fixtures.ts";

export { AUD, day, decimal, money } from "../catalogue/fixtures.ts";
export { amountOf, asLee, refusalOf } from "../sales/fixtures.ts";

const catalogues = [Accounts.actions, Journals.actions, Balances.actions];

const { eq, isType } = Auth.Policy;

/** Ana does everything; Lee does nothing. */
const policies = Arr.map(catalogues, ({ entityType }) =>
  Auth.Policy.permit({
    id: `ana-manages-${entityType}`,
    principal: eq(Auth.Entity.ref("User", "ana")),
    resource: isType(entityType),
  }),
);

const model = Authorization.model({ principals: ["User"], catalogues });

/** Where a suite keeps its data. */
export type Stores =
  | AccountRepository.AccountRepository
  | JournalRepository.JournalRepository
  | Company.CompanyRepository
  | NumberSequence.NumberSequences
  | NumberSequence.SequenceDefinitions
  | Outbox.Outbox
  | UnitOfWork.UnitOfWork;

/** The ledger services over `stores`, with everything beneath them exposed. */
export const servicesOver = <E>(stores: Layer.Layer<Stores, E>) =>
  Layer.mergeAll(Accounts.layer, Journals.layer, Balances.layer).pipe(
    Layer.provideMerge(Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model }))),
    Layer.provide(ExchangeRate.layer(Sales.rates)),
    Layer.provideMerge(EventRecorder.layer),
    Layer.provideMerge(stores),
    Layer.provideMerge(Id.layerSequential),
  );

/** What {@link servicesOver} gives. */
export type Services = Layer.Success<ReturnType<typeof servicesOver>>;

/** Everything in memory. */
export const storesMemory = Layer.mergeAll(
  AccountRepository.layerMemory,
  JournalRepository.layerMemory,
  NumberSequence.layerMemory,
  Outbox.layerMemory,
).pipe(Layer.provideMerge(Layer.merge(Company.layerMemory, UnitOfWork.layerMemory)));

/** Runs a case as Ana, for a new company that numbers its journals. */
export const inCompany = Sales.inCompanyWith([["J", Journal.documentType]]);

/** Adds an account whose name is its code. */
export const newAccount = Effect.fnUntraced(function* (
  code: string,
  kind: Account.Kind,
  input: Partial<Account.CreateInput> = {},
) {
  const accounts = yield* Accounts.Accounts;
  return yield* accounts.create({ code, name: code, kind, ...input });
});

/** A bank account, what is sold, what is spent, and what customers owe, which a module keeps. */
export const newChart = Effect.fnUntraced(function* () {
  return {
    bank: yield* newAccount("100", "asset"),
    receivable: yield* newAccount("110", "asset", { isControl: true }),
    sales: yield* newAccount("200", "income"),
    rent: yield* newAccount("300", "expense"),
  };
});

type Amounts = readonly [debit: Account.Account, credit: Account.Account, amount: string];

/** Lines that debit one account and credit another. */
export const between = (...[debit, credit, amount]: Amounts): ReadonlyArray<Journal.LineInput> => [
  { accountId: debit.id, side: "debit", amount: money(amount) },
  { accountId: credit.id, side: "credit", amount: money(amount) },
];

/** Writes and posts a journal. */
export const posted = Effect.fnUntraced(function* (
  date: Journal.Journal["date"],
  lines: ReadonlyArray<Journal.LineInput>,
) {
  const journals = yield* Journals.Journals;
  const { id } = yield* journals.create({ date, description: "By hand", lines });
  return yield* journals.post(id);
});

/** The trial balance as at a day: each account's code, and what it has, less than zero for a credit. */
export const balancesAt = Effect.fnUntraced(function* (asAt: Journal.Journal["date"]) {
  const balances = yield* Balances.Balances;
  const { rows, debit, credit } = yield* balances.trialBalance({
    companyId: yield* Tenancy.currentCompany,
    asAt,
  });
  if (!BigDecimal.equals(debit.amount, credit.amount)) {
    return yield* Effect.die("The two sides of the trial balance are not equal");
  }
  return Arr.map(
    rows,
    (row) =>
      `${row.code} ${BigDecimal.format(BigDecimal.subtract(row.debit.amount, row.credit.amount))}`,
  );
});

/** Runs an effect twice at once, in real time: a command waits a little before it runs again. */
export const atOnce = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  TestClock.withLive(
    Effect.all([Effect.exit(self), Effect.exit(self)], { concurrency: "unbounded" }),
  );
