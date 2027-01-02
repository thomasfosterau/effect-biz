/** Unit: what a printed quotation or order says of where it is in its life, and keeps to the company. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as Company from "../../src/Company.ts";
import * as Country from "../../src/Country.ts";
import * as Document from "../../src/Document.ts";
import * as Id from "../../src/Id.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Localisation from "../../src/Localisation.ts";
import * as Money from "../../src/Money.ts";
import * as Line from "../../src/sales/Line.ts";
import * as Quotation from "../../src/sales/Quotation.ts";
import * as QuotationDocument from "../../src/sales/QuotationDocument.ts";
import * as Quotations from "../../src/sales/Quotations.ts";
import * as SalesDocuments from "../../src/sales/SalesDocuments.ts";
import * as SalesOrder from "../../src/sales/SalesOrder.ts";
import * as SalesOrders from "../../src/sales/SalesOrders.ts";
import { as, AUD, decimal, money, quantity } from "../catalogue/fixtures.ts";
import { implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";

const services = SalesDocuments.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.effect(Quotations.Quotations, implementationOf<Quotations.Service>("Quotations")),
      Layer.effect(SalesOrders.SalesOrders, implementationOf<SalesOrders.Service>("SalesOrders")),
      Company.layerMemory,
      Document.layerUnbranded,
      Localisation.layerDefault,
    ),
  ),
  Layer.provideMerge(Layer.merge(StandIn.layer, Id.layerSequential)),
);

const newCompany = () =>
  Effect.map(
    Company.create({
      legalName: "Clay Pty Ltd",
      tradingName: Option.none(),
      registrations: [],
      baseCurrency: AUD,
      country: Country.CountryCode.make("AU"),
      locale: "en-AU",
      timeZone: "Australia/Sydney",
      fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
      rounding: Money.halfEven(AUD),
    }),
    ({ id }) => id,
  );

/** Three mugs at ten dollars, with three off them and two more off as their share of the whole. */
const mugs = {
  description: "Mug",
  quantity: quantity("3"),
  unitPrice: money("10"),
  gross: money("30"),
  orderDiscount: money("2"),
  total: money("25"),
};

const printQuotation = Effect.fnUntraced(function* (changes: Partial<Quotation.Quotation>) {
  const quotation = new Quotation.Quotation({
    ...fieldsOf(yield* sampleOf(Quotation.Quotation)),
    companyId: yield* newCompany(),
    ...changes,
  });
  yield* Ref.set((yield* StandIn).answer, quotation);

  return yield* SalesDocuments.SalesDocuments.use((each) => each.quotation(quotation.id));
});

const printOrder = Effect.fnUntraced(function* (changes: Partial<SalesOrder.SalesOrder>) {
  const order = new SalesOrder.SalesOrder({
    ...fieldsOf(yield* sampleOf(SalesOrder.SalesOrder)),
    companyId: yield* newCompany(),
    ...changes,
  });
  yield* Ref.set((yield* StandIn).answer, order);

  return yield* SalesDocuments.SalesDocuments.use((each) => each.order(order.id));
});

const encode = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(QuotationDocument.QuotationDocument.schema)),
);

layer(services, { buildPerTest: true })("printed sales documents", (it) => {
  it.effect("say first what is no offer or no order, and never that one is held", () =>
    Effect.gen(function* () {
      const offers = yield* Effect.forEach(
        Quotation.Status.literals,
        (status) =>
          Effect.map(printQuotation({ status }), ({ notice }) => [status, notice] as const),
        { concurrency: 1 },
      );
      expect(offers).toEqual([
        ["draft", Option.some("Draft")],
        ["sent", Option.none()],
        ["accepted", Option.none()],
        ["declined", Option.some("Declined")],
        ["expired", Option.some("Expired")],
      ]);
      const orders = yield* Effect.forEach(
        SalesOrder.Status.literals,
        (status) => Effect.map(printOrder({ status }), ({ notice }) => [status, notice] as const),
        { concurrency: 1 },
      );
      expect(Array.filter(orders, ([, notice]) => Option.isSome(notice))).toEqual([
        ["draft", Option.some("Draft")],
        ["cancelled", Option.some("Cancelled")],
      ]);
    }).pipe(as("ana")),
  );

  it.effect("have a line's own discount on it, and its share of the whole's in the totals", () =>
    Effect.gen(function* () {
      const line = yield* sampleOf(Line.Line);
      const printed = yield* printQuotation({
        lines: [
          new Line.Line({
            ...fieldsOf(line),
            ...mugs,
            manualPrice: Option.some({
              reason: Option.some("SECRET reason"),
              by: "SECRET person",
              at: (yield* sampleOf(Quotation.Quotation)).audit.createdAt,
            }),
          }),
        ],
        discount: Option.some({
          off: { _tag: "Amount", amount: money("2") },
          reason: "SECRET goodwill",
        }),
      });
      const [first] = printed.lines;
      expect([first?.discount, first?.amount.text]).toMatchObject([
        Option.some({ text: "$3.00" }),
        "$27.00",
      ]);
      expect(yield* encode(printed)).not.toContain("SECRET");
    }).pipe(as("ana")),
  );

  it.effect("say how much of an order's line was cancelled", () =>
    Effect.gen(function* () {
      const line = yield* sampleOf(SalesOrder.OrderLine);
      const lineWith = (cancelled: string) =>
        new SalesOrder.OrderLine({ ...fieldsOf(line), ...mugs, cancelled: decimal(cancelled) });
      const printed = yield* printOrder({ lines: [lineWith("2"), lineWith("0")] });
      expect(Array.map(printed.lines, ({ cancelled }) => cancelled)).toMatchObject([
        Option.some({ text: "2 EA" }),
        Option.none(),
      ]);
    }).pipe(as("ana")),
  );
});
