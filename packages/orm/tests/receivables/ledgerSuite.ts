import { layer } from "@effect/vitest";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as InvoiceLedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as Allocations from "@thomasfosterau/effect-biz/receivables/Allocations";
import * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as LedgerLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";
import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { day, money } from "../../../core/tests/catalogue/fixtures.ts";
import { newCustomer } from "../sales/fixtures.ts";
import * as InvoicingLink from "../../src/receivables/InvoicingLink.ts";
import type { On } from "../databases.ts";
import { issuedTo, refusalOf, withTax, workFor } from "../invoicing/fixtures.ts";
import { inCompany, received, receivableOf, servicesWithLedger } from "./fixtures.ts";

const USD = Currency.make("USD");

/** Every account that something here is posted to, by its name. */
const accounts: Readonly<
  Record<string, { readonly kind: Account.Kind; readonly rules: ReadonlyArray<Rule> }>
> = {
  receivable: { kind: "asset", rules: [{ purpose: InvoiceLedgerLink.purposes.receivable }] },
  related: {
    kind: "asset",
    rules: [
      {
        purpose: InvoiceLedgerLink.purposes.receivable,
        when: { partyCategory: "related-party" },
      },
    ],
  },
  sales: { kind: "income", rules: [{ purpose: InvoiceLedgerLink.purposes.revenue }] },
  tax: { kind: "liability", rules: [{ purpose: TaxAccounts.purposes.collected }] },
  bank: { kind: "asset", rules: [{ purpose: LedgerLink.purposes.bank }] },
  till: {
    kind: "asset",
    rules: [{ purpose: LedgerLink.purposes.bank, when: { paymentMethod: "cash" } }],
  },
  exchange: {
    kind: "income",
    rules: [
      { purpose: ExchangeAccounts.purposes.gain },
      { purpose: ExchangeAccounts.purposes.loss },
    ],
  },
};

type Rule = Omit<Parameters<AccountMappings.Service["set"]>[0]["rules"][number], "accountId">;

const newBooks = Effect.fnUntraced(function* () {
  yield* withTax();
  const rules = yield* Effect.forEach(
    Record.toEntries(accounts),
    Effect.fnUntraced(function* ([name, { kind, rules: used }]) {
      const { id: accountId } = yield* Accounts.Accounts.use((service) =>
        service.create({ code: name, name, kind, isControl: true }),
      );

      return Array.map(used, (rule) => ({ ...rule, accountId }));
    }),
    { concurrency: 1 },
  );
  yield* AccountMappings.AccountMappings.use((mappings) =>
    mappings.set({ rules: Array.flatten(rules) }),
  );
});

/** Has everything heard of: receivables, invoicing and the ledger. */
const settle = Effect.fnUntraced(function* () {
  const dispatcher = yield* Dispatcher.make(
    [
      yield* InvoicingLink.followInvoices,
      yield* InvoicingLink.tellInvoices,
      yield* InvoiceLedgerLink.postInvoices,
      yield* LedgerLink.postPayments,
    ],
    { maxAttempts: 1 },
  );
  return yield* Effect.filterOrFail(dispatcher.drain, ({ dead }) => dead === 0);
}, TestClock.withLive);

/** What is left in each account that has something in it. */
const balances = Effect.map(
  Balances.Balances.use(({ trialBalance }) => trialBalance({ asAt: day("1970-12-31") })),
  ({ rows }) =>
    Record.fromEntries(
      Array.map(rows, ({ code, debit, credit }) => [
        code,
        BigDecimal.format(BigDecimal.subtract(debit.amount, credit.amount)),
      ]),
    ),
);

/** What is open, in the base currency: what is owed less the credits. */
const open = Effect.map(
  Receivables.Receivables.use(({ find }) => find({})),
  ({ items }) =>
    BigDecimal.format(
      BigDecimal.sumAll(
        Array.map(items, ({ kind, outstandingBase: { amount } }) =>
          kind === "owed" ? amount : BigDecimal.negate(amount),
        ),
      ),
    ),
);

/** The accounts once everything is posted, and what is `open`, which the receivable account has to come to. */
const agreed = Effect.fnUntraced(function* () {
  yield* settle();
  const now = yield* balances;
  const owed = yield* open;

  return { ...now, receivable: now["receivable"] ?? "0", open: owed };
});

