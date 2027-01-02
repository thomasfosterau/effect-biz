import * as LookUp from "../../src/LookUp.ts";
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as Ageing from "@thomasfosterau/effect-biz/payables/Ageing";
import type * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import * as PayableEvent from "@thomasfosterau/effect-biz/payables/PayableEvent";
import * as PayableRecorder from "@thomasfosterau/effect-biz/payables/PayableRecorder";
import * as Payables from "@thomasfosterau/effect-biz/payables/Payables";
import * as BankFiles from "@thomasfosterau/effect-biz/payables/BankFiles";
import * as PaymentBatch from "@thomasfosterau/effect-biz/payables/PaymentBatch";
import * as PaymentBatchEvent from "@thomasfosterau/effect-biz/payables/PaymentBatchEvent";
import * as PaymentBatches from "@thomasfosterau/effect-biz/payables/PaymentBatches";
import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import * as PayeeAccountEvent from "@thomasfosterau/effect-biz/payables/PayeeAccountEvent";
import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as PaymentTermService from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Inspectable from "effect/Inspectable";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Sales from "../sales/fixtures.ts";
import * as BillStorage from "../../src/bills/Bills.ts";
import * as BillsSubscriber from "../../src/bills/BillsSubscriber.ts";
import * as BillsLink from "../../src/payables/BillsLink.ts";
import * as PayableStorage from "../../src/payables/Payables.ts";
import * as PayablesSubscriber from "../../src/payables/PayablesSubscriber.ts";
import * as PurchasingLink from "../../src/payables/PurchasingLink.ts";
import * as PaymentTerms from "../../src/payment-terms/PaymentTerms.ts";
import * as Tax from "../../src/tax/Tax.ts";
import type { On } from "../databases.ts";
import {
  as,
  at,
  boApproves,
  day,
  documents,
  first,
  handleAll,
  hoursOf,
  money,
  newSupplier,
  percent,
  quantity,
  refusalOf,
  rule,
  sentOrder,
  servicesWith,
  show,
  takeEvents,
} from "../purchasing/fixtures.ts";
import { storesIn } from "../purchasing/sql.ts";

const USD = Currency.make("USD");

/** A line for each payment: to whom, into which account, how much and for what. */
const bankFiles = Layer.succeed(BankFiles.BankFiles, {
  write: (batch) => {
    const { number, payments } = Redacted.value(batch);
    return Effect.succeed({
      name: `${number}.txt`,
      mediaType: "text/plain",
      content: Redacted.make(
        Array.map(payments, ({ payee, amount, references }) =>
          [payee.holder, payee.account.value, show(amount), ...references].join("; "),
        ).join("\n"),
      ),
    });
  },
});

const servicesOn = <E>(database: On<E>["database"]) =>
  Layer.merge(BillStorage.layer, PayableStorage.layer).pipe(
    Layer.provide(bankFiles),
    Layer.provideMerge(
      Taxes.layer.pipe(Layer.provideMerge(Layer.merge(Tax.layer, PaymentTerms.layer))),
    ),
    Layer.provide(
      Layer.effectDiscard(
        Effect.orDie(
          Migrator.run([
            Foundation.module,
            BillStorage.module,
            PayableStorage.module,
            Tax.module,
            PaymentTerms.module,
          ]),
        ),
      ),
    ),
    Layer.provideMerge(
      servicesWith(
        storesIn(database),
        [
          Bills.actions,
          Payables.actions,
          PayeeAccounts.actions,
          PaymentBatches.actions,
          TaxCodes.actions,
          TaxSettings.actions,
          PaymentTermService.actions,
        ],
        [
          Auth.Policy.permit({
            id: "bo-verifies",
            principal: Auth.Policy.eq(Auth.Entity.ref("User", "bo")),
            action: Auth.Policy.eq(
              Auth.Entity.ref("Action", PayeeAccounts.actions.action("verify")),
            ),
            resource: Auth.Policy.isType(PayeeAccount.ENTITY),
          }),
          ...LookUp.policies([
            PayableStorage.lookUp,
            BillStorage.lookUp,
            BillsLink.lookUp,
            PurchasingLink.lookUp,
          ]),
        ],
      ),
    ),
  );

const inCompany = Sales.inCompanyWith([
  ...documents,
  ["B", Bill.documentType],
  ["PAY", PaymentBatch.documentType],
]);

