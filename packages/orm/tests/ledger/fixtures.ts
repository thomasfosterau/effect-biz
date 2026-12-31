import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as SqlAccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Ledger from "../../src/ledger/Ledger.ts";

export const decimal = Decimal.make;
export const AUD = Currency.make("AUD");
export const money = (amount: string, currency = AUD) => Money.make(decimal(amount), currency);
export const day = (text: string) => CalendarDate.CalendarDate.make(text);

/** An amount as text, without its currency. */
export const amountOf = ({ amount }: Money.Money) => BigDecimal.format(amount);

/** What a command is refused with: the rule it broke, or its error's tag. */
export const refusalOf = <A, E extends BizError.BizError, R>(call: Effect.Effect<A, E, R>) =>
  Effect.match(call, {
    onSuccess: () => "Accepted",
    onFailure: (error: BizError.BizError) => ("code" in error ? error.code : error._tag),
  });

const catalogues = [
  Accounts.actions,
  AccountMappings.actions,
  Journals.actions,
  Balances.actions,
  Periods.actions,
];

const { eq, isType } = Auth.Policy;

/** Ana does everything, Kim everything but post to a closed period; Lee does nothing. */
const policies = [
  ...Array.flatMap(catalogues, ({ entityType }) =>
    Array.map(["ana", "kim"], (user) =>
      Auth.Policy.permit({
        id: `${user}-manages-${entityType}`,
        principal: eq(Auth.Entity.ref("User", user)),
        resource: isType(entityType),
      }),
    ),
  ),
  Auth.Policy.forbid({
    id: "kim-posts-to-open-periods",
    principal: eq(Auth.Entity.ref("User", "kim")),
    action: eq(Auth.Entity.ref("Action", Periods.actions.action("post-closed"))),
  }),
];

/** What the test's module, a shop, posts to accounts for. */
export const takings = AccountMapping.Purpose.make("shop.takings");
export const wrapping = AccountMapping.Purpose.make("shop.wrapping");

const needs: ReadonlyArray<AccountMapping.Need> = [
  { module: "shop", purpose: takings, kinds: ["income"], isOptional: false },
  { module: "shop", purpose: wrapping, kinds: ["expense"], isOptional: true },
];

const model = Authorization.model({ principals: ["User"], catalogues });

/** The rates there are: 1.50 AUD to the US dollar. */
const rates = [
  new ExchangeRate.ExchangeRate({
    from: Currency.make("USD"),
    to: AUD,
    rate: new Rate.Rate({ value: decimal("1.5") }),
    on: day("1960-01-01"),
    source: "RBA",
  }),
];

/** Where a suite keeps its data. */
export type Stores =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | Company.CompanyRepository
  | NumberSequence.NumberSequences
  | NumberSequence.SequenceDefinitions
  | Outbox.Outbox
  | UnitOfWork.UnitOfWork;

/** The ledger services over `stores`, with everything beneath them exposed. */
export const servicesOver = <E>(stores: Layer.Layer<Stores, E>) =>
  SqlAccountMappings.layer.pipe(
    Layer.provideMerge(Ledger.layer),
    Layer.provideMerge(Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model }))),
    Layer.provide(
      Layer.mergeAll(
        ExchangeRate.layer(rates),
        WaitingPostings.layerNone,
        PostingNeeds.layer(needs),
      ),
    ),
    Layer.provideMerge(EventRecorder.layer),
    Layer.provideMerge(stores),
    Layer.provideMerge(Layer.merge(Id.layerSequential, Localisation.layerDefault)),
  );

/** What {@link servicesOver} gives. */
export type Services = Layer.Success<ReturnType<typeof servicesOver>>;

const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

const asIn =
  (user: string, companyId: Tenancy.CompanyId) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user)),
      Tenancy.withCompany(companyId),
      Tenancy.withTenant(tenant),
    );

/** A company that numbers its journals. */
const newCompany = Effect.fnUntraced(function* () {
  const { id } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: AUD,
    country: Company.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
  });
  yield* NumberSequence.define({
    companyId: id,
    documentType: Journal.documentType,
    pattern: NumberSequence.Pattern.make("J-{#}"),
  });

  return id;
});

/** Runs a case as Ana, for a new company. */
export const inCompany = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.flatMap(newCompany(), (id) => asIn("ana", id)(self)).pipe(
    asIn("ana", Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1")),
  );

/** Runs part of a case as Lee, who may do nothing. */
export const asLee = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Tenancy.currentCompany, (id) => asIn("lee", id)(self));

/** Runs part of a case as Kim, who may do everything but post to a closed period. */
export const asKim = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Tenancy.currentCompany, (id) => asIn("kim", id)(self));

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
  const { rows, debit, credit } = yield* balances.trialBalance({ asAt });
  if (!BigDecimal.equals(debit.amount, credit.amount)) {
    return yield* Effect.die("The two sides of the trial balance are not equal");
  }

  return Array.map(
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
