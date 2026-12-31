/** What is suggested to order, whatever stores its data. */
import { expect } from "vite-plus/test";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Schema from "effect/Schema";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as PurchasingSubscriber from "../../src/purchasing/PurchasingSubscriber.ts";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as Suggestion from "@thomasfosterau/effect-biz/purchasing/Suggestion";
import {
  as,
  at,
  day,
  decimal,
  first,
  handleAll,
  lineFor,
  money,
  newProduct,
  newRange,
  newSupplier,
  quantity,
  refusalOf,
  show,
  sydney,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const need = (
  { variantId }: { readonly variantId: Product.VariantId },
  amount: string,
  rest: Partial<Suggestion.Need> = {},
): Suggestion.Need => ({ variantId, warehouseId: "SYD", quantity: quantity(amount), ...rest });

const idsOf = (suggestions: ReadonlyArray<Suggestion.Suggestion>) =>
  Array.map(suggestions, ({ id }) => id);

const RanLow = DomainEvent.make(
  "test.warehouse.ran-low",
  Schema.Struct({ companyId: Tenancy.CompanyId, need: Suggestion.Need }),
);

/** Registers the cases over one storage. */
export const replenishmentSuite = <Failure>(storage: Storage<Failure>): void => {
  suite("Replenishment", storage, (test) => {
    test("suggests at least the minimum in multiples, and the last day to order", () =>
      Effect.gen(function* () {
        const replenishment = yield* Replenishment.Replenishment;
        const terms = yield* SupplierProducts.SupplierProducts;
        const { clay, mug, nib } = yield* newRange();
        const { items } = yield* terms.find({
          eq: { variantId: mug.variantId, supplierId: clay },
        });
        yield* terms.update(first(items).id, {
          minimumQuantity: Option.some(decimal("20")),
          multiple: Option.some(decimal("8")),
        });
        const lone = yield* newProduct("Glaze");
        const made = yield* replenishment.suggest({
          run: "monday",
          needs: [
            need(mug, "5", { neededBy: day("1970-01-05") }),
            need(nib, "30", { neededBy: day("1970-03-01") }),
            need(lone, "1"),
          ],
        });
        expect(
          Array.map(made, ({ proposed }) =>
            Option.getOrNull(
              Option.map(proposed, (offer) => [
                offer.supplierId === clay,
                show(offer.quantity),
                show(offer.total),
                Option.getOrNull(offer.orderBy),
                Option.getOrNull(offer.expectedOn),
                offer.isLate,
              ]),
            ),
          ),
        ).toEqual([
          [true, "24 EA", "96 AUD", "1969-12-29", "1970-01-08", true],
          [true, "3 DZN", "72 AUD", "1970-02-19", "1970-01-11", false],
          null,
        ]);
      }));

    test("suggests once for each run, and a later run replaces what is open", () =>
      Effect.gen(function* () {
        const replenishment = yield* Replenishment.Replenishment;
        const { mug } = yield* newRange();
        const suggest = (run: string, amount: string) =>
          replenishment.suggest({ run, needs: [need(mug, amount), need(mug, "99")] });
        const [made] = [first(yield* suggest("monday", "5"))];
        expect(yield* suggest("monday", "7")).toEqual([]);
        const next = first(yield* suggest("tuesday", "8"));
        expect([next.id === made.id, next.run, show(next.quantity)]).toEqual([
          true,
          "tuesday",
          "8 EA",
        ]);
        yield* replenishment.dismiss({ ids: [next.id], reason: "Enough of them" });
        expect(yield* suggest("tuesday", "8")).toEqual([]);
        // What was dismissed stays so, and is suggested anew.
        const anew = first(yield* suggest("wednesday", "8"));
        expect(anew.id).not.toBe(made.id);
        expect((yield* replenishment.find({ eq: { status: "dismissed" } })).items).toHaveLength(1);
        expect(yield* refusalOf(replenishment.accept({ ids: [next.id] }))).toBe(
          "InvalidTransition",
        );
      }));

    test("groups by supplier and warehouse, and accepts each group as one draft order", () =>
      Effect.gen(function* () {
        const replenishment = yield* Replenishment.Replenishment;
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const terms = yield* SupplierProducts.SupplierProducts;
        const { clay, kiln, mug, nib } = yield* newRange();
        const bowl = yield* newProduct("Bowl");
        yield* terms.create({
          supplierId: kiln,
          variantId: bowl.variantId,
          prices: [{ price: money("9"), validity: { from: day("1960-01-01") } }],
        });
        const made = yield* replenishment.suggest({
          run: "monday",
          needs: [
            need(mug, "5"),
            need(nib, "12"),
            need(bowl, "2"),
            need(mug, "1", { warehouseId: "PER" }),
          ],
        });
        const { items } = yield* replenishment.suggestions();
        expect(
          Array.map(items, ({ supplierId, warehouseId, total, suggestions }) => [
            warehouseId,
            Option.contains(supplierId, clay) ? "clay" : "kiln",
            Option.getOrNull(Option.map(total, show)),
            suggestions.length,
          ]),
        ).toEqual([
          ["PER", "clay", "4 AUD", 1],
          ["SYD", "clay", "44 AUD", 2],
          ["SYD", "kiln", "18 AUD", 1],
        ]);
        expect(yield* refusalOf(replenishment.accept({ ids: idsOf(made) }).pipe(as("lee")))).toBe(
          "Forbidden",
        );
        const accepted = yield* replenishment.accept({ ids: idsOf(made) });
        const drafts = (yield* orders.find({})).items;
        expect(
          Array.map(drafts, (order) => [
            order.supplierId === clay ? "clay" : "kiln",
            Array.map(order.lines, (line) => show(line.quantity)),
          ]),
        ).toEqual([
          ["clay", ["5 EA", "1 DZN"]],
          ["kiln", ["2 EA"]],
          ["clay", ["1 EA"]],
        ]);
        expect(Array.map(accepted, ({ orderId }) => Option.getOrNull(orderId))).toEqual([
          at({ lines: drafts }, 0).id,
          at({ lines: drafts }, 0).id,
          at({ lines: drafts }, 1).id,
          at({ lines: drafts }, 2).id,
        ]);
        // Accepted again, nothing more is ordered.
        yield* replenishment.accept({ ids: idsOf(made) });
        expect((yield* orders.find({})).items).toHaveLength(3);
        expect((yield* replenishment.suggestions()).items).toEqual([]);
      }));

    test("accepts them as one requisition, for whoever may not order", () =>
      Effect.gen(function* () {
        const replenishment = yield* Replenishment.Replenishment;
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        const { mug, nib } = yield* newRange();
        const lone = yield* newProduct("Glaze");
        const made = yield* replenishment.suggest({
          run: "plan-7",
          source: "planning",
          needs: [
            need(mug, "5", { neededBy: day("1970-02-05") }),
            need(nib, "12", { neededBy: day("1970-02-01") }),
            need(lone, "1"),
          ],
        });
        expect(yield* refusalOf(replenishment.accept({ ids: idsOf(made) }))).toBe(
          "purchasing.no-price",
        );
        const [, , open] = yield* replenishment
          .accept({ ids: idsOf(made).slice(2), as: "requisition" })
          .pipe(
            as("lee"),
            Effect.andThen(replenishment.find({})),
            Effect.map(({ items }) => items),
          );
        expect(open).toMatchObject({ status: "accepted" });
        const { items } = yield* requisitions.find({ requesterIds: ["lee"] });
        expect(first(items)).toMatchObject({
          source: "planning",
          lines: [{ description: "Glaze" }],
        });
      }));

    test("hears from the warehouse that something ran low", () =>
      Effect.gen(function* () {
        const replenishment = yield* Replenishment.Replenishment;
        const unitOfWork = yield* UnitOfWork.UnitOfWork;
        const recorder = yield* EventRecorder.EventRecorder;
        const { mug } = yield* newRange();
        const companyId = yield* Tenancy.currentCompany;
        yield* UnitOfWork.within(
          unitOfWork,
          recorder.record(
            RanLow.of({
              aggregate: { kind: "Stock", id: mug.variantId, version: 1 },
              payload: { companyId, need: need(mug, "5") },
            }),
          ),
        );
        yield* handleAll(
          yield* PurchasingSubscriber.recordNeeds(
            "test.record-needs",
            [RanLow],
            ({ eventId, payload }) => [
              { companyId: payload.companyId, run: eventId, needs: [payload.need] },
            ],
          ),
        );
        expect((yield* replenishment.find({ eq: { status: "open" } })).items).toHaveLength(1);
      }));
  });

  suite("Merged parties", storage, (test) => {
    test("take purchasing's documents with them", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        const requests = yield* RequestsForQuotation.RequestsForQuotation;
        const replenishment = yield* Replenishment.Replenishment;
        const { clay, mug } = yield* newRange();
        const owner = yield* newSupplier("Clay Holdings Pty Ltd");
        const order = yield* orders.create({ supplierId: clay, lines: [lineFor(mug)] });
        const shipped = yield* orders.create({
          supplierId: owner,
          deliverTo: { _tag: "Customer", partyId: clay },
        });
        const requisition = yield* requisitions.create({
          deliverTo: sydney,
          lines: [lineFor(mug)],
        });
        const request = yield* requests.create({ supplierIds: [clay], lines: [lineFor(mug)] });
        yield* requests.send(request.id);
        yield* requests.quote(request.id, {
          supplierId: clay,
          lines: [{ lineId: at(request, 0).id, unitPrice: money("4") }],
        });
        yield* replenishment.suggest({ run: "monday", needs: [need(mug, "5")] });
        yield* parties.merge(owner, [clay]);
        yield* handleAll(yield* PurchasingSubscriber.repointMerged);

        const moved = yield* orders.get(order.id);
        expect([moved.supplierId, moved.supplier.partyId]).toEqual([owner, owner]);
        expect(moved.supplier.displayName).toBe(order.supplier.displayName);
        const { deliverTo, shipTo } = yield* orders.get(shipped.id);
        expect(deliverTo).toEqual(Option.some({ _tag: "Customer", partyId: owner }));
        expect(Option.map(shipTo, ({ partyId }) => partyId)).toEqual(Option.some(owner));
        expect(at(yield* requisitions.get(requisition.id), 0).supplierId).toEqual(
          Option.some(owner),
        );
        const { supplierIds, quotes } = yield* requests.get(request.id);
        expect([supplierIds, first(quotes).supplierId]).toEqual([[owner], owner]);
        const [open] = (yield* replenishment.find({ supplierIds: [owner] })).items;
        expect(open).toMatchObject({ proposed: { value: { supplierId: owner } } });
      }));
  });
};
