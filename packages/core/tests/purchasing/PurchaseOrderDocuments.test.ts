import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as Address from "../../src/Address.ts";
import * as Company from "../../src/Company.ts";
import * as Country from "../../src/Country.ts";
import * as Document from "../../src/Document.ts";
import * as Id from "../../src/Id.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Localisation from "../../src/Localisation.ts";
import * as Money from "../../src/Money.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";
import * as Party from "../../src/party/Party.ts";
import * as PartySnapshot from "../../src/party/PartySnapshot.ts";
import * as PurchaseOrder from "../../src/purchasing/PurchaseOrder.ts";
import * as PurchaseOrderDocument from "../../src/purchasing/PurchaseOrderDocument.ts";
import * as PurchaseOrderDocuments from "../../src/purchasing/PurchaseOrderDocuments.ts";
import * as PurchaseOrders from "../../src/purchasing/PurchaseOrders.ts";
import { as, AUD, day, decimal, money, percent, quantity } from "../catalogue/fixtures.ts";
import { implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";

const AU = Country.CountryCode.make("AU");
const idOf = (last: string) => `0190a6e4-1c2d-7abc-8def-00000000000${last}`;
const at = DateTime.makeUnsafe(0);
const mark = Option.some({ at, by: "ana", reason: Option.some("SECRET reason") });

const snapshotOf = (name: string) =>
  new PartySnapshot.PartySnapshot({
    partyId: Party.PartyId.make(idOf("7")),
    displayName: name,
    legalName: `${name} Ltd`,
    address: Option.some(
      new Address.Address({
        lines: [`${name} House`],
        locality: Option.none(),
        subdivision: Option.none(),
        postcode: Option.none(),
        country: AU,
      }),
    ),
    addressLines: [`${name} House`],
    identifiers: [],
    email: Option.none(),
    phone: Option.none(),
    capturedAt: at,
  });

const places = Layer.succeed(PurchaseOrderDocuments.DeliveryPlaces, {
  find: (_, destination) =>
    Effect.succeed(
      Match.value(destination).pipe(
        Match.when({ _tag: "Warehouse", warehouseId: "sydney" }, () => ({
          name: "Sydney",
          address: snapshotOf("Dock").address,
        })),
        Match.option,
      ),
    ),
});

const services = PurchaseOrderDocuments.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.effect(
        PurchaseOrders.PurchaseOrders,
        implementationOf<PurchaseOrders.Service>("PurchaseOrders"),
      ),
      Company.layerMemory,
      Document.layerUnbranded,
      Localisation.layerDefault,
      places,
    ),
  ),
  Layer.provideMerge(Layer.merge(StandIn.layer, Id.layerSequential)),
);

/** A sent order for eight of ten mugs, with everything that is not the supplier's business on it. */
const orderWith = Effect.fnUntraced(function* (wanted: Partial<PurchaseOrder.PurchaseOrder> = {}) {
  const { id: companyId } = yield* Company.create({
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
  const line = new PurchaseOrder.OrderLine({
    ...fieldsOf(yield* sampleOf(PurchaseOrder.OrderLine)),
    supplierSku: Option.some("MUG-1"),
    description: "Mug",
    note: Option.none(),
    quantity: quantity("8"),
    cancelled: decimal("2"),
    unitPrice: money("1.125"),
    discount: Option.some(percent("10")),
    freight: Option.none(),
    total: money("8.1"),
    taxCategory: Option.some("SECRET category"),
    expectedOn: Option.none(),
  });
  const sample = yield* sampleOf(PurchaseOrder.PurchaseOrder);

  return new PurchaseOrder.PurchaseOrder({
    ...fieldsOf(sample),
    companyId,
    number: NumberSequence.DocumentNumber.make("PO-7"),
    supplier: snapshotOf("Mugs"),
    supplierReference: Option.none(),
    deliverTo: Option.some({ _tag: "Warehouse", warehouseId: "sydney" }),
    shipTo: Option.none(),
    currency: AUD,
    orderedOn: day("2027-01-02"),
    expectedOn: Option.some(day("2027-02-01")),
    department: Option.some("SECRET department"),
    costCentre: Option.some("SECRET cost centre"),
    lines: [line],
    totals: { subtotal: money("8.1"), freight: money("0"), total: money("8.1") },
    status: "sent",
    sent: mark,
    rejected: mark,
    amendments: [
      { revision: 2, made: { at, by: "ana", reason: Option.some("SECRET change") }, changes: [] },
    ],
    ...wanted,
  });
});

/** What an order prints. */
const print = Effect.fnUntraced(function* (order: PurchaseOrder.PurchaseOrder) {
  const { answer } = yield* StandIn;
  yield* Ref.set(answer, order);
  return yield* PurchaseOrderDocuments.PurchaseOrderDocuments.use((each) => each.get(order.id));
});

const encode = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(PurchaseOrderDocument.PurchaseOrderDocument.schema)),
);

layer(services, { buildPerTest: true })("a printed purchase order", (it) => {
  it.effect("says what the supplier needs, and nothing of the company's own business", () =>
    Effect.gen(function* () {
      const printed = yield* print(yield* orderWith());
      expect(printed).toMatchObject({
        type: "purchase-order",
        title: "Purchase order",
        number: Option.some("PO-7"),
        notice: Option.none(),
        revision: 2,
        issuer: { name: "Clay Pty Ltd" },
        recipient: Option.some({ name: "Mugs", addressLines: ["Mugs House"] }),
        deliverTo: Option.some({ name: "Sydney", addressLines: ["Dock House"] }),
        orderedOn: { text: "2 January 2027" },
        totals: { total: { text: "$8.10" } },
      });
      const written = Array.map(printed.lines, (line) => [
        line.position,
        line.quantity.text,
        Option.map(line.cancelled, ({ text }) => text),
        line.unitPrice.text,
        Option.map(line.discount, ({ text }) => text),
        line.total.text,
      ]);
      expect(written).toEqual([
        [1, "8 EA", Option.some("2 EA"), "$1.125", Option.some("10%"), "$8.10"],
      ]);
      expect(yield* encode(printed)).not.toContain("SECRET");
    }).pipe(as("ana")),
  );

  it.effect("is a draft until it is sent, whoever approved it", () =>
    Effect.gen(function* () {
      const approved = yield* print(yield* orderWith({ status: "approved", sent: Option.none() }));
      const cancelled = yield* print(yield* orderWith({ status: "cancelled", cancelled: mark }));
      expect([approved.notice, cancelled.notice]).toEqual([
        Option.some("Draft"),
        Option.some("Cancelled"),
      ]);
    }).pipe(as("ana")),
  );

  it.effect("goes to the customer as they were, and nowhere when that is not known", () =>
    Effect.gen(function* () {
      const { supplierId: partyId } = yield* orderWith();
      const shipped = yield* print(
        yield* orderWith({
          deliverTo: Option.some({ _tag: "Customer", partyId }),
          shipTo: Option.some(snapshotOf("Bo")),
        }),
      );
      const lost = yield* print(
        yield* orderWith({ deliverTo: Option.some({ _tag: "Warehouse", warehouseId: "gone" }) }),
      );
      expect([shipped.deliverTo, lost.deliverTo]).toEqual([
        Option.some({ name: "Bo", addressLines: ["Bo House"] }),
        Option.none(),
      ]);
    }).pipe(as("ana")),
  );
});