/** Payments that are posted to the ledger and taken back, on one database. */
export const ledgerLinkSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesWithLedger(database), { buildPerTest: true })(
    `customer payments and the ledger, ${name}`,
    (it) => {
      it.effect("the receivable account stays what is open, whatever is paid and undone", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* newBooks();
          const payments = yield* CustomerPayments.CustomerPayments;
          const allocations = yield* Allocations.Allocations;
          const customerId = yield* newCustomer("Buyer Pty Ltd");
          const invoice = yield* issuedTo(customerId);
          const nothing = { receivable: "0", open: "0" };
          const sold = { sales: "-100", tax: "-10" };
          expect(yield* agreed()).toEqual({ ...sold, receivable: "110", open: "110" });

          const part = yield* received(customerId, money("40"), {
            method: "cash",
            allocatedTo: "earliest-due",
          });
          expect(yield* agreed()).toEqual({ ...sold, receivable: "70", open: "70", till: "40" });
          const over = yield* received(customerId, money("90"), { allocatedTo: "earliest-due" });
          expect(yield* agreed()).toEqual({
            ...sold,
            receivable: "-20",
            open: "-20",
            till: "40",
            bank: "90",
          });
          const { id: creditId } = yield* receivableOf(over.id);
          yield* payments.refund({
            customerId,
            amount: money("20"),
            method: "bank-transfer",
            allocatedTo: [{ receivableId: creditId }],
          });
          expect(yield* agreed()).toEqual({ ...sold, ...nothing, till: "40", bank: "70" });

          const { items } = yield* allocations.find({
            eq: { creditId: (yield* receivableOf(part.id)).id },
          });
          yield* Effect.forEach(items, ({ id }) => allocations.undo(id), { concurrency: 1 });
          expect(yield* agreed()).toEqual({ ...sold, ...nothing, till: "40", bank: "70" });
          yield* payments.void(part.id, { on: day("1970-02-02") });
          expect(yield* agreed()).toEqual({ ...sold, receivable: "40", open: "40", bank: "70" });
          yield* Invoices.Invoices.use((invoices) => invoices.void(invoice.id));
          expect(yield* agreed()).toEqual({ receivable: "-70", open: "-70", bank: "70" });
        }).pipe(inCompany),
      );

      it.effect("a payment is taken off the account that its invoice is on", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* newBooks();
          const payments = yield* CustomerPayments.CustomerPayments;
          const profiles = yield* Profiles.Profiles;
          const companyId = yield* Tenancy.currentCompany;
          const customerId = yield* newCustomer("Sister Pty Ltd", {
            accountCategory: "related-party",
          });
          yield* issuedTo(customerId);
          yield* agreed();
          const own = yield* received(customerId, money("40"), { allocatedTo: "earliest-due" });
          const sold = { sales: "-100", tax: "-10" };
          expect(yield* agreed()).toEqual({
            ...sold,
            receivable: "0",
            related: "70",
            bank: "40",
            open: "70",
          });

          // They are sold to someone else, and pay the rest as anybody would.
          yield* profiles.setCustomerProfile(companyId, customerId, {});
          yield* payments.void(own.id);
          const rest = yield* received(customerId, money("110"));
          expect(yield* agreed()).toEqual({
            ...sold,
            receivable: "-110",
            related: "110",
            bank: "110",
            open: "0",
          });
          const allocations = yield* Allocations.Allocations;
          const owed = yield* Receivables.Receivables.use(({ find }) =>
            find({ eq: { customerId, kind: "owed" } }),
          );
          const { id: owedId } = yield* Effect.fromOption(Array.head(owed.items));
          const { id: creditId } = yield* receivableOf(rest.id);
          const { id } = yield* allocations.create({ owedId, creditId });
          const settled = { ...sold, receivable: "0", bank: "110", open: "0" };
          expect(yield* agreed()).toEqual(settled);
          yield* allocations.undo(id);
          expect(yield* agreed()).toEqual({ ...settled, receivable: "-110", related: "110" });
        }).pipe(inCompany),
      );

      it.effect("what the rate did in between is a gain or a loss, to the cent", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* newBooks();
          const payments = yield* CustomerPayments.CustomerPayments;
          const customerId = yield* newCustomer("Buyer Inc", { currency: USD });
          yield* issuedTo(customerId, [workFor("91", USD)]);
          yield* agreed();
          const gained = yield* received(customerId, money("33.33", USD), {
            base: money("51.11"),
            allocatedTo: "earliest-due",
          });
          // 33.33 USD was owed as 50.00 AUD, and came to 51.11.
          expect(yield* agreed()).toMatchObject({
            receivable: "100.15",
            open: "100.15",
            bank: "51.11",
            exchange: "-1.11",
          });
          yield* received(customerId, money("66.77", USD), {
            base: money("95.43"),
            allocatedTo: "earliest-due",
          });
          // 150.15 AUD was owed, and 146.54 came in.
          expect(yield* agreed()).toMatchObject({
            receivable: "0",
            open: "0",
            bank: "146.54",
            exchange: "3.61",
          });

          yield* payments.void(gained.id);
          expect(yield* agreed()).toMatchObject({
            receivable: "50",
            open: "50",
            bank: "95.43",
            exchange: "4.72",
          });
        }).pipe(inCompany),
      );

      it.effect("no period closes on a payment that is still to be posted in it", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* newBooks();
          const customerId = yield* newCustomer("Buyer Pty Ltd");
          yield* received(customerId, money("40"));
          const close = Periods.Periods.use((periods) => periods.close({ to: day("1970-01-31") }));
          expect(yield* refusalOf(close)).toBe("ledger.postings-waiting");
          yield* agreed();
          expect(yield* refusalOf(close)).toBe("Accepted");
        }).pipe(inCompany),
      );
    },
  );
