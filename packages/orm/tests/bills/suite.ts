import { layer } from "@effect/vitest";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as BillEvent from "@thomasfosterau/effect-biz/bills/BillEvent";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import * as BillSettings from "@thomasfosterau/effect-biz/bills/BillSettings";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PaymentTermService from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import type * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
import * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
import * as ReturnedGoods from "@thomasfosterau/effect-biz/purchasing/ReturnedGoods";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Sales from "../sales/fixtures.ts";
import * as LookUp from "../../src/LookUp.ts";
import * as BillsSubscriber from "../../src/bills/BillsSubscriber.ts";
import * as BillStorage from "../../src/bills/Bills.ts";
import * as Internal from "../../src/bills/internal/bills.ts";
import { BillStore } from "../../src/bills/internal/stores.ts";
import * as PaymentTerms from "../../src/payment-terms/PaymentTerms.ts";
import * as Purchasing from "../../src/purchasing/Purchasing.ts";
import * as Tax from "../../src/tax/Tax.ts";
import type { On } from "../databases.ts";
import {
  amountOf,
  at,
  as,
  boApproves,
  day,
  documents,
  handleAll,
  hoursOf,
  money,
  newSupplier,
  percent,
  refusalOf,
  rule,
  sentOrder,
  servicesWith,
  show,
  takeEvents,
} from "../purchasing/fixtures.ts";
import { storesIn } from "../purchasing/sql.ts";

const USD = Currency.make("USD");

const servicesOn = <E>(database: On<E>["database"]) =>
  Layer.merge(BillStorage.layer, Purchasing.layerReturns).pipe(
    Layer.provide(ReturnedGoods.layerUntracked),
    Layer.provideMerge(
      Taxes.layer.pipe(Layer.provideMerge(Layer.merge(Tax.layer, PaymentTerms.layer))),
    ),
    Layer.provide(
      Layer.effectDiscard(
        Effect.orDie(
          Migrator.run([Foundation.module, BillStorage.module, Tax.module, PaymentTerms.module]),
        ),
      ),
    ),
    Layer.provideMerge(
      servicesWith(
        storesIn(database),
        [
          Bills.actions,
          BillSettings.actions,
          TaxCodes.actions,
          TaxSettings.actions,
          PaymentTermService.actions,
        ],
        LookUp.policies([BillStorage.lookUp]),
      ),
    ),
  );

const inCompany = Sales.inCompanyWith([...documents, ["B", Bill.documentType]]);

const payment = (self: Bill.Bill) =>
  Array.map(self.schedule.instalments, ({ dueOn, amount }) => `${dueOn} ${show(amount)}`);

/** Ten per cent on everything bought, terms of 30 days, and Bo for what comes to 1000 dollars, unless told otherwise. */
const newBooks = Effect.fnUntraced(function* (from = "1000") {
  const { id } = yield* TaxCodes.TaxCodes.use((codes) =>
    codes.create({
      code: "GST-PAID",
      name: "GST on purchases",
      use: "purchases",
      kind: "taxable",
      rates: [{ from: day("2000-07-01"), percentage: percent("10") }],
    }),
  );
  yield* TaxSettings.TaxSettings.use((settings) =>
    settings.configure({ rules: [{ use: "purchases", taxCodeId: id }] }),
  );
  yield* PaymentTermService.PaymentTerms.use((terms) =>
    terms.create({
      code: "NET30",
      name: "30 days",
      instalments: [{ parts: 1, due: { _tag: "Days", days: 30 } }],
    }),
  );
  yield* boApproves(Bill.ENTITY, from);
  yield* boApproves("PurchaseOrder", "1000000");
  return yield* newSupplier("Clay Pty Ltd", { paymentTerms: "NET30" });
});

/** A bill for some hours of work at 95 dollars. */
const billOf = (
  supplierId: Party.PartyId,
  supplierNumber: string,
  input: Partial<Bill.CreateInput> = {},
): Bill.CreateInput => ({
  supplierId,
  supplierNumber,
  date: day("2026-07-10"),
  lines: [hoursOf("2")],
  ...input,
});