/** No tax, and terms that ask for a third at once and the rest after 30 days. */
const newBooks = Effect.fnUntraced(function* () {
  const { id } = yield* TaxCodes.TaxCodes.use((codes) =>
    codes.create({
      code: "FREE",
      name: "No tax",
      use: "purchases",
      kind: "taxable",
      rates: [{ from: day("1960-07-01"), percentage: percent("0") }],
    }),
  );
  yield* TaxSettings.TaxSettings.use((settings) =>
    settings.configure({ rules: [{ use: "purchases", taxCodeId: id }] }),
  );
  yield* PaymentTermService.PaymentTerms.use((terms) =>
    terms.create({
      code: "THIRD",
      name: "A third at once, and the rest after 30 days",
      instalments: [
        { parts: 1, due: { _tag: "Days", days: 0 } },
        { parts: 2, due: { _tag: "Days", days: 30 } },
      ],
    }),
  );
  yield* boApproves(Bill.ENTITY, "1000000");
  return yield* newSupplier("Clay Pty Ltd");
});

/** An approved bill, or a credit note, of one sum. */
const approve = Effect.fnUntraced(function* (
  supplierId: Party.PartyId,
  supplierNumber: string,
  sum: string,
  input: Partial<Bill.CreateInput> = {},
) {
  const bills = yield* Bills.Bills;
  const { id } = yield* bills.create({
    supplierId,
    supplierNumber,
    date: day("2026-07-01"),
    lines: [
      {
        description: "Rent",
        quantity: quantity("1"),
        unitPrice: money(sum, input.currency ?? Sales.AUD),
      },
    ],
    ...input,
  });
  return yield* bills.submit(id);
});

const follow = Effect.flatMap(BillsLink.followBills, handleAll);

const owedTo = (payeeId: Party.PartyId) =>
  Effect.map(
    Payables.Payables.use((payables) =>
      payables.find({ eq: { payeeId }, sort: [{ field: "dueOn" }] }),
    ),
    ({ items }) => items,
  );

const said = ({ dueOn, kind, outstanding, base, status }: Payable.Payable) =>
  `${kind} ${show(outstanding)} (${show(base)}) by ${dueOn}, ${status}`;

const ageing = (input: Ageing.AgeingInput) =>
  Effect.map(
    Payables.Payables.use((payables) => payables.ageing(input)),
    ({ rows }) =>
      Array.map(rows, ({ notDue, overdue, total }) => [
        show(notDue),
        ...Array.map(overdue, show),
        show(total),
      ]),
  );

/** Enters an account of a payee. */
const newAccount = (
  payeeId: Party.PartyId,
  value = "XX00123456789012",
  currency: Currency.CurrencyCode = Sales.AUD,
) =>
  PayeeAccounts.PayeeAccounts.use((accounts) =>
    accounts.add({
      payeeId,
      currency,
      details: Redacted.make({
        holder: "Clay Holdings",
        account: new Identifier.Identifier({ scheme: "IBAN", value }),
      }),
    }),
  );

const decisions = Effect.flatMap(PayablesSubscriber.applyDecisions, handleAll);

/** A supplier with a verified account, and what each of some bills owes them, by the supplier's number. */
const newPayee = Effect.fnUntraced(function* (bills: Readonly<Record<string, string>>) {
  const payeeId = yield* newBooks();
  yield* boApproves(PaymentBatch.ENTITY, "500");
  const { id: accountId } = yield* newAccount(payeeId);
  yield* PayeeAccounts.PayeeAccounts.use((accounts) => accounts.verify(accountId)).pipe(as("bo"));
  const approved = yield* Effect.forEach(
    Record.toEntries(bills),
    ([supplierNumber, sum]) =>
      approve(payeeId, supplierNumber, sum, {
        kind: supplierNumber.startsWith("CR") ? "credit" : "bill",
      }),
    { concurrency: 1 },
  );
  yield* follow;

  return { payeeId, accountId, bills: approved };
});

/** Begins a batch that pays everything a payee is owed. */
const payAll = Effect.fnUntraced(function* (payeeId: Party.PartyId) {
  const owed = yield* owedTo(payeeId);
  const batches = yield* PaymentBatches.PaymentBatches;
  const payables = Array.map(
    Array.filter(owed, ({ status }) => status === "open"),
    ({ id: payableId }) => ({ payableId }),
  );
  return yield* batches.create({
    payables: Array.isReadonlyArrayNonEmpty(payables)
      ? payables
      : Array.of({ payableId: first(owed).id }),
    payOn: day("2026-07-20"),
  });
});

const statusesOf = (payeeId: Party.PartyId) =>
  Effect.map(owedTo(payeeId), (owed) =>
    Array.sort(
      Array.map(
        owed,
        ({ reference, status, outstanding }) => `${reference} ${status} ${show(outstanding)}`,
      ),
      Order.String,
    ),
  );

