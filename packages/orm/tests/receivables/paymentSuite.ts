import { layer } from "@effect/vitest";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as InvoiceEvent from "@thomasfosterau/effect-biz/invoicing/InvoiceEvent";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";
import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
import * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { day, money, show } from "../../../core/tests/catalogue/fixtures.ts";
import { handleAll, newCustomer, takeEvents } from "../sales/fixtures.ts";
import * as ReceivablesSubscriber from "../../src/receivables/ReceivablesSubscriber.ts";
import type { On } from "../databases.ts";
import { creditedFor, issuedTo, refusalOf, withTax, workFor } from "../invoicing/fixtures.ts";
import {
  ageing,
  allSaid,
  follow,
  inCompany,
  inThirds,
  newTerms,
  received,
  receivableOf,
  said,
  servicesOn,
  tell,
} from "./fixtures.ts";

const USD = Currency.make("USD");
const key = (value: string) => CustomerPayment.ExternalKey.make(value);

const paidOn = (id: Invoice.InvoiceId) =>
  Effect.map(
    Invoices.Invoices.use((invoices) => invoices.get(id)),
    (invoice) => Option.getOrElse(invoice.paidOn, () => "unpaid"),
  );

/** What invoices said of being paid since the last call. */
const paidEvents = Effect.map(
  takeEvents({ Paid: InvoiceEvent.Paid, Unpaid: InvoiceEvent.Unpaid }),
  Array.map(({ type }) => type),
);

