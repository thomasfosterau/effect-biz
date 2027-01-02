import { layer } from "@effect/vitest";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
import * as AllocationEvent from "@thomasfosterau/effect-biz/receivables/AllocationEvent";
import * as Allocations from "@thomasfosterau/effect-biz/receivables/Allocations";
import type * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as ReceivableEvent from "@thomasfosterau/effect-biz/receivables/ReceivableEvent";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { day, money, show } from "../../../core/tests/catalogue/fixtures.ts";
import { handleAll, newCustomer, takeEvents } from "../sales/fixtures.ts";
import * as ReceivablesSubscriber from "../../src/receivables/ReceivablesSubscriber.ts";
import type { On } from "../databases.ts";
import {
  creditedFor,
  inCompany,
  issuedTo,
  refusalOf,
  withTax,
  workFor,
} from "../invoicing/fixtures.ts";
import {
  ageing,
  allSaid,
  follow,
  inThirds,
  newTerms,
  receivableOf,
  said,
  servicesOn,
} from "./fixtures.ts";

const USD = Currency.make("USD");

/** The one allocation of a credit. */
const allocationOf = (creditId: Receivable.ReceivableId) =>
  Allocations.Allocations.use((allocations) =>
    allocations.find({ eq: { creditId, status: "applied" } }),
  ).pipe(Effect.flatMap(({ items }) => Effect.fromOption(Array.head(items))));

/** A credit that is there to use: of a credit note, no longer set against its own invoice. */
const looseCredit = Effect.fnUntraced(function* (
  customerId: Party.PartyId,
  lines?: Invoice.CreateInput["lines"],
) {
  const invoice = yield* issuedTo(customerId, lines);
  const note = yield* creditedFor(invoice.id);
  yield* follow;
  const credit = yield* receivableOf(note.id);
  const { id } = yield* allocationOf(credit.id);
  yield* Allocations.Allocations.use((allocations) => allocations.undo(id));

  return { invoice, note, creditId: credit.id, owedId: (yield* receivableOf(invoice.id)).id };
});

