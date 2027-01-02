import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as Address from "../../src/Address.ts";
import * as Audit from "../../src/Audit.ts";
import * as Product from "../../src/catalogue/Product.ts";
import * as Company from "../../src/Company.ts";
import * as Country from "../../src/Country.ts";
import * as Document from "../../src/Document.ts";
import * as Id from "../../src/Id.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as PackingSlipDocument from "../../src/inventory/PackingSlipDocument.ts";
import * as PackingSlipDocuments from "../../src/inventory/PackingSlipDocuments.ts";
import * as Lot from "../../src/inventory/Lot.ts";
import * as Shipment from "../../src/inventory/Shipment.ts";
import * as Shipments from "../../src/inventory/Shipments.ts";
import * as StockRecord from "../../src/inventory/StockRecord.ts";
import * as Warehouse from "../../src/inventory/Warehouse.ts";
import * as Warehouses from "../../src/inventory/Warehouses.ts";
import * as Localisation from "../../src/Localisation.ts";
import * as Money from "../../src/Money.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";
import { as, AUD, day, decimal, quantity } from "../catalogue/fixtures.ts";
import { implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";

const AU = Country.CountryCode.make("AU");
const lineId = (last: string) =>
  StockRecord.LineId.make(`0190a6e4-1c2d-7abc-8def-00000000000${last}`);
const mark = Option.some({
  at: DateTime.makeUnsafe("2027-01-02T15:30:00Z"),
  by: "SECRET who",
  reason: Option.some("SECRET reason"),
});

/** Gives each answer in turn, and the last of them from then on. */
const inTurn = <A>(answers: Array.NonEmptyReadonlyArray<A>) =>
  Effect.map(
    Ref.make(answers),
    Ref.modify((left): readonly [A, Array.NonEmptyReadonlyArray<A>] => {
      const [next, ...rest] = left;
      return [next, Array.isReadonlyArrayNonEmpty(rest) ? rest : left];
    }),
  );

const services = Layer.mergeAll(
  Company.layerMemory,
  Document.layerUnbranded,
  Localisation.layerDefault,
  Layer.succeed(PackingSlipDocuments.ShippedOrders, {
    find: (documentId) =>
      Effect.succeed(
        Option.map(
          Option.liftPredicate(documentId, (each) => each === "first"),
          () => ({ number: "SO-1", customerReference: Option.some("PO 9") }),
        ),
      ),
  }),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, Id.layerSequential)));

const newCompany = Company.create({
  legalName: "Clay Pty Ltd",
  tradingName: Option.none(),
  registrations: [],
  baseCurrency: AUD,
  country: AU,
  locale: "en-AU",
  timeZone: "Australia/Sydney",
  fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
  rounding: Money.halfEven(AUD),
});

/** A shipment of seven mugs and a lid, for two orders, of which the host knows the first. */
const shipmentWith = Effect.fnUntraced(function* (wanted: Partial<Shipment.Shipment> = {}) {
  const { id: companyId } = yield* newCompany;
  const line = {
    ...(yield* sampleOf(Shipment.ShipmentLine)),
    unit: quantity("1").unit,
  };
  const box = {
    ...(yield* sampleOf(Shipment.Package)),
    reference: Option.some("Box 1"),
    weight: Option.none(),
    trackingNumber: Option.none(),
  };

  return new Shipment.Shipment({
    ...fieldsOf(yield* sampleOf(Shipment.Shipment)),
    companyId,
    number: NumberSequence.DocumentNumber.make("SH-7"),
    status: "shipped",
    shipTo: Option.none(),
    plannedOn: Option.some(day("2027-01-01")),
    shipped: mark,
    lines: [
      { ...line, id: lineId("1"), documentId: "first", quantity: decimal("7") },
      { ...line, id: lineId("2"), documentId: "second", quantity: decimal("1") },
    ],
    packages: [
      { ...box, contents: [{ lineId: lineId("1"), quantity: decimal("4") }] },
      {
        ...box,
        reference: Option.some("Box 2"),
        contents: [
          { lineId: lineId("1"), quantity: decimal("3") },
          { lineId: lineId("2"), quantity: decimal("1") },
        ],
      },
    ],
    carriage: Option.some({
      carrier: "post",
      service: Option.none(),
      trackingNumber: Option.some("33ABC"),
      label: Option.some("SECRET label"),
    }),
    ...wanted,
  });
});

/** The note of a shipment, which still owes two of the first of its lines. */
const noteOf = (shipment: Shipment.Shipment): Shipment.DeliveryNote => ({
  shipmentId: shipment.id,
  number: shipment.number,
  shipTo: shipment.shipTo,
  carriage: shipment.carriage,
  packages: shipment.packages.length,
  lines: Array.map(shipment.lines, (line, index) => ({
    documentId: line.documentId,
    documentLineId: line.documentLineId,
    variantId: line.variantId,
    name: index === 0 ? "Mug" : "Lid",
    sku: Option.some(Product.Sku.make(`SKU-${index}`)),
    quantity: quantity(index === 0 ? "7" : "1"),
    outstanding: quantity(index === 0 ? "2" : "0"),
    lots: index === 0 ? [Lot.LotCode.make("T-1")] : [],
  })),
});

