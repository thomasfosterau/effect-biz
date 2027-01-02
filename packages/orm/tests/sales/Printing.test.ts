/** Integration: what stored quotations and sales orders print, on SQLite. */
import { layer } from "@effect/vitest";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as Document from "@thomasfosterau/effect-biz/Document";
import * as QuotationDocument from "@thomasfosterau/effect-biz/sales/QuotationDocument";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesDocuments from "@thomasfosterau/effect-biz/sales/SalesDocuments";
import * as SalesOrderDocument from "@thomasfosterau/effect-biz/sales/SalesOrderDocument";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import { percent } from "../../../core/tests/catalogue/fixtures.ts";
import { sqlite } from "../databases.ts";
import {
  asKim,
  at,
  hoursOf,
  inCompany,
  lineFor,
  money,
  newList,
  newCustomer,
  newOrder,
  newProduct,
  newShop,
  refusalOf,
  servicesOver,
} from "./fixtures.ts";
import { storesIn } from "./sql.ts";

const services = SalesDocuments.layer.pipe(
  Layer.provide(Document.layerUnbranded),
  Layer.provideMerge(servicesOver(storesIn(sqlite.database))),
);

const asJson = <S extends Schema.ConstraintCodec<unknown, unknown>>(schema: S) =>
  Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(schema)));

const quotationJson = asJson(QuotationDocument.QuotationDocument.schema);
const orderJson = asJson(SalesOrderDocument.SalesOrderDocument.schema);

/** What is written, or a dash where there is nothing. */
const textOf = (written: Option.Option<{ readonly text: string }>) =>
  Option.match(written, { onNone: () => "-", onSome: ({ text }) => text });

/** What of a document adds up. */
const sumsOf = ({
  lines,
  totals,
}: QuotationDocument.Shared & { readonly lines: ReadonlyArray<QuotationDocument.Line> }) => ({
  lines: Array.map(lines, (line) =>
    Array.join(
      [
        line.description,
        line.quantity.text,
        line.unitPrice.text,
        textOf(line.discount),
        line.amount.text,
      ],
      " | ",
    ),
  ),
  totals: [totals.subtotal.text, textOf(totals.discount), textOf(totals.tax), totals.total.text],
});

