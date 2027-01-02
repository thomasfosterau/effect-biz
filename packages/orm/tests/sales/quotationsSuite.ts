/** What quotations do, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import type * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as QuotationEvent from "@thomasfosterau/effect-biz/sales/QuotationEvent";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import {
  amountOf,
  asLee,
  at,
  Campaign,
  decimal,
  Host,
  hoursOf,
  lineFor,
  money,
  newCustomer,
  newProduct,
  newShop,
  quantity,
  refusalOf,
  takeEvents,
} from "./fixtures.ts";
import * as Settling from "../settling.fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const USD = Currency.make("USD");

const percent = (value: string) => ({
  _tag: "Percentage" as const,
  percentage: new Percentage.Percentage({ value: decimal(value) }),
});

const totalsOf = ({ totals }: Pick<Quotation.Quotation, "totals">) => ({
  subtotal: amountOf(totals.subtotal),
  discount: amountOf(totals.discount),
  total: amountOf(totals.total),
  tax: Option.getOrElse(Option.map(totals.tax, amountOf), () => "none"),
  payable: amountOf(totals.payable),
  base: amountOf(totals.basePayable),
});

const typesOf = Effect.map(
  takeEvents(QuotationEvent),
  Array.map(({ type }) => type.replace("sales.quotation.", "")),
);

/** Registers the cases over one storage. */
export const quotationsSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("Quotations", storage, (test) => {
    test("settle the dimensions of their lines as they are sent", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const { customerId, mug } = yield* newShop();
        const { id } = yield* quotations.create({ customerId, lines: [lineFor(mug, "3")] });
        expect(yield* refusalOf(Settling.refused(quotations.send(id)))).toBe("dimensions.required");
        const { result } = yield* Settling.settled(quotations.send(id));
        expect(at(result, 0).dimensions).toEqual({ "cost-centre": Settling.head });
      }));

    test("are numbered and priced from the catalogue, with the customer as they are", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const { customerId, mug } = yield* newShop();
        const quotation = yield* quotations.create({
          customerId,
          lines: [lineFor(mug, "3"), hoursOf("2")],
        });
        expect(quotation.number).toBe("Q-0001");
        expect(quotation.status).toBe("draft");
        expect(
          Array.map(quotation.lines, ({ kind, description, unitPrice, total }) => [
            kind,
            description,
            amountOf(unitPrice),
            amountOf(total),
          ]),
        ).toEqual([
          ["goods", "Mug", "10", "30"],
          ["service", "Installation", "95", "190"],
        ]);
        expect(totalsOf(quotation)).toEqual({
          subtotal: "220",
          discount: "0",
          total: "220",
          tax: "22",
          payable: "242",
          base: "242",
        });
        expect(Option.map(quotation.lines[0]?.sku ?? Option.none(), String)).toEqual(
          Option.some("MUG"),
        );
        expect(quotation.shipTo.addressLines).toEqual([
          "Buyer Pty Ltd, shipping",
          "Sydney NSW 2000",
        ]);
        expect(quotation.billTo.addressLines[0]).toBe("Buyer Pty Ltd, billing");
        expect(quotation.validUntil).toBe(CalendarDate.addDays(quotation.pricedOn, 30));
        // By value: a database keeps 190.0 as 190.
        expect(Equal.equals(yield* quotations.get(quotation.id), quotation)).toBe(true);
      }));

    test("say what a configured variant was configured as", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const products = yield* Products.Products;
        const { customerId, mug } = yield* newShop();
        const { variants } = yield* products.addConfigured(mug.id, {
          configuration: "Name Ana",
          sku: "MUG-1",
        });
        const { id: variantId } = yield* Effect.fromOption(Array.last(variants));
        const { lines } = yield* quotations.create({
          customerId,
          lines: [
            { ...lineFor({ variantId }), unitPrice: money("12"), priceReason: "Agreed by phone" },
          ],
        });
        expect(Array.map(lines, ({ description, sku }) => [description, sku])).toEqual([
          ["Mug: Name Ana", Option.some("MUG-1")],
        ]);
      }));

    test("price their lines again when one changes, and keep a price set by hand", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const { customerId, mug, price } = yield* newShop();
        const plate = yield* newProduct("Plate", price("8"));
        const first = yield* quotations.create({ customerId, lines: [lineFor(mug, "1")] });
        const added = yield* quotations.addLine(first.id, lineFor(plate, "10"));
        const mugLine = at(added, 0);
        const plateLine = at(added, 1);
        const more = yield* quotations.updateLine(first.id, mugLine.id, {
          quantity: quantity("5"),
        });
        expect(amountOf(more.totals.total)).toBe("130");
        const cheaper = yield* quotations.updateLine(first.id, plateLine.id, {
          unitPrice: Option.some(money("7")),
          priceReason: "Seconds",
        });
        expect(
          Array.map(cheaper.lines, ({ total, listTotal, approval }) => [
            amountOf(total),
            Option.map(listTotal, amountOf),
            approval,
          ]),
        ).toEqual([
          ["50", Option.some("50"), "not-needed"],
          ["70", Option.some("80"), "not-needed"],
        ]);
        const items = yield* PriceListItems.PriceListItems;
        const { items: prices } = yield* items.find({ eq: { targetId: mug.id } });
        yield* Effect.forEach(
          prices,
          ({ id }) =>
            items.update(id, {
              breaks: [{ from: decimal("0"), pricing: { _tag: "Fixed", price: money("11") } }],
            }),
          { concurrency: 1 },
        );
        const repriced = yield* quotations.reprice(first.id);
        expect(Array.map(repriced.lines, ({ total }) => amountOf(total))).toEqual(["55", "70"]);
        const listed = yield* quotations.updateLine(first.id, plateLine.id, {
          unitPrice: Option.none(),
        });
        expect(Array.map(listed.lines, ({ total }) => amountOf(total))).toEqual(["55", "80"]);
        const removed = yield* quotations.removeLine(first.id, mugLine.id);
        expect(Array.map(removed.lines, ({ id }) => id)).toEqual([plateLine.id]);
      }));

    test("share a discount by hand over the lines, on top of the rules'", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const rules = yield* DiscountRules.DiscountRules;
        const { customerId, mug, price } = yield* newShop();
        const plate = yield* newProduct("Plate", price("5"));
        yield* rules.create({
          name: "Ten off",
          effect: percent("10"),
          level: "line",
          isStackable: true,
        });
        const quotation = yield* quotations.create({
          customerId,
          lines: [lineFor(mug, "1"), lineFor(plate, "1")],
          discount: { off: { _tag: "Amount", amount: money("1") }, reason: "Goodwill" },
        });
        expect(
          Array.map(quotation.lines, (line) => [
            amountOf(line.gross),
            Array.map(line.discounts, ({ amount }) => amountOf(amount)),
            amountOf(line.orderDiscount),
            amountOf(line.total),
          ]),
        ).toEqual([
          ["10", ["1"], "0.67", "8.33"],
          ["5", ["0.5"], "0.33", "4.17"],
        ]);
        expect(totalsOf(quotation)).toMatchObject({
          subtotal: "13.5",
          discount: "1",
          total: "12.5",
        });
        const half = yield* quotations.update(quotation.id, {
          discount: Option.some({ off: percent("50"), reason: "Clearance" }),
        });
        expect(totalsOf(half)).toMatchObject({ discount: "6.75", total: "6.75" });
        expect(
          yield* refusalOf(
            quotations.update(quotation.id, {
              discount: Option.some({
                off: { _tag: "Amount", amount: money("14") },
                reason: "Too much",
              }),
            }),
          ),
        ).toBe("ValidationError");
      }));

    test("go from draft to sent to an answer, and refuse every other step", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const { customerId, mug } = yield* newShop();
        const draft = quotations.create({ customerId, lines: [lineFor(mug)] });
        const reached = {
          draft: yield* draft,
          sent: yield* Effect.flatMap(draft, ({ id }) => quotations.send(id)),
          accepted: yield* Effect.flatMap(draft, ({ id }) =>
            Effect.andThen(quotations.send(id), quotations.accept(id)),
          ),
          declined: yield* Effect.flatMap(draft, ({ id }) =>
            Effect.andThen(quotations.send(id), quotations.decline(id, "Too dear")),
          ),
          expired: yield* Effect.flatMap(draft, ({ id }) =>
            Effect.gen(function* () {
              yield* quotations.send(id);
              yield* TestClock.adjust("31 days");
              yield* quotations.expireDue;
              return yield* quotations.get(id);
            }),
          ),
        };
        expect(Array.map(Record.values(reached), ({ status }) => status)).toEqual(
          Record.keys(reached),
        );
        // What each state refuses. What it allows is what brought the others about.
        const refused = {
          draft: ["accept", "decline", "revise"],
          sent: ["update", "send"],
          accepted: ["update", "send", "accept", "decline", "revise"],
          declined: ["update", "send", "accept", "decline"],
          expired: ["update", "send", "accept", "decline"],
        } as const;
        yield* Effect.forEach(
          Record.values(reached),
          Effect.fnUntraced(function* ({ id, status }) {
            const commands = {
              update: quotations.update(id, { terms: Option.some("Net 7") }),
              send: quotations.send(id),
              accept: quotations.accept(id),
              decline: quotations.decline(id),
              revise: quotations.revise(id),
            };
            const refusals = yield* Effect.forEach(
              refused[status],
              (name) => refusalOf(commands[name]),
              { concurrency: 1 },
            );
            expect(refusals, status).toEqual(Array.map(refused[status], () => "InvalidTransition"));
          }),
          { concurrency: 1 },
        );
        expect(Option.map(reached.declined.closed, ({ reason }) => reason)).toEqual(
          Option.some(Option.some("Too dear")),
        );
      }));

    test("expire once their last day has passed, once each", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const { customerId, mug } = yield* newShop();
        const lines = [lineFor(mug)];
        const { id, pricedOn } = yield* quotations.create({ customerId, lines });
        const later = yield* quotations.create({
          customerId,
          lines,
          validUntil: CalendarDate.addDays(pricedOn, 60),
        });
        yield* quotations.send(id);
        yield* quotations.send(later.id);
        yield* TestClock.adjust("30 days");
        expect(yield* quotations.expireDue).toEqual([]);
        yield* TestClock.adjust("1 day");
        expect(yield* refusalOf(quotations.accept(id))).toBe("sales.quotation-expired");
        yield* typesOf;
        expect(yield* quotations.expireDue).toEqual([id]);
        expect(yield* quotations.expireDue).toEqual([]);
        expect(yield* typesOf).toEqual(["expired"]);
      }));

    test("are revised into a draft that keeps what was offered before", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const { customerId, mug } = yield* newShop();
        const { id } = yield* quotations.create({ customerId, lines: [lineFor(mug, "2")] });
        yield* quotations.send(id);
        const revised = yield* quotations.revise(id);
        expect([revised.status, revised.revision]).toEqual(["draft", 2]);
        yield* quotations.addLine(id, hoursOf("1"));
        const sent = yield* quotations.send(id);
        expect(
          Array.map(sent.revisions, ({ revision, status, totals }) => [
            revision,
            status,
            amountOf(totals.total),
          ]),
        ).toEqual([[1, "sent", "20"]]);
        expect(amountOf(sent.totals.total)).toBe("115");
        expect(sent.number).toBe("Q-0001");
      }));

    test("wait for approval when a price is further below the list than staff may go", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const { approval } = yield* Host;
        const { customerId, mug } = yield* newShop();
        const cheap = (unitPrice: string) =>
          lineFor(mug, "1", { unitPrice: money(unitPrice), priceReason: "Old friend" });
        const allowed = yield* quotations.create({ customerId, lines: [cheap("8")] });
        expect((yield* quotations.send(allowed.id)).status).toBe("sent");
        const { id } = yield* quotations.create({ customerId, lines: [cheap("7.99")] });
        expect(yield* refusalOf(quotations.send(id))).toBe("sales.approval-pending");
        expect((yield* quotations.get(id)).status).toBe("draft");
        yield* Ref.set(approval, "approved");
        const sent = yield* quotations.send(id);
        expect(Array.map(sent.lines, (line) => line.approval)).toEqual(["given"]);
      }));

    test("let only those who may set prices and discounts", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const { customerId, mug } = yield* newShop();
        const byHand = lineFor(mug, "1", { unitPrice: money("9"), priceReason: "Haggled" });
        const discount = { off: percent("5"), reason: "Haggled" };
        const { id, lines } = yield* asLee(
          quotations.create({ customerId, lines: [lineFor(mug), hoursOf("1")] }),
        );
        const line = yield* Effect.fromOption(Array.head(lines));
        const refusals = yield* Effect.forEach(
          [
            quotations.create({ customerId, lines: [byHand] }),
            quotations.create({ customerId, discount }),
            quotations.addLine(id, byHand),
            quotations.update(id, { discount: Option.some(discount) }),
            quotations.updateLine(id, line.id, {
              unitPrice: Option.some(money("9")),
              priceReason: "Haggled",
            }),
          ],
          (call) => refusalOf(asLee(call)),
          { concurrency: 1 },
        );
        expect(refusals).toEqual(Array.makeBy(5, () => "Forbidden"));
      }));

    test("refuse what cannot be offered", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const parties = yield* Parties.Parties;
        const { customerId, mug } = yield* newShop();
        const unpriced = yield* newProduct("Teapot", Option.none());
        const gone = yield* newCustomer("Gone Pty Ltd");
        yield* parties.archive(gone);
        const empty = yield* quotations.create({ customerId });
        const { id, audit, pricedOn } = yield* quotations.create({
          customerId,
          lines: [lineFor(mug)],
        });
        const over = yield* quotations.create({
          customerId,
          lines: [lineFor(mug)],
          validUntil: CalendarDate.addDays(pricedOn, -1),
        });
        const refusals = yield* Effect.forEach(
          [
            quotations.create({ customerId: gone, lines: [lineFor(mug)] }),
            quotations.create({ customerId, lines: [lineFor(unpriced)] }),
            quotations.create({
              customerId,
              lines: [{ ...hoursOf("1"), unitPrice: money("10", USD) }],
            }),
            quotations.send(empty.id),
            quotations.send(over.id),
            quotations.update(id, { extensions: { "acme.unknown": {} } }),
            quotations.update(id, { terms: Option.some("Net 7") }, audit.version + 1),
          ],
          refusalOf,
          { concurrency: 1 },
        );
        expect(refusals).toEqual([
          "sales.customer-archived",
          "catalogue.no-price",
          "ValidationError",
          "sales.no-lines",
          "sales.quotation-expired",
          "ValidationError",
          "ConcurrencyConflict",
        ]);
        // A price by hand needs no listed one, but nobody can tell how low it is.
        const byHand = yield* quotations.create({
          customerId,
          lines: [lineFor(unpriced, "1", { unitPrice: money("30"), priceReason: "New" })],
        });
        expect(byHand.lines[0]?.approval).toBe("needed");
      }));

    test("are found by party, status, number and extension", () =>
      Effect.gen(function* () {
        const quotations = yield* Quotations.Quotations;
        const { customerId, mug } = yield* newShop();
        const warehouse = yield* newCustomer("Warehouse Pty Ltd");
        const campaign = yield* Campaign.of({ code: "spring" });
        const one = yield* quotations.create({ customerId, lines: [lineFor(mug)] });
        const two = yield* quotations.create({
          customerId: warehouse,
          extensions: campaign,
          salesRepId: customerId,
        });
        const three = yield* quotations.create({ customerId, shipToId: warehouse });
        yield* quotations.send(one.id);
        yield* quotations.archive(three.id);
        const found = (query: Parameters<typeof quotations.find>[0]) =>
          Effect.map(quotations.find(query), ({ items }) =>
            Array.map(items, ({ number }) => number),
          );
        expect(yield* found({ partyIds: [warehouse], archived: "include" })).toEqual([
          two.number,
          three.number,
        ]);
        expect(yield* found({ salesRepIds: [customerId] })).toEqual([two.number]);
        expect(yield* found({ eq: { status: "sent" } })).toEqual([one.number]);
        expect(yield* found({ search: "q-0002" })).toEqual([two.number]);
        expect(yield* found({ extensions: [yield* Campaign.where({ code: "spring" })] })).toEqual([
          two.number,
        ]);
        expect(yield* refusalOf(quotations.addLine(three.id, lineFor(mug)))).toBe(
          "InvalidTransition",
        );
        expect((yield* quotations.restore(three.id)).audit.version).toBe(3);
      }));
  });