/** What is printed when the shipment is read as each of these in turn. */
const print = Effect.fnUntraced(function* (...versions: Array.NonEmptyArray<Shipment.Shipment>) {
  const read = yield* inTurn(versions);
  const current = yield* Ref.make(versions[0]);
  const perth = new Warehouse.Warehouse({
    ...fieldsOf(yield* sampleOf(Warehouse.Warehouse)),
    name: "Perth",
    address: Option.some(
      new Address.Address({
        lines: ["1 Dock Rd"],
        locality: Option.none(),
        subdivision: Option.none(),
        postcode: Option.none(),
        country: AU,
      }),
    ),
    timeZone: "Australia/Perth",
  });
  const shipments = {
    ...(yield* implementationOf<Shipments.Service>("Shipments")),
    get: () => Effect.tap(read, (each) => Ref.set(current, each)),
    deliveryNote: () => Effect.map(Ref.get(current), noteOf),
  };
  const warehouses = {
    ...(yield* implementationOf<Warehouses.Service>("Warehouses")),
    get: () => Effect.succeed(perth),
  };
  const documents = yield* Layer.build(
    PackingSlipDocuments.layer.pipe(
      Layer.provide(
        Layer.merge(
          Layer.succeed(Shipments.Shipments, shipments),
          Layer.succeed(Warehouses.Warehouses, warehouses),
        ),
      ),
    ),
  );

  return yield* Context.get(documents, PackingSlipDocuments.PackingSlipDocuments).get(
    versions[0].id,
  );
});

const encode = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(PackingSlipDocument.PackingSlipDocument.schema)),
);

layer(services, { buildPerTest: true })("a packing slip", (it) => {
  it.effect("says what is in each box, for which order, and what is to follow", () =>
    Effect.gen(function* () {
      const printed = yield* print(yield* shipmentWith());
      expect(printed).toMatchObject({
        type: "packing-slip",
        title: "Packing slip",
        number: Option.some("SH-7"),
        notice: Option.none(),
        shipFrom: { name: "Perth", addressLines: ["1 Dock Rd", "AUSTRALIA"] },
        plannedOn: Option.none(),
        orders: [{ number: "SO-1", customerReference: Option.some("PO 9") }],
        carriage: Option.some({ carrier: "post", trackingNumber: Option.some("33ABC") }),
      });
      const lines = Array.map(printed.lines, (line) => [
        line.position,
        line.orderNumber,
        line.name,
        line.quantity.text,
        Option.map(line.outstanding, ({ text }) => text),
        line.lots,
      ]);
      expect(lines).toEqual([
        [1, Option.some("SO-1"), "Mug", "7 EA", Option.some("2 EA"), ["T-1"]],
        [2, Option.none(), "Lid", "1 EA", Option.none(), []],
      ]);
      const boxes = Array.map(printed.packages, ({ reference, contents }) => [
        reference,
        Array.map(contents, ({ line, quantity: { text } }) => `${line}: ${text}`),
      ]);
      expect(boxes).toEqual([
        [Option.some("Box 1"), ["1: 4 EA"]],
        [Option.some("Box 2"), ["1: 3 EA", "2: 1 EA"]],
      ]);
      expect(yield* encode(printed)).not.toContain("SECRET");
    }).pipe(as("ana")),
  );

  it.effect("left on the day it was at the warehouse, whatever day it was at the company", () =>
    Effect.gen(function* () {
      const { shippedOn } = yield* print(yield* shipmentWith());
      // 23:30 in Perth is 02:30 the next day in Sydney.
      expect(Option.map(shippedOn, ({ text }) => text)).toEqual(Option.some("2 January 2027"));
    }).pipe(as("ana")),
  );

  it.effect("is a draft until it is packed", () =>
    Effect.gen(function* () {
      const notices = yield* Effect.forEach(
        ["draft", "picking", "packed", "cancelled"] as const,
        (status) =>
          Effect.gen(function* () {
            const { notice, plannedOn } = yield* print(
              yield* shipmentWith({ status, shipped: Option.none() }),
            );

            return [notice, Option.map(plannedOn, ({ text }) => text)];
          }),
        { concurrency: 1 },
      );
      const planned = Option.some("1 January 2027");
      expect(notices).toEqual([
        [Option.some("Draft"), planned],
        [Option.some("Draft"), planned],
        [Option.none(), planned],
        [Option.some("Cancelled"), planned],
      ]);
    }).pipe(as("ana")),
  );

  it.effect("is of one version, when somebody packs it while it is read", () =>
    Effect.gen(function* () {
      const picking = yield* shipmentWith({ status: "picking" });
      const packed = new Shipment.Shipment({
        ...fieldsOf(picking),
        status: "packed",
        lines: Array.take(picking.lines, 1),
        packages: [],
        audit: new Audit.AuditFields({
          ...fieldsOf(picking.audit),
          version: picking.audit.version + 1,
        }),
      });
      const { source, notice, lines } = yield* print(picking, packed);
      expect([source.version, notice, lines.length]).toEqual([
        packed.audit.version,
        Option.none(),
        1,
      ]);
    }).pipe(as("ana")),
  );
});
