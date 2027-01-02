import { layer } from "@effect/vitest";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as LedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import type * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import { day, show } from "../../../core/tests/catalogue/fixtures.ts";
import { amountOf, asLee, newCustomer } from "../../../core/tests/sales/fixtures.ts";
import type { On } from "../databases.ts";
import {
  inCompany,
  issuedTo,
  refusalOf,
  servicesWithLedger,
  withTax,
  workFor,
} from "./fixtures.ts";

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

/** Hands what waits to the subscriber, which has one try at it. */
const post = Effect.fnUntraced(function* () {
  const dispatcher = yield* Dispatcher.make([yield* LedgerLink.postInvoices], { maxAttempts: 1 });
  return yield* dispatcher.drain;
});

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

/** How far an invoice is in the ledger, with its journals. */
const postingOf = Effect.fnUntraced(function* (id: Invoice.InvoiceId) {
  const { status, journalIds, error } = yield* Invoices.Invoices.use(({ posting }) => posting(id));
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
