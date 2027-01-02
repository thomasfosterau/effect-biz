import { layer } from "@effect/vitest";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import type * as InvoicePostings from "@thomasfosterau/effect-biz/invoicing/InvoicePostings";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as LedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import type * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { day, money, show } from "../../../core/tests/catalogue/fixtures.ts";
import { amountOf, asLee, newCustomer } from "../sales/fixtures.ts";
import type { On } from "../databases.ts";
import {
  creditedFor,
  inCompany,
  issuedTo,
  refusalOf,
  servicesWithLedger,
  withTax,
  workFor,
} from "./fixtures.ts";

const tower = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const shop = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000a2");

const USD = Currency.make("USD");

const { receivable, revenue } = LedgerLink.purposes;
const { collected } = TaxAccounts.purposes;

/** An account that is named for what it is for. */
const newAccount = (name: string, kind: Account.Kind) =>
  Accounts.Accounts.use((accounts) => accounts.create({ code: name, name, kind, isControl: true }));

/** A company that charges tax, with an account for everything that is posted. */
const newBooks = Effect.fnUntraced(function* () {
  yield* withTax();
  const owed = yield* newAccount("receivable", "asset");
  const sales = yield* newAccount("sales", "income");
  const tax = yield* newAccount("tax", "liability");
  yield* AccountMappings.AccountMappings.use((mappings) =>
    mappings.set({
      rules: [
        { purpose: receivable, accountId: owed.id },
        { purpose: revenue, accountId: sales.id },
        { purpose: collected, accountId: tax.id },
      ],
    }),
  );
  const customerId = yield* newCustomer("Buyer Pty Ltd");

  return { sales, customerId };
});

/** Hands what waits to the subscriber, which has one try at it. Two documents at once may wait for each other. */
const post = Effect.fnUntraced(function* () {
  const dispatcher = yield* Dispatcher.make([yield* LedgerLink.postInvoices], { maxAttempts: 1 });
  return yield* dispatcher.drain;
}, TestClock.withLive);

/** A journal as text: `"1970-01-01 Invoice INV-0001 | receivable 110 | sales -100 | tax -10"`. */
const written = Effect.fnUntraced(function* ({ date, description, lines }: Journal.Journal) {
  const { items: accounts } = yield* Accounts.Accounts.use(({ find }) => find({}));
  const nameOf = (id: Account.AccountId) =>
    Option.match(
      Array.findFirst(accounts, (each) => each.id === id),
      { onNone: () => id, onSome: ({ name }) => name },
    );

  return Array.join(
    [
      `${date} ${description}`,
      ...Array.map(
        lines,
        ({ accountId, side, amount }) =>
          `${nameOf(accountId)} ${side === "debit" ? "" : "-"}${amountOf(amount)}`,
      ),
    ],
    " | ",
  );
});

/** How far a document is in the ledger, with its journals. */
const described = Effect.fnUntraced(function* ({
  status,
  journalIds,
  error,
}: InvoicePostings.Posting) {
  const journals = yield* Effect.forEach(
    journalIds,
    (journalId) =>
      Effect.flatMap(
        Journals.Journals.use(({ get }) => get(journalId)),
        written,
      ),
    { concurrency: 1 },
  );

  return { status, journals, error: Option.map(error, ({ tag }) => tag) };
});

/** What is left in each account that has something in it. */
const balances = Effect.map(
  Balances.Balances.use(({ trialBalance }) => trialBalance({ asAt: day("1970-12-31") })),
  ({ rows }) =>
    Array.map(rows, ({ code, debit, credit }) => [
      code,
      BigDecimal.format(BigDecimal.subtract(debit.amount, credit.amount)),
    ]),
);

const postingOf = (id: Invoice.InvoiceId) =>
  Effect.flatMap(
    Invoices.Invoices.use(({ posting }) => posting(id)),
    described,
  );