/** Every rule of stored payables, on one database. */
export const payablesSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`payables, ${name}`, (it) => {
    it.effect("owes each instalment of an approved bill, once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bill = yield* approve(supplierId, "INV-7", "100", {
          paymentTerms: "THIRD",
          currency: USD,
        });
        yield* follow;
        yield* follow;
        const owed = yield* owedTo(supplierId);
        // The parts come to what the bill does in each currency, to the cent.
        expect([show(bill.base.gross), ...Array.map(owed, said)]).toEqual([
          "150 AUD",
          "owed 33.33 USD (50 AUD) by 2026-07-01, open",
          "owed 66.67 USD (100 AUD) by 2026-07-31, open",
        ]);
        expect(first(owed)).toMatchObject({
          entityKind: "Bill",
          entityId: bill.id,
          number: "B-0001",
          reference: "INV-7",
        });

        yield* approve(supplierId, "INV-8", "0");
        yield* follow;
        expect(yield* owedTo(supplierId)).toHaveLength(2);
      }).pipe(inCompany),
    );

    it.effect(
      "says how late what is owed was on a day, with credits and voids as they were",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const supplierId = yield* newBooks();
          const other = yield* newSupplier("Kiln Pty Ltd");
          // Today is the first day of 1970.
          yield* approve(supplierId, "INV-1", "100", {
            paymentTerms: "THIRD",
            date: day("1969-10-17"),
          });
          yield* approve(supplierId, "CR-1", "20", { kind: "credit", date: day("1969-10-31") });
          const wrong = yield* approve(supplierId, "INV-2", "500", { date: day("1969-12-17") });
          yield* approve(other, "K-1", "7", { currency: USD, date: day("1970-01-06") });
          yield* follow;
          yield* Bills.Bills.use((bills) => bills.void(wrong.id));
          yield* follow;

          const payeeId = supplierId;
          expect(yield* ageing({ asAt: day("1969-10-16") })).toEqual([]);
          expect(yield* ageing({ asAt: day("1969-10-17") })).toEqual([
            ["100 AUD", "0 AUD", "0 AUD", "0 AUD", "0 AUD", "100 AUD"],
          ]);
          // 30 days late is still in the first band, and 31 is not.
          expect(yield* ageing({ asAt: day("1969-11-16") })).toEqual([
            ["66.67 AUD", "13.33 AUD", "0 AUD", "0 AUD", "0 AUD", "80 AUD"],
          ]);
          expect(yield* ageing({ asAt: day("1969-11-17"), bands: [30] })).toEqual([
            ["0 AUD", "46.67 AUD", "33.33 AUD", "80 AUD"],
          ]);
          // The day before it was voided, the wrong bill was still owed.
          expect(yield* ageing({ asAt: day("1969-12-31"), payeeId })).toEqual([
            ["0 AUD", "500 AUD", "66.67 AUD", "13.33 AUD", "0 AUD", "580 AUD"],
          ]);
          expect(yield* ageing({ payeeId })).toEqual(
            yield* ageing({ asAt: day("1970-01-01"), payeeId }),
          );
          expect(yield* ageing({ asAt: day("1970-01-06"), payeeId: other })).toEqual([
            ["7 USD", "0 USD", "0 USD", "0 USD", "0 USD", "7 USD"],
          ]);
        }).pipe(inCompany),
    );

    it.effect("owes nothing for a bill that was voided, whichever is heard of first", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bills = yield* Bills.Bills;
        // Dated after the day that it is voided on: it is never owed less than nothing.
        const late = yield* approve(supplierId, "INV-1", "100");
        yield* follow;
        yield* bills.void(late.id);
        const quick = yield* approve(supplierId, "INV-2", "100");
        yield* bills.void(quick.id);
        yield* follow;
        expect(Array.map(yield* owedTo(supplierId), said)).toEqual([
          "owed 0 AUD (100 AUD) by 2026-07-01, cancelled",
        ]);
        expect(yield* ageing({ asAt: day("2026-06-30") })).toEqual([]);
        expect(yield* ageing({ asAt: day("2026-07-01") })).toEqual([]);

        const events = yield* takeEvents({
          recorded: PayableEvent.Recorded,
          cancelled: PayableEvent.Cancelled,
        });
        expect(Array.map(events, ({ type }) => type)).toEqual([
          "payables.payable.recorded",
          "payables.payable.cancelled",
        ]);
      }).pipe(inCompany),
    );

    it.effect("holds one back and lets it go again, for those who may", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const payables = yield* Payables.Payables;
        const bill = yield* approve(supplierId, "INV-1", "100");
        yield* follow;
        const { id, audit } = first(yield* owedTo(supplierId));
        expect(yield* refusalOf(payables.hold(id).pipe(as("bo")))).toBe("Forbidden");
        expect(yield* refusalOf(payables.release(id))).toBe("InvalidTransition");

        const held = yield* payables.hold(id, "The goods came broken", audit.version);
        expect([held.status, Option.map(held.hold, ({ by }) => by)]).toEqual([
          "held",
          Option.some("ana"),
        ]);
        expect(yield* refusalOf(payables.release(id, audit.version))).toBe("ConcurrencyConflict");
        // What is held is owed still.
        expect(yield* ageing({ asAt: day("2026-07-01"), bands: [30] })).toEqual([
          ["100 AUD", "0 AUD", "0 AUD", "100 AUD"],
        ]);
        expect((yield* payables.release(id)).status).toBe("open");

        yield* Bills.Bills.use((bills) => bills.void(bill.id));
        yield* follow;
        expect(yield* refusalOf(payables.hold(id))).toBe("InvalidTransition");
      }).pipe(inCompany),
    );

    it.effect("holds what a disputed bill owes until that ends, whoever else holds it", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const payables = yield* Payables.Payables;
        const bills = yield* Bills.Bills;
        const bill = yield* approve(supplierId, "INV-1", "100");
        yield* bills.dispute(bill.id, "The goods came broken");
        yield* follow;
        const { id, status } = first(yield* owedTo(supplierId));
        expect(status).toBe("held");
        expect(yield* refusalOf(payables.release(id))).toBe("InvalidTransition");
        yield* payables.hold(id);
        expect((yield* payables.release(id)).status).toBe("held");

        yield* payables.hold(id);
        yield* bills.endDispute(bill.id);
        yield* follow;
        expect((yield* payables.get(id)).status).toBe("held");
        expect((yield* payables.release(id)).status).toBe("open");
        // It says so once, when the first holds it and when the last lets it go.
        const events = yield* takeEvents({
          held: PayableEvent.Held,
          released: PayableEvent.Released,
        });
        expect(Array.map(events, ({ type }) => type)).toEqual([
          "payables.payable.held",
          "payables.payable.released",
        ]);

        yield* bills.void(bill.id);
        yield* follow;
        expect((yield* payables.get(id)).status).toBe("cancelled");
      }).pipe(inCompany),
    );

    it.effect("owes what another module says it does, once, and pays it with the rest", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { payeeId } = yield* newPayee({ "INV-1": "100" });
        const recorder = yield* PayableRecorder.PayableRecorder;
        const claim: PayableRecorder.RecordInput = {
          entityKind: "ExpenseClaim",
          entityId: "EXP-12",
          payeeId,
          number: "EXP-12",
          date: day("2026-07-01"),
          instalments: [
            { amount: money("30"), dueOn: day("2026-07-08") },
            { amount: money("20"), dueOn: day("2026-07-15") },
          ],
          base: money("50"),
        };
        expect(yield* refusalOf(recorder.record(claim).pipe(as("bo")))).toBe("Forbidden");
        const wrong = { ...claim, base: money("49") };
        expect(yield* refusalOf(recorder.record(wrong))).toBe("payables.wrong-base");
        expect(yield* refusalOf(recorder.cancel(claim))).toBe("NotFound");

        const twice = yield* Effect.all([recorder.record(claim), recorder.record(claim)], {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        expect(Array.map(twice, Array.map(said))).toEqual(
          Array.makeBy(2, () => [
            "owed 30 AUD (30 AUD) by 2026-07-08, open",
            "owed 20 AUD (20 AUD) by 2026-07-15, open",
          ]),
        );
        expect(yield* owedTo(payeeId)).toHaveLength(3);
        const batches = yield* PaymentBatches.PaymentBatches;
        const batch = yield* payAll(payeeId);
        expect(show(batch.total)).toBe("150 AUD");
        yield* batches.cancel(batch.id);

        const gone = yield* recorder.cancel({ ...claim, on: day("2026-07-02") });
        expect(Array.map(gone, ({ status }) => status)).toEqual(["cancelled", "cancelled"]);
        expect(Array.map(yield* recorder.record(wrong), ({ status }) => status)).toEqual([
          "cancelled",
          "cancelled",
        ]);
      }).pipe(inCompany),
    );

    it.effect("owes it to the party that took the payee's place", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const survivor = yield* newSupplier("Kiln Pty Ltd");
        yield* approve(supplierId, "INV-1", "100");
        yield* follow;
        yield* approve(supplierId, "INV-2", "50");
        const account = yield* newAccount(supplierId);
        yield* Parties.Parties.use((parties) => parties.merge(survivor, [supplierId]));
        yield* Effect.flatMap(PayablesSubscriber.repointMerged, handleAll);
        const accounts = yield* PayeeAccounts.PayeeAccounts;
        expect((yield* accounts.get(account.id)).payeeId).toBe(survivor);
        // The bill still names the party that was merged, as nothing has moved it yet.
        yield* follow;
        expect(yield* owedTo(supplierId)).toEqual([]);
        expect(yield* ageing({ asAt: day("2026-07-01"), payeeId: survivor, bands: [30] })).toEqual([
          ["150 AUD", "0 AUD", "0 AUD", "150 AUD"],
        ]);
      }).pipe(inCompany),
    );

    it.effect(
      "pays into an account once somebody else has verified it, until it is retired",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const accounts = yield* PayeeAccounts.PayeeAccounts;
          const payeeId = yield* newSupplier("Clay Pty Ltd");
          const { id, audit } = yield* newAccount(payeeId);
          const other = yield* newAccount(payeeId, "XX00123456789999");

          const own = yield* Effect.flip(accounts.verify(id));
          expect(own).toMatchObject({ code: "payables.own-payee-account" });
          const verified = yield* accounts.verify(id, audit.version).pipe(as("bo"));
          expect([verified.status, verified.scheme, verified.ending]).toEqual([
            "verified",
            "IBAN",
            "9012",
          ]);
          expect(yield* refusalOf(accounts.verify(id).pipe(as("bo")))).toBe("InvalidTransition");
          yield* accounts.retire(other.id);
          expect(yield* refusalOf(accounts.verify(other.id).pipe(as("bo")))).toBe(
            "InvalidTransition",
          );
          expect(yield* refusalOf(accounts.retire(other.id))).toBe("InvalidTransition");

          const { items } = yield* accounts.find({ eq: { payeeId, status: "verified" } });
          expect(Array.map(items, (each) => each.id)).toEqual([id]);
        }).pipe(inCompany),
    );

    it.effect("shows an account's numbers to those who may see them, and nowhere else", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const accounts = yield* PayeeAccounts.PayeeAccounts;
        const account = yield* newAccount(yield* newSupplier("Clay Pty Ltd"));
        expect(yield* refusalOf(accounts.reveal(account.id).pipe(as("bo")))).toBe("Forbidden");
        const details = yield* accounts.reveal(account.id);
        expect(Redacted.value(details)).toMatchObject({
          holder: "Clay Holdings",
          account: { value: "XX00123456789012" },
          bank: Option.none(),
        });

        const events = yield* takeEvents({
          added: PayeeAccountEvent.Added,
          revealed: PayeeAccountEvent.Revealed,
        });
        expect(Array.map(events, ({ type }) => type)).toEqual([
          "payables.payee-account.added",
          "payables.payee-account.revealed",
        ]);
        expect(Inspectable.toStringUnknown([account, events, details])).not.toMatch(
          /Holdings|XX00123/,
        );
      }).pipe(inCompany),
    );

    it.effect(
      "pays what is owed once, and what the bank rejects or gives back is owed again",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const { payeeId } = yield* newPayee({ "INV-1": "600", "CR-1": "50" });
          const other = yield* newSupplier("Kiln Pty Ltd");
          const into = yield* newAccount(other, "XX00999999999999");
          yield* PayeeAccounts.PayeeAccounts.use((accounts) => accounts.verify(into.id)).pipe(
            as("bo"),
          );
          yield* approve(other, "K-1", "7");
          yield* follow;
          const batches = yield* PaymentBatches.PaymentBatches;
          const ids = Array.map(
            Array.sortWith(
              [...(yield* owedTo(payeeId)), ...(yield* owedTo(other))],
              ({ reference }) => reference,
              Order.String,
            ),
            ({ id: payableId }) => ({ payableId }),
          );
          const payables = Array.isReadonlyArrayNonEmpty(ids) ? ids : yield* Effect.die("nothing");
          const batch = yield* batches.create({ payables, payOn: day("2026-07-20") });
          expect([batch.number, batch.status, show(batch.total)]).toEqual([
            "PAY-0001",
            "draft",
            "557 AUD",
          ]);
          expect(yield* refusalOf(payAll(payeeId))).toBe("payables.not-payable");

          const submitted = yield* batches.submit(batch.id);
          expect(yield* refusalOf(batches.export(batch.id))).toBe("InvalidTransition");
          yield* rule(submitted, "approve");
          yield* decisions;
          const file = yield* batches.export(batch.id);
          expect(file.name).toBe("PAY-0001.txt");
          expect(Redacted.value(file.content).split("\n").toSorted()).toEqual([
            "Clay Holdings; XX00123456789012; 550 AUD; CR-1; INV-1",
            "Clay Holdings; XX00999999999999; 7 AUD; K-1",
          ]);
          // It may be asked for again, and the bank may have it by now.
          expect(Redacted.value((yield* batches.export(batch.id)).content)).toBe(
            Redacted.value(file.content),
          );
          expect(yield* refusalOf(batches.cancel(batch.id))).toBe("InvalidTransition");

          const paymentTo = (party: Party.PartyId) =>
            Effect.fromOption(Array.findFirst(batch.payments, (each) => each.payeeId === party));
          const { id: rejected } = yield* paymentTo(other);
          const done = yield* batches.confirm(batch.id, {
            rejected: [{ paymentId: rejected, reason: "Account closed" }],
          });
          expect(done.status).toBe("completed");
          expect([...(yield* statusesOf(payeeId)), ...(yield* statusesOf(other))]).toEqual([
            "CR-1 settled 0 AUD",
            "INV-1 settled 0 AUD",
            "K-1 open 7 AUD",
          ]);
          expect((yield* payAll(other)).status).toBe("draft");

          const { id: paymentId } = yield* paymentTo(payeeId);
          yield* batches.returnPayment(batch.id, { paymentId, on: day("2026-07-22") });
          expect(yield* refusalOf(batches.returnPayment(batch.id, { paymentId }))).toBe(
            "payables.payment-not-paid",
          );
          expect(yield* statusesOf(payeeId)).toEqual(["CR-1 open 50 AUD", "INV-1 open 600 AUD"]);
          // What was owed on each day stays as it was.
          expect(yield* ageing({ asAt: day("2026-07-21"), payeeId })).toEqual([]);
          expect(yield* ageing({ asAt: day("2026-07-19"), payeeId, bands: [30] })).toEqual([
            ["0 AUD", "550 AUD", "0 AUD", "550 AUD"],
          ]);
          expect(yield* ageing({ asAt: day("2026-07-22"), payeeId, bands: [30] })).toEqual([
            ["0 AUD", "550 AUD", "0 AUD", "550 AUD"],
          ]);

          const events = yield* takeEvents({
            ...PaymentBatchEvent,
            settled: PayableEvent.Settled,
            reopened: PayableEvent.Reopened,
          });
          expect(
            Array.sort(Array.dedupe(Array.map(events, ({ type }) => type)), Order.String),
          ).toEqual([
            "payables.payable.reopened",
            "payables.payable.settled",
            "payables.payment-batch.approved",
            "payables.payment-batch.completed",
            "payables.payment-batch.created",
            "payables.payment-batch.exported",
            "payables.payment-batch.payment-returned",
            "payables.payment-batch.submitted",
          ]);
          expect(Inspectable.toStringUnknown([events, file, batch])).not.toMatch(
            /Holdings|XX00|closed/,
          );
        }).pipe(inCompany),
    );

    it.effect("lets two people who pay the same thing at once pay it once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { payeeId } = yield* newPayee({ "INV-1": "100" });
        const outcomes = yield* Effect.all(
          [refusalOf(payAll(payeeId)), refusalOf(payAll(payeeId))],
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(Array.sort(outcomes, Order.String)).toEqual(["Accepted", "payables.not-payable"]);
      }).pipe(inCompany),
    );

    it.effect("gives back what a batch no longer pays", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { payeeId } = yield* newPayee({ "INV-1": "100", "INV-2": "30" });
        const batches = yield* PaymentBatches.PaymentBatches;
        const { id } = yield* payAll(payeeId);
        const one = yield* Effect.fromOption(
          Array.findFirst(yield* owedTo(payeeId), ({ reference }) => reference === "INV-1"),
        );
        const part = { payableId: one.id, amount: money("40") };
        const fewer = yield* batches.update(id, { payables: [part] });
        expect(show(fewer.total)).toBe("40 AUD");
        expect(yield* statusesOf(payeeId)).toEqual(["INV-1 paying 100 AUD", "INV-2 open 30 AUD"]);
        const later = yield* batches.update(id, { payOn: day("2026-07-21") });
        expect([later.payOn, later.payments]).toEqual(["2026-07-21", fewer.payments]);

        // Less than what Bo is asked about, so nobody is.
        expect((yield* batches.submit(id)).status).toBe("approved");
        expect(yield* refusalOf(batches.update(id, {}))).toBe("InvalidTransition");
        expect((yield* batches.revise(id)).status).toBe("draft");
        yield* batches.submit(id);
        yield* batches.export(id);
        const rate = new Rate.Rate({ value: Decimal.make("1") });
        expect(yield* refusalOf(batches.confirm(id, { rate }))).toBe("payables.rate-not-needed");
        yield* batches.confirm(id);
        expect(yield* statusesOf(payeeId)).toEqual(["INV-1 open 60 AUD", "INV-2 open 30 AUD"]);

        const rest = yield* payAll(payeeId);
        yield* batches.cancel(rest.id);
        expect(yield* statusesOf(payeeId)).toEqual(["INV-1 open 60 AUD", "INV-2 open 30 AUD"]);
      }).pipe(inCompany),
    );

    it.effect("keeps what a payment in another currency cost, beside what was owed", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { payeeId } = yield* newPayee({});
        const account = yield* newAccount(payeeId, "XX00999999999999", USD);
        yield* PayeeAccounts.PayeeAccounts.use((accounts) => accounts.verify(account.id)).pipe(
          as("bo"),
        );
        yield* approve(payeeId, "INV-1", "100", { currency: USD });
        yield* approve(payeeId, "INV-2", "20", { currency: USD });
        yield* follow;
        const batches = yield* PaymentBatches.PaymentBatches;
        const owed = yield* owedTo(payeeId);
        const payFor = (wanted: string, input?: PaymentBatch.ConfirmInput) =>
          Effect.gen(function* () {
            const { id: payableId } = yield* Effect.fromOption(
              Array.findFirst(owed, ({ reference }) => reference === wanted),
            );
            const { id } = yield* batches.create({
              payables: [{ payableId }],
              payOn: day("2026-07-20"),
            });
            yield* batches.submit(id);
            yield* batches.export(id);
            const { payments, rate } = yield* batches.confirm(id, input);
            const { base, items } = first(payments);
            const shown = Option.match({ onNone: () => "nothing", onSome: show });

            return [
              shown(base),
              shown(first(items).base),
              Option.map(rate, ({ source }) => source),
            ];
          });
        const rate = new Rate.Rate({ value: Decimal.make("1.6") });
        expect([yield* payFor("INV-1", { rate }), yield* payFor("INV-2")]).toEqual([
          ["160 AUD", "150 AUD", Option.some("manual")],
          ["30 AUD", "30 AUD", Option.some("RBA")],
        ]);
      }).pipe(inCompany),
    );

    it.effect(
      "exports nothing that is held, or that goes into an account that was retired",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const { payeeId, accountId } = yield* newPayee({ "INV-1": "100" });
          const batches = yield* PaymentBatches.PaymentBatches;
          const payables = yield* Payables.Payables;
          const { id } = yield* payAll(payeeId);
          yield* batches.submit(id);
          const { id: payableId } = first(yield* owedTo(payeeId));
          yield* payables.hold(payableId, "The goods came broken");
          expect(yield* refusalOf(batches.export(id))).toBe("payables.batch-not-payable");
          expect((yield* payables.release(payableId)).status).toBe("paying");
          yield* PayeeAccounts.PayeeAccounts.use((accounts) => accounts.retire(accountId));
          expect(yield* refusalOf(batches.export(id))).toBe("payables.batch-not-payable");
          expect(yield* refusalOf(batches.export(id).pipe(as("bo")))).toBe("Forbidden");
        }).pipe(inCompany),
    );

    it.effect("is in credit with a supplier whose bill is voided after it was paid", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { payeeId } = yield* newPayee({});
        const profiles = yield* Profiles.Profiles;
        const companyId = yield* Tenancy.currentCompany;
        yield* profiles.setSupplierProfile(companyId, payeeId, {
          accountCategory: "related-party",
        });
        const bill = yield* approve(payeeId, "INV-1", "100");
        yield* profiles.setSupplierProfile(companyId, payeeId, {});
        yield* follow;
        const batches = yield* PaymentBatches.PaymentBatches;
        const batch = yield* payAll(payeeId);
        yield* batches.submit(batch.id);
        yield* batches.export(batch.id);
        yield* batches.confirm(batch.id);
        yield* Bills.Bills.use((service) => service.void(bill.id));
        yield* follow;
        expect(yield* statusesOf(payeeId)).toEqual(["INV-1 cancelled 0 AUD", "INV-1 open 100 AUD"]);
        // Both are on the account that the bill was.
        expect(Array.map(yield* owedTo(payeeId), ({ accountCategory }) => accountCategory)).toEqual(
          Array.makeBy(2, () => Option.some("related-party")),
        );
        expect(yield* ageing({ asAt: day("2026-07-20"), bands: [30] })).toEqual([
          ["0 AUD", "-100 AUD", "0 AUD", "-100 AUD"],
        ]);
        // The money comes back after all, so nobody owes anybody.
        const { id: paymentId } = first(batch.payments);
        yield* batches.returnPayment(batch.id, { paymentId, on: day("2026-07-25") });
        expect(yield* ageing({ asAt: day("2026-07-25"), bands: [30] })).toEqual([
          ["100 AUD", "-100 AUD", "0 AUD", "0 AUD"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("tells each order how much of its bills was paid", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { payeeId } = yield* newPayee({});
        yield* boApproves("PurchaseOrder", "1000000");
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const bills = yield* Bills.Bills;
        const batches = yield* PaymentBatches.PaymentBatches;
        const newOrder = Effect.fnUntraced(function* () {
          const order = yield* sentOrder(payeeId, [hoursOf("4")]);
          const { quantity: worked } = hoursOf("4");
          yield* Receiving.Receiving.use((receiving) =>
            receiving.receive(order.id, {
              reference: "GR-1",
              lines: [{ lineId: at(order, 0).id, quantity: worked }],
            }),
          );

          return order;
        });
        const [one, two, old] = yield* Effect.all([newOrder(), newOrder(), newOrder()], {
          concurrency: 1,
        });
        const billFor = (
          number: string,
          ordered: Array.NonEmptyReadonlyArray<typeof one>,
          input: Partial<Bill.CreateInput> = {},
        ) =>
          approve(payeeId, number, "0", {
            lines: Array.map(ordered, (order) => ({
              order: { orderId: order.id, lineId: at(order, 0).id, part: "goods" as const },
              quantity: hoursOf("2").quantity,
            })),
            ...input,
          });
        const told = Effect.fnUntraced(function* () {
          yield* Effect.flatMap(BillsSubscriber.recordOrders, handleAll);
          yield* follow;
          yield* Effect.flatMap(PurchasingLink.recordPayments, handleAll);
          const found = yield* Effect.forEach([one, two, old], ({ id }) => orders.get(id), {
            concurrency: 1,
          });

          return Array.map(found, ({ paymentStatus }) =>
            Option.getOrElse(paymentStatus, () => "-"),
          );
        });
        const pay = Effect.fnUntraced(function* (payableId: Payable.PayableId) {
          const batch = yield* batches.create({
            payables: [{ payableId }],
            payOn: day("2026-07-20"),
          });
          yield* batches.submit(batch.id);
          yield* batches.export(batch.id);
          yield* batches.confirm(batch.id);

          return { batchId: batch.id, paymentId: first(batch.payments).id };
        });

        // One bill of two orders, in two instalments, and one of an order that is put away.
        const both = yield* billFor("INV-1", [one, two], { paymentTerms: "THIRD" });
        yield* billFor("INV-2", [old]);
        expect(both.status).toBe("approved");
        expect(yield* told()).toEqual(["-", "-", "-"]);
        const owed = yield* owedTo(payeeId);
        const payablesOf = (reference: string) =>
          Array.filter(owed, (each) => each.reference === reference);
        yield* orders.close(old.id);
        yield* orders.archive(old.id);
        yield* pay(first(payablesOf("INV-2")).id);
        yield* pay(first(payablesOf("INV-1")).id);
        expect(yield* told()).toEqual(["partially-paid", "partially-paid", "-"]);
        const last = yield* pay(at({ lines: payablesOf("INV-1") }, 1).id);
        expect(yield* told()).toEqual(["paid", "paid", "-"]);

        yield* billFor("INV-3", [two]);
        expect(yield* told()).toEqual(["paid", "partially-paid", "-"]);
        yield* batches.returnPayment(last.batchId, {
          paymentId: last.paymentId,
          on: day("2026-07-22"),
        });
        expect(yield* told()).toEqual(["partially-paid", "partially-paid", "-"]);
        yield* bills.void(both.id);
        expect(yield* told()).toEqual(["-", "unpaid", "-"]);
      }).pipe(inCompany),
    );
  });