layer(services, { buildPerTest: true })("printed quotations and orders", (it) => {
  it.effect("print lines that add up to what the customer would pay", (ctx) =>
    Effect.gen(function* () {
      yield* sqlite.guard(ctx);
      const quotations = yield* Quotations.Quotations;
      const orders = yield* SalesOrders.SalesOrders;
      const documents = yield* SalesDocuments.SalesDocuments;
      const { customerId, mug } = yield* newShop();
      yield* DiscountRules.DiscountRules.use((rules) =>
        rules.create({
          name: "Ten off",
          effect: { _tag: "Percentage", percentage: percent("10") },
          level: "line",
          isStackable: true,
        }),
      );
      const { id } = yield* quotations.create({
        customerId,
        lines: [lineFor(mug, "3"), hoursOf("2")],
        discount: { off: { _tag: "Amount", amount: money("7") }, reason: "SECRET goodwill" },
        terms: "Half up front",
      });
      const draft = yield* documents.quotation(id);
      expect([draft.title, draft.number, draft.notice, draft.terms]).toEqual([
        "Quotation",
        Option.some("Q-0001"),
        Option.some("Draft"),
        Option.some("Half up front"),
      ]);
      expect([draft.date.text, draft.validUntil.text]).toEqual([
        "1 January 1970",
        "31 January 1970",
      ]);
      expect(draft.recipient).toMatchObject(Option.some({ name: "Buyer Pty Ltd" }));
      expect([
        Option.map(draft.recipient, ({ addressLines }) => addressLines[0]),
        draft.shipTo.addressLines[0],
      ]).toEqual([Option.some("Buyer Pty Ltd, billing"), "Buyer Pty Ltd, shipping"]);
      expect(sumsOf(draft)).toMatchInlineSnapshot(`
        {
          "lines": [
            "Mug | 3 EA | $10.00 | $3.00 | $27.00",
            "Installation | 2 HUR | $95.00 | - | $190.00",
          ],
          "totals": [
            "$217.00",
            "$7.00",
            "$21.00",
            "$231.00",
          ],
        }
      `);

      // Why a price is lower is between the company's own staff.
      expect(yield* quotationJson(draft)).not.toContain("SECRET");

      yield* quotations.send(id);
      const sent = yield* documents.quotation(id, { locale: "en-US" });
      expect([sent.notice, sent.totals.total.text]).toMatchInlineSnapshot(`
        [
          {
            "_id": "Option",
            "_tag": "None",
          },
          "A$231.00",
        ]
      `);
      yield* quotations.accept(id);
      const { id: orderId } = yield* orders.createFromQuotation(id);
      const unconfirmed = yield* documents.order(orderId);
      expect([unconfirmed.title, unconfirmed.number, unconfirmed.notice]).toEqual([
        "Order confirmation",
        Option.some("SO-0001"),
        Option.some("Draft"),
      ]);
      // The order prints what was offered.
      expect(sumsOf(unconfirmed)).toEqual(sumsOf(draft));
    }).pipe(inCompany),
  );

  it.effect("say what was changed and cancelled of an order, and not that it is held", (ctx) =>
    Effect.gen(function* () {
      yield* sqlite.guard(ctx);
      const orders = yield* SalesOrders.SalesOrders;
      const documents = yield* SalesDocuments.SalesDocuments;
      const { customerId, mug } = yield* newShop();
      const order = yield* newOrder([lineFor(mug, "5"), hoursOf("1")], customerId, {
        customerReference: "PO 77",
      });
      yield* orders.placeHold(order.id, "SECRET reason");
      const held = yield* documents.order(order.id);
      expect([held.notice, held.revision, held.customerReference]).toEqual([
        Option.none(),
        1,
        Option.some("PO 77"),
      ]);

      expect(yield* orderJson(held)).not.toContain("SECRET");

      yield* orders.cancel(order.id, {
        lines: [{ lineId: at(order, 0).id, quantity: money("2").amount }],
      });
      const less = yield* documents.order(order.id);
      const [mugs] = less.lines;
      expect([mugs?.quantity.text, mugs && textOf(mugs.cancelled), mugs?.amount.text]).toEqual([
        "3 EA",
        "2 EA",
        "$30.00",
      ]);

      yield* orders.cancel(order.id);
      expect((yield* documents.order(order.id)).notice).toEqual(Option.some("Cancelled"));
    }).pipe(inCompany),
  );

  it.effect("keep tax that is in the prices out of the sum", (ctx) =>
    Effect.gen(function* () {
      yield* sqlite.guard(ctx);
      const documents = yield* SalesDocuments.SalesDocuments;
      const list = yield* newList(undefined, true);
      const mug = yield* newProduct("Mug", Option.some({ list, each: money("11") }));
      const { id } = yield* newOrder([lineFor(mug, "2")], yield* newCustomer("Buyer Pty Ltd"));
      const printed = yield* documents.order(id);
      expect([printed.isTaxInclusive, sumsOf(printed)]).toMatchInlineSnapshot(`
        [
          true,
          {
            "lines": [
              "Mug | 2 EA | $11.00 | - | $22.00",
            ],
            "totals": [
              "$22.00",
              "-",
              "$2.20",
              "$22.00",
            ],
          },
        ]
      `);
    }).pipe(inCompany),
  );

  it.effect("are for those who may read them", (ctx) =>
    Effect.gen(function* () {
      yield* sqlite.guard(ctx);
      const documents = yield* SalesDocuments.SalesDocuments;
      const { customerId, mug } = yield* newShop();
      const { id } = yield* newOrder([lineFor(mug)], customerId);
      expect(yield* refusalOf(documents.order(id).pipe(asKim))).toBe("Forbidden");
    }).pipe(inCompany),
  );
});
