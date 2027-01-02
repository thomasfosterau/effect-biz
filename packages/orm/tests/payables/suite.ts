import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as Ageing from "@thomasfosterau/effect-biz/payables/Ageing";
import type * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import * as PayableEvent from "@thomasfosterau/effect-biz/payables/PayableEvent";
import * as Payables from "@thomasfosterau/effect-biz/payables/Payables";
import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import * as PayeeAccountEvent from "@thomasfosterau/effect-biz/payables/PayeeAccountEvent";
import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import * as PaymentTermService from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Inspectable from "effect/Inspectable";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { expect } from "vite-plus/test";
import * as Sales from "../../../core/tests/sales/fixtures.ts";
import * as BillStorage from "../../src/bills/Bills.ts";
import * as BillsLink from "../../src/payables/BillsLink.ts";
import * as PayableStorage from "../../src/payables/Payables.ts";
import * as PayablesSubscriber from "../../src/payables/PayablesSubscriber.ts";
import * as PaymentTerms from "../../src/payment-terms/PaymentTerms.ts";
import * as Tax from "../../src/tax/Tax.ts";
import type { On } from "../databases.ts";
import {
  as,
  boApproves,
  day,
  documents,
  first,
  handleAll,
  money,
  newSupplier,
  percent,
  quantity,
  refusalOf,
  servicesWith,
  show,
  takeEvents,
} from "../purchasing/fixtures.ts";
import { storesIn } from "../purchasing/sql.ts";

const USD = Currency.make("USD");

const servicesOn = <E>(database: On<E>["database"]) =>
  Layer.merge(BillStorage.layer, PayableStorage.layer).pipe(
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
        ],
      ),
    ),
  );

const inCompany = Sales.inCompanyWith([...documents, ["B", Bill.documentType]]);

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
const newAccount = (payeeId: Party.PartyId, value = "XX00123456789012") =>
  PayeeAccounts.PayeeAccounts.use((accounts) =>
    accounts.add({
      payeeId,
      currency: Sales.AUD,
      details: Redacted.make({
        holder: "Clay Holdings",
        account: new Identifier.Identifier({ scheme: "IBAN", value }),
      }),
    }),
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
  });