/** Invoices that are posted to the ledger and taken back, on one database. */
export const ledgerLinkSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesWithLedger(database), { buildPerTest: true })(
    `invoices and the ledger, ${name}`,
    (it) => {
      it.effect("an invoice is posted once it is issued, and taken back once it is voided", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const invoices = yield* Invoices.Invoices;
          const periods = yield* Periods.Periods;
          const { customerId } = yield* newBooks();
          const draft = yield* invoices.create({ customerId, lines: [workFor("60")] });
          expect((yield* postingOf(draft.id)).status).toBe("none");

          // Lee may not see the ledger.
          const { id } = yield* asLee(issuedTo(customerId, [workFor("60"), workFor("40")]));
          expect((yield* asLee(invoices.posting(id))).status).toBe("waiting");
          const close = periods.close({ to: day("1970-01-31") });
          expect(yield* refusalOf(close)).toBe("ledger.postings-waiting");
          yield* post();
          const posted = "1970-01-01 Invoice INV-0001 | receivable 110 | sales -100 | tax -10";
          expect(yield* postingOf(id)).toEqual({
            status: "posted",
            journals: [posted],
            error: Option.none(),
          });

          yield* invoices.void(id, { on: day("1970-02-03") });
          expect((yield* postingOf(id)).status).toBe("waiting");
          // What is taken back in February does not keep January open.
          expect(yield* refusalOf(close)).toBe("Accepted");
          yield* post();
          expect(yield* postingOf(id)).toEqual({
            status: "posted",
            journals: [
              posted,
              "1970-02-03 Invoice INV-0001 | receivable -110 | sales 100 | tax 10",
            ],
            error: Option.none(),
          });
        }).pipe(inCompany),
      );

      it.effect("what was sold keeps the dimensions of each line, and so does its credit", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const { sales, customerId } = yield* newBooks();
          const { id } = yield* issuedTo(customerId, [
            { ...workFor("60"), dimensions: { project: tower } },
            { ...workFor("30"), dimensions: { project: shop } },
            { ...workFor("15"), dimensions: { project: tower } },
            workFor("5"),
          ]);
          yield* post();
          const soldBy = Effect.map(
            Balances.Balances.use(({ byDimension }) =>
              byDimension({ dimension: "project", from: day("1970-01-01"), to: day("1970-12-31") }),
            ),
            ({ rows }) =>
              Array.flatMap(rows, ({ accountId, valueId, debit, credit }) =>
                accountId === sales.id
                  ? [
                      [
                        Option.getOrElse(valueId, () => "none"),
                        amountOf(debit),
                        amountOf(credit),
                      ].join(" "),
                    ]
                  : [],
              ).toSorted(),
          );
          expect(yield* soldBy).toEqual([`${tower} 0 75`, `${shop} 0 30`, "none 0 5"]);
          yield* creditedFor(id);
          yield* post();
          expect(yield* soldBy).toEqual([]);
        }).pipe(inCompany),
      );

      it.effect(
        "one in another currency balances in the company's own, and agrees with it",
        (ctx) =>
          Effect.gen(function* () {
            yield* guard(ctx);
            const invoices = yield* Invoices.Invoices;
            yield* newBooks();
            const customerId = yield* newCustomer("Buyer Inc", { currency: USD });
            const { id, base } = yield* issuedTo(customerId, [
              workFor("0.3", USD),
              workFor("100.01", USD),
            ]);
            yield* post();
            const { gross, net, tax } = yield* Effect.fromOption(base);
            expect(yield* postingOf(id)).toMatchObject({
              journals: [
                `1970-01-01 Invoice INV-0001 | receivable ${amountOf(gross)} | sales -${amountOf(net)} | tax -${amountOf(tax)}`,
              ],
            });
            const { journalIds } = yield* invoices.posting(id);
            const [journal] = yield* Effect.forEach(
              journalIds,
              (journalId) => Journals.Journals.use(({ get }) => get(journalId)),
              { concurrency: 1 },
            );
            expect(
              Array.map(journal?.lines ?? [], ({ original }) =>
                Option.map(original, ({ amount }) => show(amount)),
              ),
            ).toEqual(Array.map(["110.34 USD", "100.31 USD", "10.03 USD"], Option.some));
          }).pipe(inCompany),
      );

      it.effect("what is sold goes to the account of its category", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const { customerId } = yield* newBooks();
          const crockery = yield* newAccount("crockery", "income");
          yield* AccountMappings.AccountMappings.use((mappings) =>
            mappings.set({
              rules: [
                { purpose: revenue, when: { productCategory: "crockery" }, accountId: crockery.id },
              ],
            }),
          );
          const { id } = yield* issuedTo(customerId, [
            { ...workFor("30"), accountCategory: "crockery" },
            workFor("100"),
            { ...workFor("20"), accountCategory: "crockery" },
          ]);
          yield* post();
          expect((yield* postingOf(id)).journals).toEqual([
            "1970-01-01 Invoice INV-0001 | receivable 165 | sales -100 | tax -15 | crockery -50",
          ]);
        }).pipe(inCompany),
      );

      it.effect("a customer is owed on the account of what they were when billed", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const creditNotes = yield* CreditNotes.CreditNotes;
          const profiles = yield* Profiles.Profiles;
          const companyId = yield* Tenancy.currentCompany;
          yield* newBooks();
          const related = yield* newAccount("related", "asset");
          yield* AccountMappings.AccountMappings.use((mappings) =>
            mappings.set({
              rules: [
                {
                  purpose: receivable,
                  when: { partyCategory: "related-party" },
                  accountId: related.id,
                },
              ],
            }),
          );
          const customerId = yield* newCustomer("Sister Pty Ltd", {
            accountCategory: "related-party",
          });
          const { id: invoiceId } = yield* issuedTo(customerId, [workFor("100")]);
          // What becomes of the customer since moves nothing of what they were billed.
          yield* profiles.setCustomerProfile(companyId, customerId, {});
          const { id } = yield* creditedFor(invoiceId);
          yield* post();
          expect((yield* postingOf(invoiceId)).journals).toEqual([
            "1970-01-01 Invoice INV-0001 | related 110 | sales -100 | tax -10",
          ]);
          const credited = yield* Effect.flatMap(creditNotes.posting(id), described);
          expect(credited.journals).toEqual([
            "1970-01-01 Credit note CN-0001 | sales 100 | tax 10 | related -110",
          ]);
        }).pipe(inCompany),
      );

      it.effect("nothing is issued that the ledger has no account for", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const invoices = yield* Invoices.Invoices;
          const mappings = yield* AccountMappings.AccountMappings;
          const { customerId, sales } = yield* newBooks();
          yield* mappings.remove({ rules: [{ purpose: revenue }] });
          const { id } = yield* invoices.create({ customerId, lines: [workFor("100")] });
          expect(yield* refusalOf(invoices.issue(id))).toBe("ledger.account-mapping-missing");
          yield* mappings.set({ rules: [{ purpose: revenue, accountId: sales.id }] });
          yield* Accounts.Accounts.use((accounts) => accounts.archive(sales.id));
          expect(yield* refusalOf(invoices.issue(id))).toBe("ledger.account-archived");
          yield* Accounts.Accounts.use((accounts) => accounts.restore(sales.id));
          expect((yield* invoices.issue(id)).number).toEqual(Option.some("INV-0001"));
        }).pipe(inCompany),
      );

      it.effect("one that the ledger would not take says so, until it is sent again", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const outbox = yield* Outbox.Outbox;
          const mappings = yield* AccountMappings.AccountMappings;
          const { customerId, sales } = yield* newBooks();
          const { id } = yield* issuedTo(customerId);
          yield* mappings.remove({ rules: [{ purpose: revenue }] });
          expect((yield* post()).dead).toBe(1);
          expect(yield* postingOf(id)).toEqual({
            status: "refused",
            journals: [],
            error: Option.some("BusinessRuleViolation"),
          });
          yield* mappings.set({ rules: [{ purpose: revenue, accountId: sales.id }] });
          yield* Effect.forEach(yield* outbox.deadLetters, outbox.redeliver, { concurrency: 1 });
          yield* post();
          expect((yield* postingOf(id)).status).toBe("posted");
        }).pipe(inCompany),
      );

      it.effect("a credit note is posted the other way round, and then taken back", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const creditNotes = yield* CreditNotes.CreditNotes;
          yield* newBooks();
          const customerId = yield* newCustomer("Buyer Inc", { currency: USD });
          const { id: invoiceId, lines } = yield* issuedTo(customerId, [
            workFor("0.3", USD),
            workFor("100.01", USD),
          ]);
          const [, line] = lines;
          const lineId = (yield* Effect.fromOption(Option.fromUndefinedOr(line))).id;
          const { id } = yield* creditedFor(invoiceId, [{ lineId, amount: money("50", USD) }]);
          const creditPosting = Effect.flatMap(creditNotes.posting(id), described);
          expect((yield* creditPosting).status).toBe("waiting");
          yield* post();
          const first = "1970-01-01 Credit note CN-0001 | sales 75 | tax 7.5 | receivable -82.5";
          expect(yield* creditPosting).toEqual({
            status: "posted",
            journals: [first],
            error: Option.none(),
          });
          const rest = yield* creditedFor(invoiceId);
          yield* post();
          // Nothing is left of the invoice, in any account.
          expect((yield* balances).map(([, balance]) => balance)).toEqual([]);

          yield* creditNotes.void(rest.id, { on: day("1970-02-03") });
          yield* creditNotes.void(id, { on: day("1970-02-03") });
          yield* post();
          expect((yield* creditPosting).journals).toEqual([
            first,
            "1970-02-03 Credit note CN-0001 | sales -75 | tax -7.5 | receivable 82.5",
          ]);
        }).pipe(inCompany),
      );

      it.effect("no credit note is issued that the ledger has no account for", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const creditNotes = yield* CreditNotes.CreditNotes;
          const mappings = yield* AccountMappings.AccountMappings;
          const { customerId } = yield* newBooks();
          const { id: invoiceId } = yield* issuedTo(customerId);
          yield* mappings.remove({ rules: [{ purpose: revenue }] });
          const { id } = yield* creditNotes.create({ invoiceId });
          expect(yield* refusalOf(creditNotes.issue(id))).toBe("ledger.account-mapping-missing");
          expect((yield* creditNotes.get(id)).status).toBe("draft");
          const invoice = yield* Invoices.Invoices.use(({ get }) => get(invoiceId));
          expect(Option.isNone(invoice.credited)).toBe(true);
        }).pipe(inCompany),
      );

      it.effect("one that comes to nothing has no journal, and nothing to take back", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const invoices = yield* Invoices.Invoices;
          const { customerId } = yield* newBooks();
          const { id } = yield* issuedTo(customerId, [workFor("0")]);
          yield* invoices.void(id);
          expect(yield* post()).toMatchObject({ dispatched: 2, dead: 0 });
          expect((yield* postingOf(id)).status).toBe("none");
        }).pipe(inCompany),
      );
    },
  );
