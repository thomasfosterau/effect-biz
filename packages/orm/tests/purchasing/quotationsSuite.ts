/** What requests for quotation do, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import type * as RequestForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestForQuotation";
import * as RequestForQuotationEvent from "@thomasfosterau/effect-biz/purchasing/RequestForQuotationEvent";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import {
  as,
  at,
  day,
  decimal,
  first,
  lineFor,
  money,
  newRange,
  newSupplier,
  quantity,
  refusalOf,
  show,
  sydney,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const tower = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000001");

const usd = Currency.make("USD");

/** Mugs, nibs and a kiln that a requisition asks for, out to Clay, Kiln and one other. */
const asked = Effect.fnUntraced(function* () {
  const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
  const requests = yield* RequestsForQuotation.RequestsForQuotation;
  const range = yield* newRange();
  const other = yield* newSupplier("Other Pty Ltd");
  const { id: requisitionId } = yield* requisitions.create({
    department: "studio",
    deliverTo: sydney,
    lines: [
      { ...lineFor(range.mug, "10"), dimensions: { project: tower } },
      lineFor(range.nib, "12"),
      { description: "Small kiln", quantity: quantity("1"), estimatedPrice: money("900") },
    ],
  });
  yield* requisitions.submit(requisitionId);
  const requisition = yield* requisitions.get(requisitionId);

  return { ...range, other, requisitions, requests, requisition };
});

/** The same, sent. */
const sent = Effect.fnUntraced(function* () {
  const given = yield* asked();
  const { requests, clay, kiln, other } = given;
  const { id } = yield* requests.create({
    requisitions: [{ id: given.requisition.id }],
    supplierIds: [clay, kiln, other],
    deadline: day("1970-02-01"),
  });
  const request = yield* requests.send(id);

  return { ...given, id, request };
});

const quoteOf = (
  { quotes }: RequestForQuotation.RequestForQuotation,
  supplierId: Party.PartyId,
  { id }: Pick<RequestForQuotation.RfqLine, "id">,
) =>
  first(Array.filter(quotes, (quote) => quote.supplierId === supplierId && quote.lineId === id)).id;