const linkTo = (
  { id: orderId }: PurchaseOrder.PurchaseOrder,
  { id: lineId }: PurchaseOrder.OrderLine,
  part: Bill.Part = "goods",
): Bill.OrderLink => ({ orderId, lineId, part });

/** So much of an order's line has arrived. */
const receive = (order: PurchaseOrder.PurchaseOrder, amount: string, reference: string) =>
  Receiving.Receiving.use((receiving) =>
    receiving.receive(order.id, {
      reference,
      lines: [{ lineId: at(order, 0).id, quantity: hoursOf(amount).quantity }],
    }),
  );

const recorded = Effect.flatMap(BillsSubscriber.recordOrders, handleAll);

const billedOf = (order: PurchaseOrder.PurchaseOrder) =>
  PurchaseOrders.PurchaseOrders.use((orders) =>
    Effect.map(orders.get(order.id), (each) => BigDecimal.format(at(each, 0).billed)),
  );

const reasonsOf = ({ mismatches }: Bill.Bill) =>
  Option.map(
    mismatches,
    Array.map(({ reason }) => reason),
  );

/** Every rule of stored bills, on one database. */
export const billsSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`bills, ${name}`, (it) => {
    it.effect("enters a bill in another currency, with its tax and when it is due", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bills = yield* Bills.Bills;
        const entered = yield* bills.create(
          billOf(supplierId, "INV-7", {
            currency: USD,
            lines: [{ ...hoursOf("3"), unitPrice: money("33.33", USD) }],
          }),
        );
        expect(entered).toMatchObject({ number: "B-0001", status: "draft", kind: "bill" });
        expect(Array.map([entered.tax.net, entered.tax.tax, entered.total], show)).toEqual([
          "99.99 USD",
          "10 USD",
          "109.99 USD",
        ]);
        const { net, tax, gross, rate } = entered.base;
        expect([...Array.map([net, tax, gross], show), rate.source]).toEqual([
          "149.99 AUD",
          "15 AUD",
          "164.99 AUD",
          "RBA",
        ]);
        expect(payment(entered)).toEqual(["2026-08-09 109.99 USD"]);

        // Without terms, and with other lines, it is to be paid on its own day.
        const changed = yield* bills.update(entered.id, {
          paymentTerms: Option.none(),
          isTaxInclusive: true,
          lines: [{ ...hoursOf("1"), unitPrice: money("110", USD) }],
        });
        expect(payment(changed)).toEqual(["2026-07-10 110 USD"]);
        expect(show(changed.tax.net)).toBe("100 USD");
        expect(Equal.equals(yield* bills.get(entered.id), changed)).toBe(true);
        expect(yield* refusalOf(bills.update(entered.id, {}, entered.audit.version))).toBe(
          "ConcurrencyConflict",
        );
      }).pipe(inCompany),
    );

    it.effect("refuses a bill that is there already, unless that one was voided", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const other = yield* newSupplier("Kiln Pty Ltd");
        const bills = yield* Bills.Bills;
        const { id } = yield* bills.create(billOf(supplierId, "INV 7"));
        expect(yield* refusalOf(bills.create(billOf(supplierId, "inv7")))).toBe("AlreadyExists");

        yield* bills.create(billOf(other, "INV 7"));
        yield* bills.create(billOf(supplierId, "INV 7", { kind: "credit" }));
        const next = yield* bills.create(billOf(supplierId, "INV 8"));
        expect(yield* refusalOf(bills.update(next.id, { supplierNumber: "Inv 7" }))).toBe(
          "AlreadyExists",
        );

        yield* bills.void(id, "Entered for the wrong month");
        const again = yield* bills.create(billOf(supplierId, "INV 7"));
        expect(yield* refusalOf(bills.update(again.id, { supplierNumber: "INV-7" }))).toBe(
          "Accepted",
        );
      }).pipe(inCompany),
    );

    it.effect("says which bills are disputed, until that ends or they are voided", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bills = yield* Bills.Bills;
        const approve = (number: string) =>
          Effect.flatMap(bills.create(billOf(supplierId, number)), ({ id }) => bills.submit(id));
        const one = yield* approve("INV-1");
        const two = yield* approve("INV-2");
        const draft = yield* bills.create(billOf(supplierId, "INV-3"));
        expect([one.status, two.status]).toEqual(["approved", "approved"]);
        const numbers = (isDisputed: boolean) =>
          Effect.map(
            bills.find({ isDisputed, sort: [{ field: "number", direction: "asc" }] }),
            ({ items }) => Array.map(items, ({ supplierNumber }) => supplierNumber),
          );

        expect(yield* refusalOf(bills.dispute(draft.id, "Too early"))).toBe("InvalidTransition");
        expect(yield* refusalOf(bills.endDispute(one.id))).toBe("InvalidTransition");
        const disputed = yield* bills.dispute(one.id, "Two hours were worked, not three");
        yield* bills.dispute(two.id, "Never asked for");
        expect(disputed.status).toBe("approved");
        expect(Option.flatMap(disputed.disputed, ({ reason }) => reason)).toEqual(
          Option.some("Two hours were worked, not three"),
        );
        expect(yield* refusalOf(bills.dispute(one.id, "Again"))).toBe("InvalidTransition");
        expect(yield* numbers(true)).toEqual(["INV-1", "INV-2"]);

        yield* bills.endDispute(one.id);
        yield* bills.void(two.id);
        expect(yield* numbers(true)).toEqual([]);
        expect(yield* numbers(false)).toEqual(["INV-1", "INV-2", "INV-3"]);
        const told = yield* takeEvents({
          disputed: BillEvent.Disputed,
          ended: BillEvent.DisputeEnded,
        });
        expect(Array.map(told, ({ type, aggregate: { id } }) => `${type} ${id}`)).toEqual([
          `bills.bill.disputed ${one.id}`,
          `bills.bill.disputed ${two.id}`,
          `bills.bill.dispute-resolved ${one.id}`,
        ]);
      }).pipe(inCompany),
    );

    it.effect("enters a bill once, however many enter it at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bills = yield* Bills.Bills;
        const outcomes = yield* Effect.forEach(
          ["INV-7", "Inv-7", "inv-7"],
          (number) => refusalOf(bills.create(billOf(supplierId, number))),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(Array.sort(outcomes, O.String)).toEqual([
          "Accepted",
          "AlreadyExists",
          "AlreadyExists",
        ]);
      }).pipe(inCompany),
    );

    it.effect("takes what it leaves out from the order it is for", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bills = yield* Bills.Bills;
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const order = yield* sentOrder(supplierId, [
          { ...hoursOf("10"), discount: percent("10"), freight: money("20") },
        ]);
        const line = at(order, 0);
        const { quantity } = hoursOf("4");
        const entered = yield* bills.create(
          billOf(supplierId, "INV-7", {
            lines: [
              { order: linkTo(order, line), quantity },
              { order: linkTo(order, line, "freight"), quantity: hoursOf("1").quantity },
            ],
          }),
        );
        expect(
          Array.map(entered.lines, ({ description, amount }) => [description, amountOf(amount)]),
        ).toEqual([
          ["Installation", "342"],
          ["Installation", "20"],
        ]);
        yield* bills.create(billOf(supplierId, "INV-8"));
        const { items } = yield* bills.find({ orderIds: [order.id] });
        expect(Array.map(items, ({ id }) => id)).toEqual([entered.id]);

        const other = yield* newSupplier("Kiln Pty Ltd");
        const draft = yield* orders.create({ supplierId, lines: [hoursOf("1")] });
        const lines = [{ order: linkTo(order, line), quantity }] as const;
        expect(yield* refusalOf(bills.create(billOf(other, "K-1", { lines })))).toBe(
          "bills.other-supplier",
        );
        expect(
          yield* refusalOf(bills.create(billOf(supplierId, "INV-9", { lines, currency: USD }))),
        ).toBe("bills.other-currency");
        expect(
          yield* refusalOf(
            bills.create(
              billOf(supplierId, "INV-9", {
                lines: [{ order: linkTo(draft, at(draft, 0)), quantity }],
              }),
            ),
          ),
        ).toBe("bills.order-not-sent");
      }).pipe(inCompany),
    );

    it.effect("waits for the approval that the company's policy asks for", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bills = yield* Bills.Bills;
        const small = yield* bills.create(billOf(supplierId, "INV-1"));
        expect((yield* bills.submit(small.id)).status).toBe("approved");
        expect(yield* refusalOf(bills.update(small.id, { supplierNumber: "INV-9" }))).toBe(
          "InvalidTransition",
        );

        // 950 dollars before tax, and more than Bo's 1000 with it.
        const large = yield* bills.create(billOf(supplierId, "INV-2", { lines: [hoursOf("10")] }));
        const applied = Effect.flatMap(BillsSubscriber.applyDecisions, handleAll);
        yield* rule(yield* bills.submit(large.id), "reject");
        yield* applied;
        const rejected = yield* bills.get(large.id);
        expect([rejected.status, Option.map(rejected.rejected, ({ by }) => by)]).toEqual([
          "draft",
          Option.some("bo"),
        ]);

        yield* bills.submit(large.id);
        expect((yield* bills.revise(large.id)).status).toBe("draft");
        yield* rule(yield* bills.submit(large.id), "approve");
        yield* applied;
        const approved = yield* bills.get(large.id);
        expect([approved.status, Option.map(approved.approved, ({ by }) => by)]).toEqual([
          "approved",
          Option.some("bo"),
        ]);
        expect(yield* refusalOf(bills.submit(large.id).pipe(as("bo")))).toBe("Forbidden");
      }).pipe(inCompany),
    );

    it.effect("says what was charged for an order, and when that no longer counts", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bills = yield* Bills.Bills;
        const order = yield* sentOrder(supplierId, [hoursOf("3")]);
        const link = linkTo(order, at(order, 0));
        const { id } = yield* bills.create(
          billOf(supplierId, "INV-7", {
            lines: [{ order: link, quantity: hoursOf("2").quantity }, hoursOf("1")],
          }),
        );
        yield* bills.submit(id);
        yield* bills.void(id);
        const draft = yield* bills.create(billOf(supplierId, "INV-7"));
        yield* bills.void(draft.id);

        const events = yield* takeEvents({
          approved: BillEvent.Approved,
          voided: BillEvent.Voided,
        });
        const ordered = [
          {
            ...link,
            quantity: { amount: "2", unit: "HUR" },
            net: { amount: "190", currency: "AUD" },
          },
        ];
        expect(Array.map(events, ({ payload }) => payload)).toMatchObject([
          { billId: id, dueOn: "2026-08-09", ordered },
          { billId: draft.id, ordered: [], wasApproved: false },
          { billId: id, ordered, wasApproved: true },
        ]);
      }).pipe(inCompany),
    );

    it.effect("approves what was ordered and received, and asks about the rest", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks("0");
        const bills = yield* Bills.Bills;
        const receiving = yield* Receiving.Receiving;
        const order = yield* sentOrder(supplierId, [hoursOf("10")]);
        const submitted = Effect.fnUntraced(function* (
          supplierNumber: string,
          amount: string,
          input: Partial<Bill.CreateInput> = {},
        ) {
          const line = { order: linkTo(order, at(order, 0)), ...hoursOf(amount) };
          const { id } = yield* bills.create(
            billOf(supplierId, supplierNumber, { lines: [line], ...input }),
          );
          return yield* bills.submit(id);
        });

        // Two deliveries, billed in three parts that do not follow them.
        yield* receive(order, "6", "GR-1");
        const first = yield* submitted("INV-1", "4");
        expect([first.status, reasonsOf(first)]).toEqual(["approved", Option.some([])]);
        const early = yield* submitted("INV-2", "4");
        expect([early.status, reasonsOf(early)]).toEqual(["submitted", Option.some(["quantity"])]);
        yield* bills.revise(early.id);
        expect(reasonsOf(yield* bills.get(early.id))).toEqual(Option.none());
        expect((yield* submitted("INV-3", "2")).status).toBe("approved");
        yield* recorded;
        expect(yield* billedOf(order)).toBe("6");

        yield* receive(order, "4", "GR-2");
        const last = yield* submitted("INV-4", "4");
        expect(last.status).toBe("approved");
        yield* recorded;
        expect(yield* billedOf(order)).toBe("10");
        expect((yield* receiving.receivedNotBilled({})).items).toEqual([]);

        // A credit note is for Bo, and gives back what may be billed.
        const credit = yield* submitted("CR-1", "1", { kind: "credit" });
        expect([credit.status, reasonsOf(credit)]).toEqual(["submitted", Option.none()]);
        yield* rule(credit, "approve");
        yield* Effect.flatMap(BillsSubscriber.applyDecisions, handleAll);
        yield* recorded;
        expect(yield* billedOf(order)).toBe("9");
        expect((yield* submitted("INV-5", "1")).status).toBe("approved");

        // And so does voiding one that was approved.
        yield* bills.void(last.id);
        yield* recorded;
        expect(yield* billedOf(order)).toBe("6");
        expect((yield* submitted("INV-6", "4")).status).toBe("approved");
        const unordered = yield* bills.create(billOf(supplierId, "INV-7"));
        expect(reasonsOf(yield* bills.submit(unordered.id))).toEqual(Option.some(["no-order"]));
      }).pipe(inCompany),
    );

    it.effect("lets through as much as the company says, in its own currency", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bills = yield* Bills.Bills;
        const settings = yield* BillSettings.BillSettings;
        const order = yield* sentOrder(
          supplierId,
          [{ ...hoursOf("10"), unitPrice: money("95", USD) }],
          { currency: USD },
        );
        yield* receive(order, "10", "GR-1");
        const line = {
          order: linkTo(order, at(order, 0)),
          ...hoursOf("1"),
          unitPrice: money("98", USD),
        };
        const reasonsFor = Effect.fnUntraced(function* (supplierNumber: string) {
          const { id } = yield* bills.create(
            billOf(supplierId, supplierNumber, { currency: USD, lines: [line] }),
          );

          return reasonsOf(yield* bills.submit(id));
        });
        expect(yield* settings.get).toEqual(Option.none());
        expect(yield* reasonsFor("INV-1")).toEqual(Option.some(["price"]));

        // 3 US dollars too dear are 4.50 Australian ones.
        yield* settings.configure({ quantity: percent("5"), amount: Decimal.make("4.4") });
        expect(yield* reasonsFor("INV-2")).toEqual(Option.some(["price"]));
        const { tolerances } = yield* settings.configure({ amount: Decimal.make("4.5") });
        expect(tolerances.quantity).toEqual(percent("5"));
        expect(yield* reasonsFor("INV-3")).toEqual(Option.some([]));
        expect(yield* refusalOf(settings.configure({ price: percent("-1") }))).toBe(
          "ValidationError",
        );
      }).pipe(inCompany),
    );

    it.effect("approves no more than was received, however many are submitted at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks("0");
        const bills = yield* Bills.Bills;
        const order = yield* sentOrder(supplierId, [hoursOf("10")]);
        yield* receive(order, "10", "GR-1");
        const entered = yield* Effect.forEach(
          ["INV-1", "INV-2", "INV-3"],
          (number) =>
            bills.create(
              billOf(supplierId, number, {
                lines: [{ order: linkTo(order, at(order, 0)), ...hoursOf("5") }],
              }),
            ),
          { concurrency: 1 },
        );
        const statuses = yield* Effect.forEach(
          entered,
          ({ id }) => Effect.map(bills.submit(id), ({ status }) => status),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(Array.sort(statuses, O.String)).toEqual(["approved", "approved", "submitted"]);
      }).pipe(inCompany),
    );

    it.effect("matches a bill again when another was approved meanwhile", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks("0");
        const bills = yield* Bills.Bills;
        const order = yield* sentOrder(supplierId, [hoursOf("10")]);
        yield* receive(order, "10", "GR-1");
        const enter = (number: string) =>
          bills.create(
            billOf(supplierId, number, {
              lines: [{ order: linkTo(order, at(order, 0)), ...hoursOf("10") }],
            }),
          );
        const first = yield* enter("INV-1");
        const second = yield* enter("INV-2");

        // Submits the first, and stops once it was read what is billed of the order.
        const read = yield* Deferred.make<void>();
        const resumed = yield* Deferred.make<void>();
        const stopping = yield* Effect.gen(function* () {
          const { settings, ...store } = yield* BillStore;
          return yield* Effect.provideService(
            Effect.flatMap(Internal.bills, Bills.make),
            BillStore,
            {
              ...store,
              settings: {
                ...settings,
                of: (companyId) =>
                  Effect.tap(settings.of(companyId), () =>
                    Effect.andThen(Deferred.succeed(read, undefined), Deferred.await(resumed)),
                  ),
              },
            },
          );
        }).pipe(BillStore.provide);
        const submitting = yield* Effect.forkChild(TestClock.withLive(stopping.submit(first.id)));
        yield* Deferred.await(read);
        expect((yield* bills.submit(second.id)).status).toBe("approved");
        yield* Deferred.succeed(resumed, undefined);
        expect((yield* Fiber.join(submitting)).status).toBe("submitted");
      }).pipe(inCompany),
    );

    it.effect("approves a credit note for what went back, and asks about the rest", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks("0");
        const bills = yield* Bills.Bills;
        const returns = yield* PurchaseReturns.PurchaseReturns;
        const order = yield* sentOrder(supplierId, [hoursOf("10")]);
        const line = at(order, 0);
        yield* receive(order, "10", "GR-1");
        const sendBack = (amount: string, input: Partial<PurchaseReturn.CreateInput> = {}) =>
          returns
            .create({
              orderId: order.id,
              lines: [{ lineId: line.id, quantity: hoursOf(amount).quantity, reason: "broken" }],
              ...input,
            })
            .pipe(Effect.flatMap(({ id }) => returns.send(id)));
        const creditFor = (
          supplierNumber: string,
          amount: string,
          returnId: PurchaseReturn.PurchaseReturnId,
          input: Partial<Bill.CreateInput> = {},
        ) =>
          bills.create(
            billOf(supplierId, supplierNumber, {
              kind: "credit",
              returnId,
              lines: [{ order: linkTo(order, line), ...hoursOf(amount) }],
              ...input,
            }),
          );
        const statusOf = (id: PurchaseReturn.PurchaseReturnId) =>
          Effect.map(returns.get(id), ({ status }) => status);

        const { id } = yield* sendBack("3");
        const first = yield* Effect.flatMap(creditFor("CR-1", "2", id), (each) =>
          bills.submit(each.id),
        );
        expect([first.status, reasonsOf(first)]).toEqual(["approved", Option.some([])]);
        yield* recorded;
        expect(yield* statusOf(id)).toBe("sent");

        // More than is left of it, for less than it cost.
        const draft = yield* creditFor("CR-2", "2", id, {
          lines: [{ order: linkTo(order, line), ...hoursOf("2"), unitPrice: money("90") }],
        });
        const off = yield* bills.submit(draft.id);
        expect([off.status, reasonsOf(off)]).toEqual([
          "submitted",
          Option.some(["quantity", "price"]),
        ]);
        yield* bills.revise(draft.id);
        yield* bills.update(draft.id, {
          lines: [{ order: linkTo(order, line), ...hoursOf("1") }],
        });
        expect((yield* bills.submit(draft.id)).status).toBe("approved");
        yield* recorded;
        expect(yield* statusOf(id)).toBe("credited");

        const companyId = yield* Tenancy.currentCompany;
        const found = yield* bills.find({ eq: { companyId }, returnIds: [id] });
        expect(found.items).toHaveLength(2);
        yield* bills.void(first.id);
        yield* recorded;
        const open = yield* returns.get(id);
        expect([open.status, Option.map(open.credits, Array.length)]).toEqual([
          "sent",
          Option.some(1),
        ]);

        // A bill is for no return, and neither is a credit for what is replaced or is elsewhere.
        const replaced = yield* sendBack("1", { resolution: "replacement" });
        const elsewhere = yield* sentOrder(supplierId, [hoursOf("1")]);
        const wrong = [
          creditFor("CR-3", "1", replaced.id),
          creditFor("CR-3", "1", id, { kind: "bill" }),
          creditFor("CR-3", "1", id, {
            lines: [{ order: linkTo(elsewhere, at(elsewhere, 0)), ...hoursOf("1") }],
          }),
          bills.update((yield* creditFor("CR-4", "1", id)).id, {
            returnId: Option.some(replaced.id),
          }),
        ];
        expect(yield* Effect.forEach(wrong, refusalOf, { concurrency: 1 })).toEqual([
          "bills.return-replaced",
          "ValidationError",
          "NotFound",
          "bills.return-replaced",
        ]);
      }).pipe(inCompany),
    );

    it.effect("approves no more credit notes at once than went back", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks("0");
        const bills = yield* Bills.Bills;
        const returns = yield* PurchaseReturns.PurchaseReturns;
        const order = yield* sentOrder(supplierId, [hoursOf("10")]);
        const line = at(order, 0);
        yield* receive(order, "10", "GR-1");
        const { id } = yield* returns.create({
          orderId: order.id,
          lines: [{ lineId: line.id, quantity: hoursOf("4").quantity, reason: "broken" }],
        });
        yield* returns.send(id);
        const entered = yield* Effect.forEach(
          ["CR-1", "CR-2", "CR-3"],
          (number) =>
            bills.create(
              billOf(supplierId, number, {
                kind: "credit",
                returnId: id,
                lines: [{ order: linkTo(order, line), ...hoursOf("2") }],
              }),
            ),
          { concurrency: 1 },
        );
        const statuses = yield* Effect.forEach(
          entered,
          (each) => Effect.map(bills.submit(each.id), ({ status }) => status),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(Array.sort(statuses, O.String)).toEqual(["approved", "approved", "submitted"]);
      }).pipe(inCompany),
    );

    it.effect("takes a bill off an order that was cancelled since", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const bills = yield* Bills.Bills;
        const order = yield* sentOrder(supplierId, [hoursOf("2")]);
        // Paid ahead: nothing has arrived, and the policy asks for nobody.
        const { id } = yield* bills.create(
          billOf(supplierId, "INV-1", {
            lines: [{ order: linkTo(order, at(order, 0)), ...hoursOf("2") }],
          }),
        );
        expect((yield* bills.submit(id)).status).toBe("approved");
        yield* recorded;
        yield* PurchaseOrders.PurchaseOrders.use((orders) => orders.cancel(order.id, {}));
        yield* bills.void(id);
        yield* recorded;
        expect(yield* billedOf(order)).toBe("0");
      }).pipe(inCompany),
    );

    it.effect("keeps to one company, and follows a supplier that was merged", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const supplierId = yield* newBooks();
        const survivor = yield* newSupplier("Kiln Pty Ltd", { paymentTerms: "NET30" });
        const bills = yield* Bills.Bills;
        const both = yield* bills.create(billOf(supplierId, "INV-7"));
        const one = yield* bills.create(billOf(supplierId, "INV-8"));
        yield* bills.create(billOf(survivor, "INV-7"));
        yield* Parties.Parties.use((parties) => parties.merge(survivor, [supplierId]));
        yield* Effect.flatMap(BillsSubscriber.repointMerged, handleAll);

        const moved = yield* bills.get(one.id);
        expect([moved.supplierId, moved.supplier.partyId]).toEqual([survivor, survivor]);
        expect(moved.supplier.displayName).toBe(one.supplier.displayName);
        // The survivor has a bill of that number: staff are to void one of the two.
        expect((yield* bills.get(both.id)).supplierId).toBe(supplierId);

        const companyId = yield* Tenancy.currentCompany;
        const { items } = yield* bills.find({ eq: { companyId, supplierId: survivor } });
        expect(items).toHaveLength(2);
      }).pipe(inCompany),
    );
  });
