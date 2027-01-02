/** What sales orders do, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type * as Line from "@thomasfosterau/effect-biz/sales/Line";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as QuotationEvent from "@thomasfosterau/effect-biz/sales/QuotationEvent";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesSubscriber from "../../src/sales/SalesSubscriber.ts";
import {
  amountOf,
  asLee,
  at,
  day,
  decimal,
  Host,
  handleAll,
  hoursOf,
  lineFor,
  money,
  newCustomer,
  newList,
  newOrder,
  newProduct,
  newShop,
  quantity,
  refusalOf,
  ship,
  show,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const tower = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const shop = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000a2");

/** The types of the events of orders since the last call. */
const typesOf = Effect.map(
  takeEvents(SalesOrderEvent),
  Array.map(({ type }) => type.replace("sales.order.", "")),
);

/** Registers the cases over one storage. */
export const ordersSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("Sales orders", storage, (test) => {
    test("become of an accepted quotation, with its lines and prices", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug } = yield* newShop();
        const { id } = yield* quotations.create({
          customerId,
          lines: [
            lineFor(mug, "3"),
            lineFor(mug, "1", { unitPrice: money("9"), priceReason: "Chipped" }),
            hoursOf("2"),
          ],
          discount: { off: { _tag: "Amount", amount: money("5") }, reason: "Goodwill" },
        });
        expect(yield* refusalOf(orders.createFromQuotation(id))).toBe("InvalidTransition");
        yield* quotations.send(id);
        const quotation = yield* quotations.accept(id);
        const order = yield* orders.createFromQuotation(id, { customerReference: "PO 7" });
        const soldOf = ({
          lines,
          totals,
        }: Pick<typeof order, "totals"> & {
          readonly lines: ReadonlyArray<Line.Line | SalesOrder.OrderLine>;
        }) => ({
          lines: Array.map(lines, (line) => [
            line.id,
            line.description,
            show(line.quantity),
            amountOf(line.unitPrice),
            amountOf(line.orderDiscount),
            amountOf(line.total),
          ]),
          payable: show(totals.payable),
        });
        expect(soldOf(order)).toEqual(soldOf(quotation));
        expect([order.quotationId, order.customerReference]).toEqual([
          Option.some(id),
          Option.some("PO 7"),
        ]);
        expect((yield* quotations.get(id)).orderId).toEqual(Option.some(order.id));
        expect(yield* refusalOf(orders.createFromQuotation(id))).toBe("sales.quotation-converted");
        const converted = yield* takeEvents({ Converted: QuotationEvent.Converted });
        expect(Array.map(converted, ({ payload }) => payload)).toMatchObject([
          { orderId: order.id },
        ]);
        // What was agreed on stays, whatever else is added.
        const more = yield* orders.addLine(order.id, lineFor(mug, "1"));
        expect(soldOf(more).lines.slice(0, 3)).toEqual(soldOf(quotation).lines);
        expect(amountOf(at(more, 3).total)).toBe("10");
      }));

    test("come from another system as far as they had come there, and only the rest is to do", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const invoicing = yield* Invoicing.Invoicing;
        const { owed } = yield* Host;
        const { customerId, mug, price } = yield* newShop();
        // Neither a debt nor a low price holds what was agreed on.
        yield* Ref.set(owed, "1000000");
        const box = yield* newProduct("Gift box", price("25"), {
          packs: [],
          kit: {
            components: [{ choices: [{ variantId: mug.variantId, quantity: quantity("2") }] }],
            pricing: { _tag: "Listed" },
          },
        });
        yield* typesOf;
        const input: SalesOrder.CarryOverInput = {
          customerId,
          formerNumber: "OLD-7",
          orderedOn: day("1970-01-01"),
          lines: [
            {
              variantId: mug.variantId,
              quantity: quantity("3", "DZN"),
              unitPrice: money("3.33"),
              fulfilled: decimal("2"),
              invoiced: decimal("1"),
            },
            {
              variantId: box.variantId,
              quantity: quantity("4"),
              unitPrice: money("20"),
              fulfilled: decimal("1"),
            },
            {
              description: "Installation",
              quantity: quantity("2", "HUR"),
              unitPrice: money("95"),
              taxCategory: "gst",
              fulfilled: decimal("2"),
              invoiced: decimal("2"),
            },
          ],
        };
        const order = yield* orders.carryOver(input);
        expect(order).toMatchObject({
          status: "in-fulfilment",
          isReleased: true,
          holds: [],
          formerNumber: Option.some("OLD-7"),
        });
        expect(
          Array.map(order.lines, ({ parts, total, approval }) => [
            amountOf(total),
            approval,
            ...Array.map(parts, ({ shipped, delivered, carriedOver = decimal("0") }) =>
              Array.map([shipped, delivered, carriedOver], BigDecimal.format).join("/"),
            ),
          ]),
        ).toEqual([
          ["9.99", "given", "24/24/24"],
          ["80", "not-needed", "2/2/2"],
          ["190", "not-needed", "2/2/2"],
        ]);
        // Nobody is asked to ship or to invoice what was.
        expect(yield* typesOf).toEqual(["carried-over"]);
        const stored = yield* orders.get(order.id);
        expect(stored.formerNumber).toEqual(Option.some("OLD-7"));
        expect(stored.lines[0]?.parts[0]?.carriedOver).toEqual(decimal("24"));
        const { items } = yield* orders.find({ formerNumbers: ["OLD-7"] });
        expect(Array.map(items, ({ id }) => id)).toEqual([order.id]);
        expect((yield* orders.find({ formerNumbers: ["OLD-8"] })).items).toEqual([]);

        const left = yield* invoicing.invoiceable(order.id);
        expect(
          Array.map(left, ({ quantity: each, amount }) => [
            BigDecimal.format(each),
            amountOf(amount),
          ]),
        ).toEqual([
          ["1", "3.33"],
          ["1", "20"],
        ]);
        yield* orders.recordFulfilment(order.id, [
          ship(at(order, 0), "12"),
          { ...ship(at(order, 1), "6"), variantId: mug.variantId },
        ]);
        expect((yield* orders.get(order.id)).status).toBe("fulfilled");
        expect(yield* refusalOf(orders.recordFulfilment(order.id, [ship(at(order, 0), "1")]))).toBe(
          "sales.more-than-ordered",
        );

        const again = (changes: Partial<SalesOrder.CarryOverInput>) =>
          refusalOf(orders.carryOver({ ...input, ...changes }));
        expect(
          yield* Effect.all(
            [
              again({ orderedOn: day("1970-01-02") }),
              again({ invoicing: "milestone" }),
              again({
                lines: [{ ...hoursOf("2"), unitPrice: money("1"), invoiced: decimal("3") }],
              }),
            ],
            { concurrency: 1 },
          ),
        ).toEqual(["ValidationError", "sales.milestones-not-carried", "ValidationError"]);
      }));

    test("say all that is to be reserved once confirmed", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug, price } = yield* newShop();
        const box = yield* newProduct("Gift box", price("25"), {
          packs: [],
          kit: {
            components: [{ choices: [{ variantId: mug.variantId, quantity: quantity("2") }] }],
            pricing: { _tag: "Listed" },
          },
        });
        const { id } = yield* orders.create({
          customerId,
          warehouseId: "SYD",
          lines: [
            lineFor(mug, "2", { quantity: quantity("1", "DZN") }),
            lineFor(box, "3"),
            lineFor(mug, "4", { isDropship: true }),
            hoursOf("2"),
          ],
        });
        yield* typesOf;
        const order = yield* orders.confirm(id);
        expect([order.status, order.isReleased]).toEqual(["confirmed", true]);
        const events = yield* takeEvents(SalesOrderEvent);
        expect(Array.map(events, ({ type }) => type)).toEqual([
          "sales.order.confirmed",
          "sales.order.dropship-requested",
        ]);
        const Told = Schema.Struct({
          lines: Schema.Array(
            Schema.Struct({
              kind: Schema.String,
              parts: Schema.Array(
                Schema.Struct({
                  variantId: Schema.NullOr(Schema.String),
                  quantity: Schema.Struct({ amount: Schema.String, unit: Schema.String }),
                }),
              ),
            }),
          ),
        });
        const [confirmed, dropped] = yield* Effect.forEach(
          events,
          ({ payload }) => Schema.decodeUnknownEffect(Told)(payload),
          { concurrency: 1 },
        );
        const partsOf = (told: Option.Option<typeof Told.Type>) =>
          Array.map(
            Option.match(told, { onNone: () => [], onSome: ({ lines }) => lines }),
            ({ kind, parts }) => [
              kind,
              ...Array.map(parts, (part) => [
                part.variantId === mug.variantId,
                part.quantity.amount,
                part.quantity.unit,
              ]),
            ],
          );
        expect(events[0]?.payload).toMatchObject({ warehouseId: "SYD", shouldShipComplete: false });
        expect(partsOf(Option.fromUndefinedOr(confirmed))).toEqual([
          ["goods", [true, "12", "EA"]],
          ["kit", [true, "6", "EA"]],
          ["dropship", [true, "4", "EA"]],
          ["service", [false, "2", "HUR"]],
        ]);
        expect(partsOf(Option.fromUndefinedOr(dropped))).toEqual([["dropship", [true, "4", "EA"]]]);
      }));

    test("take how they ship, are invoiced and are paid from the customer unless they say", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const customerId = yield* newCustomer("Choosy Pty Ltd", {
          shouldShipComplete: true,
          invoicing: "on-delivery",
          paymentTerms: "NET30",
          shippingMethod: "express",
        });
        const asked = yield* orders.create({ customerId });
        const told = yield* orders.create({
          customerId,
          shouldShipComplete: false,
          invoicing: "manual",
          paymentTerms: "20TH",
          shippingMethod: "pickup",
        });
        const cleared = yield* orders.update(asked.id, {
          paymentTerms: Option.none(),
          shippingMethod: Option.none(),
        });
        expect(
          Array.map(
            [asked, told, cleared],
            ({ shouldShipComplete, invoicing, paymentTerms, shippingMethod }) => [
              shouldShipComplete,
              invoicing,
              Option.getOrElse(paymentTerms, () => "none"),
              Option.getOrElse(shippingMethod, () => "none"),
            ],
          ),
        ).toEqual([
          [true, "on-delivery", "NET30", "express"],
          [false, "manual", "20TH", "pickup"],
          [true, "on-delivery", "none", "none"],
        ]);
      }));

    test("are in the customer's currency, with what they come to in the company's", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const USD = Currency.make("USD");
        const customerId = yield* newCustomer("Overseas Inc", { currency: USD });
        const list = yield* newList(USD);
        const mug = yield* newProduct("Mug", Option.some({ list, each: money("8", USD) }));
        const { totals } = yield* orders.create({ customerId, lines: [lineFor(mug, "2")] });
        expect([show(totals.payable), show(totals.basePayable)]).toEqual(["17.6 USD", "26.4 AUD"]);
      }));

    test("go on hold when the customer would owe more than they may", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { owed, approval } = yield* Host;
        const { mug } = yield* newShop();
        const customerId = yield* newCustomer("Careful Pty Ltd", { creditLimit: money("110") });
        // Ten mugs with tax is all they may owe.
        const within = yield* newOrder([lineFor(mug, "5")], customerId);
        const exactly = yield* newOrder([lineFor(mug, "5")], customerId);
        expect([within.status, exactly.status]).toEqual(["confirmed", "confirmed"]);
        yield* typesOf;
        const over = yield* newOrder([lineFor(mug, "1")], customerId);
        expect([over.status, over.isReleased]).toEqual(["on-hold", false]);
        expect(Array.map(over.holds, ({ kind }) => kind)).toEqual(["credit"]);
        expect(yield* typesOf).toEqual(["created", "held"]);
        const hold = yield* Effect.fromOption(Array.head(over.holds));
        expect(yield* refusalOf(orders.releaseHold(over.id, hold.id))).toBe(
          "sales.approval-pending",
        );
        yield* Ref.set(approval, "approved");
        const released = yield* orders.releaseHold(over.id, hold.id);
        expect(released.status).toBe("confirmed");
        // Only now is anything to be reserved.
        expect(yield* typesOf).toEqual(["confirmed"]);
        yield* orders.cancel(exactly.id);
        yield* Ref.set(owed, "44");
        expect((yield* newOrder([lineFor(mug, "1")], customerId)).status).toBe("on-hold");
        yield* Ref.set(owed, "33");
        yield* orders.cancel(within.id);
        expect((yield* newOrder([lineFor(mug, "1")], customerId)).status).toBe("confirmed");
      }));

    test("go on hold for a customer who is on hold, whatever they owe", () =>
      Effect.gen(function* () {
        const profiles = yield* Profiles.Profiles;
        const { mug } = yield* newShop();
        const customerId = yield* newCustomer("Late Pty Ltd");
        yield* profiles.placeOnCreditHold(yield* Tenancy.currentCompany, customerId);
        const { holds } = yield* newOrder([lineFor(mug)], customerId);
        expect(Array.map(holds, ({ kind }) => kind)).toEqual(["credit"]);
      }));

    test("go on hold for a price that is too low, which releasing it approves", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { approval } = yield* Host;
        const { customerId, mug } = yield* newShop();
        const cheap = lineFor(mug, "1", { unitPrice: money("5"), priceReason: "Chipped" });
        const { id, holds } = yield* newOrder([cheap], customerId);
        expect(Array.map(holds, ({ kind }) => kind)).toEqual(["pricing"]);
        yield* Ref.set(approval, "approved");
        const released = yield* orders.releaseHold(
          id,
          (yield* Effect.fromOption(Array.head(holds))).id,
        );
        expect([released.status, at(released, 0).approval]).toEqual(["confirmed", "given"]);
        // An amendment that leaves the price alone does not ask again.
        const amended = yield* orders.amend(id, {
          lines: [{ lineId: at(released, 0).id, quantity: quantity("2") }],
        });
        expect([amended.status, amountOf(amended.totals.total)]).toEqual(["confirmed", "10"]);
      }));

    test("are neither reserved nor picked while on hold", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { approval } = yield* Host;
        const { customerId, mug } = yield* newShop();
        const order = yield* newOrder([lineFor(mug, "2"), hoursOf("1")], customerId);
        const { id } = order;
        const [goods, work] = [at(order, 0), at(order, 1)];
        yield* typesOf;
        const held = yield* orders.placeHold(id, "Checking the address");
        const reserve = [{ kind: "reserved", lineId: goods.id, quantity: decimal("2") } as const];
        expect(
          yield* Effect.forEach(
            [
              orders.recordFulfilment(id, reserve),
              orders.deliver(id, [{ lineId: work.id, quantity: decimal("1") }]),
            ],
            refusalOf,
            { concurrency: 1 },
          ),
        ).toEqual(["sales.on-hold", "sales.on-hold"]);
        yield* Ref.set(approval, "approved");
        yield* orders.releaseHold(id, (yield* Effect.fromOption(Array.head(held.holds))).id);
        expect(yield* refusalOf(orders.recordFulfilment(id, reserve))).toBe("Accepted");
        expect(yield* typesOf).toEqual(["held", "released", "progressed"]);
      }));

    test("keep each line's dimensions, from the quotation to what finance is asked to invoice", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const orders = yield* SalesOrders.SalesOrders;
        const plan = { project: tower };
        const { customerId, mug } = yield* newShop();
        const quotation = yield* quotations.create({
          customerId,
          lines: [lineFor(mug, "3", { dimensions: plan }), hoursOf("2")],
        });
        const { id: lineId } = at(quotation, 1);
        yield* quotations.updateLine(quotation.id, lineId, { dimensions: { project: shop } });
        yield* quotations.send(quotation.id);
        yield* quotations.accept(quotation.id);
        const { id } = yield* orders.createFromQuotation(quotation.id, { invoicing: "on-order" });
        const order = yield* orders.confirm(id);
        // The price was agreed on, and stays so.
        const amended = yield* orders.amend(id, { lines: [{ lineId, dimensions: plan }] });
        expect(show(amended.totals.payable)).toBe(show(order.totals.payable));
        expect(Array.map(amended.amendments, ({ changes }) => changes)).toEqual([
          [
            {
              lineId: Option.some(lineId),
              field: "dimensions",
              from: Option.some(`project=${shop}`),
              to: Option.some(`project=${tower}`),
            },
          ],
        ]);

        yield* handleAll(yield* SalesSubscriber.requestInvoices);
        const requested = yield* takeEvents({ Requested: SalesOrderEvent.InvoiceRequested });
        expect(Array.map(requested, ({ payload }) => payload)).toMatchObject([
          { orderId: id, lines: [{ dimensions: plan }, { lineId, dimensions: plan }] },
        ]);
      }));

    test("are changed once confirmed, no lower than was shipped", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug, price } = yield* newShop();
        const plate = yield* newProduct("Plate", price("8"));
        const order = yield* newOrder([lineFor(mug, "5")], customerId);
        const { id } = order;
        const lineId = at(order, 0).id;
        yield* orders.recordFulfilment(id, [ship(at(order, 0), "2")]);
        yield* typesOf;
        const amended = yield* orders.amend(id, {
          reason: "They rang",
          customerReference: Option.some("PO 9"),
          lines: [{ lineId, quantity: quantity("3") }],
          add: [lineFor(plate, "1")],
        });
        expect(yield* typesOf).toEqual(["amended"]);
        expect(
          Array.map(amended.lines, (line) => [show(line.quantity), amountOf(line.total)]),
        ).toEqual([
          ["3 EA", "30"],
          ["1 EA", "8"],
        ]);
        expect(amountOf(amended.totals.payable)).toBe("41.8");
        expect(
          Array.map(amended.amendments, ({ revision, reason, changes }) => ({
            revision,
            reason: Option.getOrElse(reason, () => ""),
            changes: Array.map(changes, ({ field, from, to }) => [
              field,
              Option.getOrElse(from, () => ""),
              Option.getOrElse(to, () => ""),
            ]),
          })),
        ).toEqual([
          {
            revision: 2,
            reason: "They rang",
            changes: [
              ["customerReference", "", "PO 9"],
              ["quantity", "5 EA", "3 EA"],
              ["line", "", "1 EA Plate"],
            ],
          },
        ]);
        const refusals = yield* Effect.forEach(
          [
            orders.amend(id, { lines: [{ lineId, quantity: quantity("1") }] }),
            orders.amend(id, {
              lines: [
                { lineId, quantity: quantity("4") },
                { lineId, quantity: quantity("5") },
              ],
            }),
            orders.update(id, { customerReference: Option.none() }),
          ],
          refusalOf,
          { concurrency: 1 },
        );
        expect(refusals).toEqual([
          "sales.already-fulfilled",
          "ValidationError",
          "InvalidTransition",
        ]);
        const cheaper = [{ lineId, unitPrice: Option.some(money("9")), priceReason: "Haggled" }];
        expect(yield* refusalOf(asLee(orders.amend(id, { lines: cheaper })))).toBe("Forbidden");
        // Nothing changes when nothing is different.
        const same = yield* orders.amend(id, { lines: [{ lineId, quantity: quantity("3") }] });
        expect(same.audit.version).toBe(amended.audit.version);
      }));

    test("are checked for credit again when an amendment makes them dearer", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { mug } = yield* newShop();
        const customerId = yield* newCustomer("Careful Pty Ltd", { creditLimit: money("22") });
        const order = yield* newOrder([lineFor(mug, "2")], customerId);
        yield* typesOf;
        const lines = [{ lineId: at(order, 0).id, quantity: quantity("3") }];
        const amended = yield* orders.amend(order.id, { lines });
        expect(amended.status).toBe("on-hold");
        expect(yield* typesOf).toEqual(["amended", "held"]);
      }));

    test("are cancelled as a whole, or as far as they were not shipped", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug } = yield* newShop();
        const whole = yield* newOrder([lineFor(mug, "5")], customerId);
        const part = yield* newOrder([lineFor(mug, "5"), hoursOf("2")], customerId);
        yield* typesOf;
        const gone = yield* orders.cancel(whole.id, { reason: "Changed their mind" });
        expect([gone.status, amountOf(gone.totals.payable)]).toEqual(["cancelled", "0"]);
        expect(yield* typesOf).toEqual(["cancelled"]);
        yield* orders.recordFulfilment(part.id, [ship(at(part, 0), "2")]);
        yield* orders.cancel(part.id, {
          lines: [{ lineId: at(part, 0).id, quantity: decimal("1") }],
        });
        const refused = { lines: [{ lineId: at(part, 0).id, quantity: decimal("3") }] };
        expect(yield* refusalOf(orders.cancel(part.id, refused))).toBe("sales.already-fulfilled");
        yield* typesOf;
        const rest = yield* orders.cancel(part.id);
        expect(rest.status).toBe("fulfilled");
        expect(
          Array.map(rest.lines, ({ quantity: left, cancelled, total }) => [
            show(left),
            BigDecimal.format(cancelled),
            amountOf(total),
          ]),
        ).toEqual([
          ["2 EA", "3", "20"],
          ["0 HUR", "2", "0"],
        ]);
        expect(yield* typesOf).toEqual(["amended", "fulfilled"]);
        expect(yield* refusalOf(orders.cancel(part.id))).toBe("sales.nothing-to-cancel");
      }));

    test("are fulfilled by goods shipped and services done, then closed", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug } = yield* newShop();
        const order = yield* newOrder([lineFor(mug, "2"), hoursOf("2")], customerId);
        const { id } = order;
        const [goods, work] = [at(order, 0), at(order, 1)];
        const hours = [{ lineId: work.id, quantity: decimal("2") }];
        yield* typesOf;
        expect(
          (yield* orders.recordFulfilment(id, [
            { kind: "reserved", lineId: goods.id, quantity: decimal("2") },
          ])).status,
        ).toBe("confirmed");
        const partly = yield* orders.recordFulfilment(id, [ship(goods, "1")]);
        expect(partly.status).toBe("in-fulfilment");
        const [entry] = (yield* orders.orderBook({})).items;
        expect(
          Array.map(entry?.lines ?? [], (line) =>
            Array.map(
              [line.ordered, line.reserved, line.picked, line.shipped, line.delivered],
              (each) => BigDecimal.format(each),
            ),
          ),
        ).toEqual([
          ["2", "1", "1", "1", "0"],
          ["2", "0", "0", "0", "0"],
        ]);
        expect(
          yield* Effect.forEach(
            [
              orders.recordFulfilment(id, [ship(goods, "2")]),
              orders.deliver(id, [{ lineId: goods.id, quantity: decimal("1") }]),
              orders.close(id),
            ],
            refusalOf,
            { concurrency: 1 },
          ),
        ).toEqual(["sales.more-than-ordered", "ValidationError", "InvalidTransition"]);
        yield* orders.recordFulfilment(id, [ship(goods, "1")]);
        expect((yield* orders.deliver(id, hours)).status).toBe("fulfilled");
        expect((yield* orders.close(id)).status).toBe("closed");
        expect((yield* orders.orderBook({})).items).toEqual([]);
        expect((yield* orders.reopen(id)).status).toBe("fulfilled");
        expect(yield* typesOf).toEqual([
          "progressed",
          "progressed",
          "progressed",
          "progressed",
          "fulfilled",
          "closed",
          "reopened",
        ]);
      }));

    test("say when customers last ordered, but for drafts and what was cancelled", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug } = yield* newShop();
        const [other, browsing] = [yield* newCustomer("Other"), yield* newCustomer("Browsing")];
        const lines = [lineFor(mug)];
        yield* newOrder(lines, customerId);
        yield* TestClock.adjust("1 day");
        const last = yield* newOrder(lines, customerId);
        const over = yield* newOrder([hoursOf("1")], other);
        yield* TestClock.adjust("1 day");
        const cancelled = yield* newOrder(lines, customerId);
        yield* orders.cancel(cancelled.id, { reason: "Changed their mind" });
        yield* orders.create({ customerId: browsing, lines });
        yield* orders.deliver(
          over.id,
          Array.map(over.lines, ({ id }) => ({ lineId: id, quantity: decimal("1") })),
        );
        yield* orders.close(over.id);
        yield* orders.archive(over.id);

        const found = yield* LastOrders.LastOrders.use((port) =>
          port.lastOrderedAt([customerId, other, browsing]),
        );
        const latest = Option.map(last.confirmed, (mark) => mark.at);
        expect(Array.map([customerId, other, browsing], (id) => HashMap.get(found, id))).toEqual([
          latest,
          latest,
          Option.none(),
        ]);
      }));

    test("are archived only as drafts or once over", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug } = yield* newShop();
        const draft = yield* orders.create({ customerId });
        const live = yield* newOrder([lineFor(mug)], customerId);
        expect(yield* refusalOf(orders.confirm(draft.id))).toBe("sales.no-lines");
        expect(yield* refusalOf(orders.archive(live.id))).toBe("InvalidTransition");
        yield* orders.archive(draft.id);
        expect(Array.map((yield* orders.find({})).items, ({ id }) => id)).toEqual([live.id]);
        expect((yield* orders.restore(draft.id)).status).toBe("draft");
      }));
  });