/** Registers the cases over one storage. */
export const quotationsSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("Requests for quotation", storage, (test) => {
    test("rank quotes by what one costs landed, then by days, then by whom to turn to first", () =>
      Effect.gen(function* () {
        const { requests, id, request, clay, kiln, other } = yield* sent();
        const [mugs, nibs] = [at(request, 0), at(request, 1)];
        yield* requests.quote(id, {
          supplierId: clay,
          lines: [
            // 45 for ten with the freight.
            { lineId: mugs.id, unitPrice: money("4"), freight: money("5"), leadTimeDays: 9 },
            { lineId: nibs.id, unitPrice: money("2") },
          ],
        });
        yield* requests.quote(id, {
          supplierId: kiln,
          lines: [
            // 3 US dollars are 4.50, and they come sooner.
            { lineId: mugs.id, unitPrice: money("3", usd), leadTimeDays: 2 },
            { lineId: nibs.id, unitPrice: money("1"), validUntil: day("1969-12-31") },
          ],
        });
        yield* requests.quote(id, {
          supplierId: other,
          lines: [
            // Cheaper each, but only for forty.
            { lineId: mugs.id, unitPrice: money("4.4"), minimumQuantity: decimal("40") },
            { lineId: nibs.id, unitPrice: money("2") },
          ],
        });
        const compared = yield* requests.compare(id);
        const nameOf = (supplierId: Party.PartyId) =>
          supplierId === clay ? "clay" : supplierId === kiln ? "kiln" : "other";
        expect(
          Array.map(compared, ({ quotes }) =>
            Array.map(quotes, (quote) => [
              nameOf(quote.supplierId),
              show(quote.landedPrice),
              show(quote.total),
              show(quote.quantity),
              quote.isExpired,
            ]),
          ),
        ).toEqual([
          [
            ["other", "4.4 AUD", "176 AUD", "40 EA", false],
            ["kiln", "4.5 AUD", "30 USD", "10 EA", false],
            ["clay", "4.5 AUD", "45 AUD", "10 EA", false],
          ],
          [
            // Clay has terms for nibs, so they come before a stranger.
            ["clay", "2 AUD", "24 AUD", "12 EA", false],
            ["other", "2 AUD", "24 AUD", "12 EA", false],
            ["kiln", "1 AUD", "12 AUD", "12 EA", true],
          ],
          [],
        ]);
      }));

    test("award mixed suppliers as one draft order each", () =>
      Effect.gen(function* () {
        const { requests, requisitions, requisition, id, request, clay, kiln, mug } = yield* sent();
        const terms = yield* SupplierProducts.SupplierProducts;
        const [mugs, nibs, oven] = [at(request, 0), at(request, 1), at(request, 2)];
        yield* requests.quote(id, {
          supplierId: clay,
          lines: [
            { lineId: mugs.id, unitPrice: money("3.5"), leadTimeDays: 4 },
            { lineId: oven.id, unitPrice: money("850"), freight: money("60") },
          ],
        });
        const quoted = yield* requests.quote(id, {
          supplierId: kiln,
          lines: [{ lineId: nibs.id, unitPrice: money("2"), minimumQuantity: decimal("20") }],
        });
        yield* takeEvents(RequestForQuotationEvent);
        const wins = {
          shouldUpdateTerms: true,
          lines: [
            { lineId: mugs.id, quoteId: quoteOf(quoted, clay, mugs) },
            { lineId: nibs.id, quoteId: quoteOf(quoted, kiln, nibs) },
            { lineId: oven.id, quoteId: quoteOf(quoted, clay, oven) },
          ],
        };
        const made = yield* requests.award(id, wins);
        expect(
          Array.map(made, (order) => [
            order.status,
            order.supplierId === clay ? "clay" : "kiln",
            Option.getOrNull(order.department),
            Array.map(order.lines, (line) => [show(line.quantity), show(line.unitPrice)]),
            show(order.totals.total),
          ]),
        ).toEqual([
          [
            "draft",
            "clay",
            "studio",
            [
              ["10 EA", "3.5 AUD"],
              ["1 EA", "850 AUD"],
            ],
            "945 AUD",
          ],
          ["draft", "kiln", "studio", [["20 EA", "2 AUD"]], "40 AUD"],
        ]);
        expect(
          Array.map(made, ({ lines }) => Array.map(lines, ({ dimensions }) => dimensions)),
        ).toEqual([[{ project: tower }, {}], [{}]]);
        expect(Option.getOrNull(at(first(made), 0).expectedOn)).toBe("1970-01-05");
        const over = yield* requests.get(id);
        expect(over.status).toBe("closed");
        expect(
          Array.map(over.lines, ({ award }) => Option.map(award, ({ orderId }) => orderId)),
        ).toEqual([
          Option.some(at({ lines: made }, 0).id),
          Option.some(at({ lines: made }, 1).id),
          Option.some(at({ lines: made }, 0).id),
        ]);
        expect((yield* requisitions.get(requisition.id)).status).toBe("sourced");
        expect(
          Array.map(yield* takeEvents(RequestForQuotationEvent), ({ type }) =>
            type.replace("purchasing.rfq.", ""),
          ),
        ).toEqual(["awarded", "awarded", "closed"]);

        // Asked for again, nothing is ordered twice.
        expect(yield* requests.award(id, wins)).toEqual([]);
        const { items } = yield* terms.find({
          eq: { variantId: mug.variantId, supplierId: clay },
        });
        expect(Array.map(first(items).prices, ({ price }) => show(price))).toEqual([
          "4 AUD",
          "3.5 AUD",
        ]);
        expect(first(items).leadTimeDays).toEqual(Option.some(4));
      }));

    test("take quotes only of those asked, and award only what holds", () =>
      Effect.gen(function* () {
        const { requests, id, request, clay, mug } = yield* sent();
        const stranger = yield* newSupplier("Stranger Pty Ltd");
        const mugs = at(request, 0);
        const quote = (supplierId: Party.PartyId, validUntil = "1970-03-01") =>
          requests.quote(id, {
            supplierId,
            lines: [{ lineId: mugs.id, unitPrice: money("4"), validUntil: day(validUntil) }],
          });
        expect(yield* refusalOf(quote(stranger))).toBe("purchasing.not-invited");
        const stale = yield* quote(clay, "1969-01-01");
        const award = (of: RequestForQuotation.RequestForQuotation) =>
          requests.award(id, {
            lines: [{ lineId: mugs.id, quoteId: quoteOf(of, clay, mugs) }],
          });
        expect(yield* refusalOf(award(stale))).toBe("purchasing.quote-expired");
        const fresh = yield* quote(clay);
        expect(fresh.quotes).toHaveLength(1);
        expect(yield* refusalOf(award(stale))).toBe("NotFound");
        expect(yield* refusalOf(award(fresh).pipe(as("lee")))).toBe("Forbidden");
        expect(yield* award(fresh)).toHaveLength(1);
        expect(yield* refusalOf(quote(clay))).toBe("purchasing.already-awarded");
        expect(yield* refusalOf(requests.addLine(id, lineFor(mug)))).toBe("InvalidTransition");
      }));

    test("hold a requisition's lines until they are removed or the request is closed", () =>
      Effect.gen(function* () {
        const { requests, requisitions, requisition, clay } = yield* asked();
        const { id, lines } = yield* requests.create({
          requisitions: [{ id: requisition.id }],
        });
        const free = Effect.map(requisitions.get(requisition.id), (each) =>
          Array.map(each.lines, ({ rfqId }) => Option.isNone(rfqId)),
        );
        expect(yield* free).toEqual([false, false, false]);
        expect(yield* refusalOf(requests.create({ requisitions: [{ id: requisition.id }] }))).toBe(
          "purchasing.already-sourced",
        );
        expect(yield* refusalOf(requests.send(id))).toBe("purchasing.no-supplier");
        yield* requests.removeLine(id, at({ lines }, 1).id);
        expect(yield* free).toEqual([false, true, false]);
        yield* requests.update(id, { supplierIds: [clay] });
        expect((yield* requests.find({ supplierIds: [clay] })).items).toHaveLength(1);
        yield* requests.send(id);
        const closed = yield* requests.close(id, "Too late");
        expect(closed.status).toBe("closed");
        expect(yield* free).toEqual([true, true, true]);
        yield* requests.archive(id);
        yield* requests.restore(id);
      }));
  });