/** Every rule of stored receivables, on one database. */
export const receivablesSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`receivables, ${name}`, (it) => {
    it.effect("has one for each instalment of an invoice, once, to the cent", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        yield* newTerms;
        const customerId = yield* newCustomer("Buyer Inc", { currency: USD });
        const invoice = yield* inThirds(customerId, [workFor("100", USD)]);
        yield* follow;
        yield* follow;
        expect(Option.map(invoice.base, ({ gross }) => show(gross))).toEqual(
          Option.some("165 AUD"),
        );
        expect(yield* allSaid(customerId)).toEqual([
          "INV-0001 owed 36.67 USD (55.01 AUD), open",
          "INV-0001 owed 73.33 USD (109.99 AUD), open",
        ]);

        yield* issuedTo(customerId, [workFor("0", USD)]);
        yield* follow;
        expect(yield* allSaid(customerId)).toHaveLength(2);
      }).pipe(inCompany),
    );

    it.effect("takes a credit note off its invoice, the earliest due first, and back", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        yield* newTerms;
        const customerId = yield* newCustomer("Buyer Inc", { currency: USD });
        const invoice = yield* inThirds(customerId, [workFor("60", USD), workFor("40", USD)]);
        const lineId = yield* Effect.fromOption(
          Option.map(Array.get(invoice.lines, 0), ({ id }) => id),
        );
        const part = yield* creditedFor(invoice.id, [{ lineId }]);
        yield* follow;
        expect(yield* allSaid(customerId)).toEqual([
          "INV-0001 owed 0 USD (0 AUD), settled",
          "CN-0001 credit 0 USD (0 AUD), settled",
          "INV-0001 owed 44 USD (66 AUD), open",
        ]);
        const rest = yield* creditedFor(invoice.id);
        yield* follow;
        expect(yield* ageing({ customerId })).toEqual([]);

        yield* CreditNotes.CreditNotes.use((notes) => notes.void(part.id));
        yield* follow;
        expect(yield* allSaid(customerId)).toEqual([
          "INV-0001 owed 36.67 USD (55.01 AUD), open",
          "CN-0001 credit 0 USD (0 AUD), cancelled",
          "CN-0002 credit 0 USD (0 AUD), settled",
          "INV-0001 owed 29.33 USD (43.99 AUD), open",
        ]);
        yield* CreditNotes.CreditNotes.use((notes) => notes.void(rest.id));
        yield* Invoices.Invoices.use((invoices) => invoices.void(invoice.id));
        yield* follow;
        expect(Array.every(yield* allSaid(customerId), (each) => each.endsWith("cancelled"))).toBe(
          true,
        );
        expect(yield* ageing({})).toEqual([]);
      }).pipe(inCompany),
    );

    it.effect("owes nothing for what was voided before it was heard of", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const invoice = yield* issuedTo(customerId);
        const note = yield* creditedFor(invoice.id);
        yield* CreditNotes.CreditNotes.use((notes) => notes.void(note.id));
        yield* Invoices.Invoices.use((invoices) => invoices.void(invoice.id));
        yield* follow;
        expect(yield* allSaid(customerId)).toEqual([]);
      }).pipe(inCompany),
    );

    it.effect("uses a credit for another invoice, in parts that leave no cent", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const allocations = yield* Allocations.Allocations;
        const customerId = yield* newCustomer("Buyer Inc", { currency: USD });
        const { creditId } = yield* looseCredit(customerId, [workFor("9.1", USD)]);
        const other = yield* issuedTo(customerId, [workFor("100", USD)], {
          date: day("1970-01-03"),
        });
        yield* follow;
        yield* takeEvents({ ...ReceivableEvent, ...AllocationEvent });
        const { id: owedId } = yield* receivableOf(other.id);

        // 10.01 USD is 15.02 AUD: two parts of 5.01 and 5.00 can't each be rounded by themselves.
        const first = yield* allocations.create({
          owedId,
          creditId,
          amount: money("5.01", USD),
        });
        expect([first.on, show(first.base), show(first.creditBase)]).toEqual([
          "1970-01-03",
          "7.52 AUD",
          "7.52 AUD",
        ]);
        const second = yield* allocations.create({ owedId, creditId });
        expect([show(second.amount), show(second.creditBase)]).toEqual(["5 USD", "7.5 AUD"]);
        expect(said(yield* receivableOf(other.id))).toBe(
          "INV-0002 owed 99.99 USD (149.98 AUD), open",
        );
        yield* allocations.undo(first.id, { on: day("1970-01-09") });
        const events = yield* takeEvents({ ...ReceivableEvent, ...AllocationEvent });
        expect(Array.map(events, ({ type }) => type)).toEqual([
          "receivables.allocation.created",
          "receivables.receivable.settled",
          "receivables.allocation.created",
          "receivables.receivable.reopened",
          "receivables.allocation.undone",
        ]);
        expect(yield* refusalOf(allocations.undo(first.id))).toBe("InvalidTransition");

        // What was settled on a day stays known, and the total is the same throughout.
        const rowOn = (on: string) =>
          Effect.map(
            ageing({ asAt: day(on), bands: [30] }),
            Array.map((row) => row.join(", ")),
          );
        expect(yield* rowOn("1970-01-08")).toEqual(["0 USD, 110 USD, 0 USD, 0 USD, 110 USD"]);
        expect(yield* rowOn("1970-01-09")).toEqual(["0 USD, 115.01 USD, 0 USD, 5.01 USD, 110 USD"]);
      }).pipe(inCompany),
    );

    it.effect("refuses what the two do not have in common, or do not have left", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const allocations = yield* Allocations.Allocations;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const { creditId, owedId, invoice, note } = yield* looseCredit(customerId);
        const stranger = yield* newCustomer("Other Pty Ltd");
        const theirs = yield* issuedTo(stranger);
        const foreign = yield* Invoices.Invoices.use((invoices) =>
          Effect.flatMap(
            invoices.create({ customerId, currency: USD, lines: [workFor("100", USD)] }),
            ({ id }) => invoices.issue(id),
          ),
        );
        yield* follow;
        const against = (owed: string, input: Pick<Allocation.CreateInput, "amount" | "on"> = {}) =>
          Effect.flatMap(receivableOf(owed), ({ id }) =>
            refusalOf(allocations.create({ owedId: id, creditId, ...input })),
          );
        expect([
          yield* against(theirs.id),
          yield* against(foreign.id),
          yield* against(invoice.id, { amount: money("1", USD) }),
          yield* against(invoice.id, { amount: money("110.01") }),
          yield* against(invoice.id, { amount: money("0.001") }),
          yield* against(invoice.id, { amount: money("0") }),
          yield* against(invoice.id, { on: day("1969-12-31") }),
          yield* against(note.id),
          yield* refusalOf(allocations.create({ owedId, creditId: owedId })),
        ]).toEqual([
          "receivables.other-account",
          "receivables.other-currency",
          "receivables.other-currency",
          "receivables.over-allocated",
          "core.money-scale",
          "ValidationError",
          "receivables.allocated-early",
          "ValidationError",
          "ValidationError",
        ]);

        const made = yield* allocations.create({ owedId, creditId, on: day("1970-01-02") });
        expect(yield* against(invoice.id)).toBe("receivables.over-allocated");
        expect(yield* refusalOf(allocations.undo(made.id, { on: day("1970-01-01") }))).toBe(
          "receivables.undone-early",
        );
        expect(yield* refusalOf(allocations.undo(made.id, {}, 2))).toBe("ConcurrencyConflict");
      }).pipe(inCompany),
    );

    it.effect("settles an invoice once, however many credits are set against it at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const allocations = yield* Allocations.Allocations;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const credits = [
          (yield* looseCredit(customerId)).creditId,
          (yield* looseCredit(customerId)).creditId,
          (yield* looseCredit(customerId)).creditId,
        ];
        const invoice = yield* issuedTo(customerId);
        yield* follow;
        const { id: owedId } = yield* receivableOf(invoice.id);
        const outcomes = yield* Effect.forEach(
          credits,
          (creditId) => refusalOf(allocations.create({ owedId, creditId, amount: money("60") })),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(outcomes.toSorted()).toEqual([
          "Accepted",
          "receivables.over-allocated",
          "receivables.over-allocated",
        ]);
        expect(said(yield* receivableOf(invoice.id))).toBe("INV-0004 owed 50 AUD (50 AUD), open");
      }).pipe(inCompany),
    );

    it.effect("gives a voided invoice's payment back to the customer, and it can be used", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const allocations = yield* Allocations.Allocations;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const { creditId } = yield* looseCredit(customerId);
        const wrong = yield* issuedTo(customerId, [workFor("20")]);
        yield* follow;
        const { id: owedId } = yield* receivableOf(wrong.id);
        // It is settled on a later day than the invoice is voided on.
        yield* allocations.create({ owedId, creditId, on: day("1970-01-10") });
        yield* Invoices.Invoices.use((invoices) =>
          invoices.void(wrong.id, { on: day("1970-01-05") }),
        );
        yield* follow;
        expect(said(yield* receivableOf(wrong.id))).toBe("INV-0002 owed 0 AUD (0 AUD), cancelled");
        const totals = yield* Effect.forEach(
          ["1970-01-04", "1970-01-05", "1970-01-09", "1970-01-10"],
          (on) => ageing({ asAt: day(on), bands: [30] }),
          { concurrency: 1 },
        );
        expect(Array.map(Array.flatten(totals), (row) => row.join(", "))).toEqual([
          "0 AUD, 132 AUD, 0 AUD, 110 AUD, 22 AUD",
          "0 AUD, 110 AUD, 0 AUD, 110 AUD, 0 AUD",
          "0 AUD, 110 AUD, 0 AUD, 110 AUD, 0 AUD",
          "0 AUD, 110 AUD, 0 AUD, 110 AUD, 0 AUD",
        ]);
      }).pipe(inCompany),
    );

    it.effect("says how late what is owed was on a day, by customer and currency", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        yield* newTerms;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const other = yield* newCustomer("Buyer Inc", { currency: USD });
        yield* inThirds(customerId, [workFor("300")], { date: day("1969-10-17") });
        yield* issuedTo(other, [workFor("7", USD)], { date: day("1970-01-06") });
        yield* follow;
        expect(yield* ageing({ asAt: day("1969-10-16") })).toEqual([]);
        // 30 days late is still in the first band, and 31 is not.
        expect(yield* ageing({ asAt: day("1969-11-16") })).toEqual([
          ["220 AUD", "110 AUD", "0 AUD", "0 AUD", "0 AUD", "0 AUD", "330 AUD"],
        ]);
        expect(yield* ageing({ asAt: day("1969-11-17"), bands: [30] })).toEqual([
          ["0 AUD", "220 AUD", "110 AUD", "0 AUD", "330 AUD"],
        ]);
        expect(yield* ageing({})).toEqual(yield* ageing({ asAt: day("1970-01-01") }));
        expect(yield* ageing({ asAt: day("1970-01-06"), customerId: other, bands: [30] })).toEqual([
          ["7.7 USD", "0 USD", "0 USD", "0 USD", "7.7 USD"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("is owed by the party that took the customer's place", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const survivor = yield* newCustomer("Other Pty Ltd");
        yield* issuedTo(customerId);
        yield* follow;
        yield* issuedTo(customerId, [workFor("50")]);
        yield* Parties.Parties.use((parties) => parties.merge(survivor, [customerId]));
        yield* Effect.flatMap(ReceivablesSubscriber.repointMerged, handleAll);
        // The invoice still names the party that was merged, as nothing has moved it yet.
        yield* follow;
        expect(yield* allSaid(customerId)).toEqual([]);
        expect(yield* allSaid(survivor)).toHaveLength(2);
      }).pipe(inCompany),
    );
  });