/** Payments and refunds, and what they do to invoices, on one database. */
export const paymentSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`customer payments, ${name}`, (it) => {
    it.effect("pays what was due first, and says that the invoice is paid, then not", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        yield* newTerms;
        const payments = yield* CustomerPayments.CustomerPayments;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const { id } = yield* inThirds(customerId, [workFor("300")]);
        yield* follow;
        const first = yield* received(customerId, money("200"), {
          date: day("1970-01-03"),
          allocatedTo: "earliest-due",
        });
        yield* tell;
        expect([first.number, yield* paidOn(id)]).toEqual(["PAY-0001", "unpaid"]);
        expect(yield* allSaid(customerId)).toEqual([
          "INV-0001 owed 0 AUD (0 AUD), settled",
          "PAY-0001 credit 0 AUD (0 AUD), settled",
          "INV-0001 owed 130 AUD (130 AUD), open",
        ]);
        const second = yield* received(customerId, money("150"), {
          date: day("1970-01-08"),
          allocatedTo: "earliest-due",
        });
        yield* tell;
        yield* tell;
        expect([yield* paidOn(id), yield* paidEvents]).toEqual([
          "1970-01-08",
          ["invoicing.invoice.paid"],
        ]);

        // The 20 over is paid back, and then the first payment bounces.
        const { id: creditId } = yield* receivableOf(second.id);
        yield* payments.refund({
          customerId,
          amount: money("20"),
          method: "bank-transfer",
          date: day("1970-01-09"),
          allocatedTo: [{ receivableId: creditId }],
        });
        expect(yield* ageing({ asAt: day("1970-01-09") })).toEqual([]);
        expect(yield* refusalOf(payments.void(first.id, { on: day("1970-01-02") }))).toBe(
          "receivables.voided-early",
        );
        const voided = yield* payments.void(first.id, { on: day("1970-01-10") });
        expect(voided.status).toBe("voided");
        expect(yield* refusalOf(payments.void(first.id))).toBe("InvalidTransition");
        yield* tell;
        expect([yield* paidOn(id), yield* paidEvents]).toEqual([
          "unpaid",
          ["invoicing.invoice.unpaid"],
        ]);
        expect(yield* ageing({ asAt: day("1970-01-10"), bands: [30] })).toEqual([
          ["90 AUD", "110 AUD", "0 AUD", "0 AUD", "200 AUD"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("is not paid by its own credit note alone, but is by a payment of the rest", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const credited = yield* issuedTo(customerId);
        yield* creditedFor(credited.id);
        const both = yield* issuedTo(customerId, [workFor("60"), workFor("40")]);
        yield* creditedFor(
          both.id,
          Array.map(Array.take(both.lines, 1), ({ id: lineId }) => ({ lineId })),
        );
        yield* follow;
        yield* received(customerId, money("44"), { allocatedTo: "earliest-due" });
        yield* tell;
        expect([yield* paidOn(credited.id), yield* paidOn(both.id)]).toEqual([
          "unpaid",
          "1970-01-01",
        ]);
      }).pipe(inCompany),
    );

    it.effect("is recorded once for an external key, however often it is heard of", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const payments = yield* CustomerPayments.CustomerPayments;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const externalKey = key("acme/1");
        const heard = yield* Effect.replicateEffect(
          received(customerId, money("10"), { externalKey }),
          4,
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(Array.dedupe(Array.map(heard, ({ id }) => id))).toHaveLength(1);
        expect(yield* allSaid(customerId)).toEqual(["PAY-0001 credit 10 AUD (10 AUD), open"]);

        const refusals = yield* Effect.forEach(
          [
            received(customerId, money("11"), { externalKey }),
            received(yield* newCustomer("Other Pty Ltd"), money("10"), { externalKey }),
            payments.refund({ customerId, amount: money("10"), method: "card", externalKey }),
            received(customerId, money("10"), { externalKey: key("acme/2") }),
          ],
          refusalOf,
          { concurrency: 1 },
        );
        expect(refusals).toEqual([
          "receivables.external-key-taken",
          "receivables.external-key-taken",
          "receivables.external-key-taken",
          "Accepted",
        ]);
      }).pipe(inCompany),
    );

    it.effect("is worth what the bank made of it, or the day's rate", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const customerId = yield* newCustomer("Buyer Inc", { currency: USD });
        const byRate = yield* received(customerId, money("100", USD));
        const byBank = yield* received(customerId, money("100", USD), { base: money("148.2") });
        expect([show(byRate.base), show(byBank.base)]).toEqual(["150 AUD", "148.2 AUD"]);
        const refusals = yield* Effect.forEach(
          [
            received(customerId, money("100", USD), { base: money("148", USD) }),
            received(customerId, money("100"), { base: money("99") }),
            received(customerId, money("100", USD), { base: money("148.201") }),
            received(customerId, money("0.001")),
            received(customerId, money("-5")),
            received(customerId, money("5", Currency.make("CHF"))),
          ],
          refusalOf,
          { concurrency: 1 },
        );
        expect(refusals).toEqual([
          "receivables.other-currency",
          "receivables.other-base",
          "core.money-scale",
          "core.money-scale",
          "ValidationError",
          "core.no-exchange-rate",
        ]);
      }).pipe(inCompany),
    );

    it.effect("records nothing when it can't be used as it was asked", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const first = yield* issuedTo(customerId);
        const second = yield* issuedTo(customerId, [workFor("20")]);
        yield* follow;
        const { id: firstId } = yield* receivableOf(first.id);
        const { id: secondId } = yield* receivableOf(second.id);
        const parts = (amount: string) => [
          { receivableId: secondId },
          { receivableId: firstId, amount: money(amount) },
        ];
        expect(
          yield* refusalOf(received(customerId, money("50"), { allocatedTo: parts("30") })),
        ).toBe("receivables.over-allocated");
        const stranger = yield* newCustomer("Other Pty Ltd");
        expect(
          yield* refusalOf(received(stranger, money("50"), { allocatedTo: parts("20") })),
        ).toBe("receivables.other-account");
        const { number, id } = yield* received(customerId, money("50"), {
          allocatedTo: parts("20"),
        });
        expect(number).toBe("PAY-0001");
        expect(
          yield* Effect.forEach(
            [first.id, second.id, id],
            (each) => Effect.map(receivableOf(each), said),
            { concurrency: 1 },
          ),
        ).toEqual([
          "INV-0001 owed 90 AUD (90 AUD), open",
          "INV-0002 owed 0 AUD (0 AUD), settled",
          "PAY-0001 credit 8 AUD (8 AUD), open",
        ]);
      }).pipe(inCompany),
    );

    it.effect("pays one invoice once, when two payments come at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const { id } = yield* issuedTo(customerId);
        yield* follow;
        yield* Effect.replicateEffect(
          received(customerId, money("110"), {
            date: day("1970-01-01"),
            allocatedTo: "earliest-due",
          }),
          2,
          { concurrency: "unbounded", discard: true },
        ).pipe(TestClock.withLive);
        expect(said(yield* receivableOf(id))).toBe("INV-0001 owed 0 AUD (0 AUD), settled");
        expect((yield* ageing({ bands: [30] })).map((row) => row.at(-1))).toEqual(["-110 AUD"]);
      }).pipe(inCompany),
    );

    it.effect("is of the party that took the customer's place", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const payments = yield* CustomerPayments.CustomerPayments;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const survivor = yield* newCustomer("Other Pty Ltd");
        const before = yield* received(customerId, money("10"));
        yield* Parties.Parties.use((parties) => parties.merge(survivor, [customerId]));
        const after = yield* received(customerId, money("20"));
        yield* Effect.flatMap(ReceivablesSubscriber.repointMerged, handleAll);
        expect([(yield* payments.get(before.id)).customerId, after.customerId]).toEqual([
          survivor,
          survivor,
        ]);
        expect(yield* allSaid(survivor)).toHaveLength(2);
      }).pipe(inCompany),
    );

    it.effect("is on the customer's statement, and in what sales may give them credit for", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        yield* newTerms;
        const payments = yield* CustomerPayments.CustomerPayments;
        const receivables = yield* Receivables.Receivables;
        const exposure = yield* CreditExposure.CreditExposure;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const other = yield* newCustomer("Other Pty Ltd");
        yield* inThirds(customerId, [workFor("300")], { date: day("1970-01-01") });
        yield* issuedTo(other);
        const wrong = yield* issuedTo(customerId, [workFor("10")], { date: day("1970-01-03") });
        yield* Invoices.Invoices.use((invoices) =>
          invoices.void(wrong.id, { on: day("1970-01-04") }),
        );
        yield* issuedTo(customerId, [workFor("20")], { date: day("1970-01-03") });
        yield* follow;
        const paid = yield* received(customerId, money("400"), {
          date: day("1970-01-04"),
          allocatedTo: "earliest-due",
        });
        yield* received(customerId, money("10", USD), { date: day("1970-01-06") });
        const statement = Effect.fnUntraced(function* (from: string, to?: string) {
          const { accounts } = yield* receivables.statement({
            customerId,
            from: day(from),
            ...(to !== undefined && { to: day(to) }),
          });

          return Array.map(accounts, ({ opening, lines, closing }) => [
            show(opening),
            ...Array.map(
              lines,
              ({ on, number, isTakenBack, balance }) =>
                `${on} ${number}${isTakenBack ? " voided" : ""}: ${show(balance)}`,
            ),
            show(closing),
          ]);
        });
        expect(yield* statement("1970-01-01", "1970-01-05")).toEqual([
          [
            "0 AUD",
            "1970-01-01 INV-0001: 330 AUD",
            "1970-01-03 INV-0004: 352 AUD",
            "1970-01-04 PAY-0001: -48 AUD",
            "-48 AUD",
          ],
        ]);
        expect(yield* statement("1970-01-04", "1970-01-31")).toEqual([
          ["352 AUD", "1970-01-04 PAY-0001: -48 AUD", "-48 AUD"],
          ["0 USD", "1970-01-06 PAY-0002: -10 USD", "-10 USD"],
        ]);
        yield* payments.void(paid.id, { on: day("1970-01-07") });
        expect(yield* statement("1970-01-07", "1970-01-31")).toEqual([
          ["-48 AUD", "1970-01-07 PAY-0001 voided: 352 AUD", "352 AUD"],
          ["-10 USD", "-10 USD"],
        ]);
        expect(yield* refusalOf(statement("1970-01-02"))).toBe("ValidationError");

        const companyId = yield* Tenancy.currentCompany;
        const owed = (id: Party.PartyId) =>
          Effect.map(
            exposure.receivable({ companyId, customerId: id, currency: Currency.make("AUD") }),
            show,
          );
        // 10 USD is 15 AUD.
        expect([yield* owed(customerId), yield* owed(other)]).toEqual(["337 AUD", "110 AUD"]);
        expect(yield* owed(yield* newCustomer("New Pty Ltd"))).toBe("0 AUD");
      }).pipe(inCompany),
    );
  });
