/** What requisitions do, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PurchaseRequisitionEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitionEvent";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import {
  as,
  at,
  decide,
  lineFor,
  money,
  newRange,
  newSupplier,
  quantity,
  refusalOf,
  rule,
  show,
  sydney,
  takeEvents,
} from "./fixtures.ts";
import * as Settling from "../settling.fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const desks = (amount: string, price = "400") => ({
  description: "Desk",
  quantity: quantity(amount),
  estimatedPrice: money(price),
});

/** Registers the cases over one storage. */
export const requisitionsSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("Requisitions", storage, (test) => {
    test("estimate a variant by its best offer, and total what is asked for", () =>
      Effect.gen(function* () {
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        const { clay, mug } = yield* newRange();
        const made = yield* requisitions.create({
          department: "studio",
          lines: [lineFor(mug, "10"), desks("2")],
        });
        expect(made).toMatchObject({ number: "PR-0001", status: "draft", source: "manual" });
        expect(made.requester.id).toBe("ana");
        expect(at(made, 0)).toMatchObject({
          description: "Mug",
          supplierId: Option.some(clay),
          estimatedPrice: Option.some(money("4")),
        });
        expect(show(made.total)).toBe("840 AUD");
        const less = yield* requisitions.updateLine(made.id, at(made, 1).id, {
          quantity: quantity("1"),
          description: "Standing desk",
        });
        expect([show(less.total), at(less, 1).description]).toEqual(["440 AUD", "Standing desk"]);
        expect(
          yield* refusalOf(
            requisitions.updateLine(made.id, at(made, 0).id, { description: "Cup" }),
          ),
        ).toBe("ValidationError");
        const rest = yield* requisitions.removeLine(made.id, at(made, 0).id);
        expect(show(rest.total)).toBe("400 AUD");
      }));

    test("ask for approval on submission, and move as the decision says", () =>
      Effect.gen(function* () {
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        yield* newRange();
        const { id } = yield* requisitions
          .create({ lines: [desks("3")], justification: "New hires" })
          .pipe(as("lee"));
        const submitted = yield* requisitions.submit(id, "Before March").pipe(as("lee"));
        expect(submitted.status).toBe("submitted");
        expect(yield* refusalOf(requisitions.addLine(id, desks("1")))).toBe("InvalidTransition");

        yield* decide(submitted, "reject");
        const rejected = yield* requisitions.get(id);
        expect(rejected.status).toBe("rejected");
        expect(Option.map(rejected.rejected, ({ by }) => by)).toEqual(Option.some("bo"));

        // Revised and submitted again, it is another request.
        yield* requisitions.revise(id).pipe(as("lee"));
        yield* requisitions
          .updateLine(id, at(rejected, 0).id, { estimatedPrice: Option.some(money("350")) })
          .pipe(as("lee"));
        const again = yield* requisitions.submit(id).pipe(as("lee"));
        expect(again.submission).not.toEqual(submitted.submission);
        yield* decide(again, "approve");
        expect(yield* requisitions.get(id)).toMatchObject({
          status: "approved",
          rejected: Option.none(),
        });
        const events = yield* takeEvents(PurchaseRequisitionEvent);
        expect(
          Array.map(events, ({ type }) => type.replace("purchasing.requisition.", "")),
        ).toEqual([
          "created",
          "submitted",
          "rejected",
          "updated",
          "updated",
          "submitted",
          "approved",
        ]);
      }));

    test("are approved at once when the policy asks for nobody", () =>
      Effect.gen(function* () {
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        yield* newRange();
        const { id } = yield* requisitions.create({ lines: [desks("1")] });
        expect((yield* requisitions.submit(id)).status).toBe("approved");
      }));

    test("settle the dimensions of their lines as they are submitted", () =>
      Effect.gen(function* () {
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        const { clay } = yield* newRange();
        const submitted = Effect.fnUntraced(function* (amount: string) {
          const { id } = yield* requisitions.create({
            deliverTo: sydney,
            lines: [{ ...desks(amount), supplierId: clay }],
          });
          expect(yield* refusalOf(Settling.refused(requisitions.submit(id)))).toBe(
            "dimensions.required",
          );
          return yield* Settling.settled(requisitions.submit(id));
        });
        const small = yield* submitted("1");
        const large = yield* submitted("3");
        expect(
          Array.map([small, large], ({ result }) => [result.status, at(result, 0).dimensions]),
        ).toEqual([
          ["approved", { "cost-centre": Settling.head }],
          ["submitted", { "cost-centre": Settling.head }],
        ]);
        expect(small.asked).toMatchObject([
          {
            documentType: "purchasing.requisition",
            sources: { warehouse: [{ entityKind: "Warehouse", entityId: "SYD" }] },
            lines: [{ sources: { party: [{ entityKind: "Party", entityId: clay }] } }],
          },
        ]);
      }));

    test("take back what they asked for when they are revised or closed", () =>
      Effect.gen(function* () {
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        yield* newRange();
        const { id } = yield* requisitions.create({ lines: [desks("3")] });
        const waiting = yield* requisitions.submit(id);
        expect((yield* requisitions.revise(id)).status).toBe("draft");
        expect(yield* refusalOf(rule(waiting, "approve"))).toBe("InvalidTransition");
        yield* requisitions.submit(id);
        const closed = yield* requisitions.close(id, "No budget");
        expect(closed.status).toBe("closed");
        expect(Option.flatMap(closed.closed, ({ reason }) => reason)).toEqual(
          Option.some("No budget"),
        );
        yield* requisitions.archive(id);
        expect(yield* refusalOf(requisitions.revise(id))).not.toBe("Accepted");
        expect((yield* requisitions.restore(id)).status).toBe("closed");
      }));

    test("are not submitted without a line, or without what each costs", () =>
      Effect.gen(function* () {
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        yield* newRange();
        const { id } = yield* requisitions.create({});
        expect(yield* refusalOf(requisitions.submit(id))).toBe("purchasing.no-lines");
        yield* requisitions.addLine(id, { description: "A shed", quantity: quantity("1") });
        expect(yield* refusalOf(requisitions.submit(id))).toBe("purchasing.no-estimate");
        expect(
          yield* refusalOf(
            requisitions.addLine(id, {
              description: "A roof",
              quantity: quantity("1"),
              estimatedPrice: money("-1"),
            }),
          ),
        ).toBe("ValidationError");
      }));

    test("refuse a version that is not the last", () =>
      Effect.gen(function* () {
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        yield* newRange();
        const { id, audit } = yield* requisitions.create({ lines: [desks("1")] });
        yield* requisitions.update(id, { department: Option.some("office") }, audit.version);
        expect(yield* refusalOf(requisitions.submit(id, undefined, audit.version))).toBe(
          "ConcurrencyConflict",
        );
      }));

    test("are found by who asked, and by who needs, supplies or receives them", () =>
      Effect.gen(function* () {
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        const { clay, kiln, mug } = yield* newRange();
        const other = yield* newSupplier("Other Pty Ltd");
        const supplied = yield* requisitions.create({ lines: [lineFor(mug)] });
        const received = yield* requisitions
          .create({
            deliverTo: sydney,
            lines: [{ ...desks("1"), deliverTo: { _tag: "Customer", partyId: kiln } }],
          })
          .pipe(as("lee"));
        const needed = yield* requisitions.create({ requestedForId: other });
        const idsOf = (query: Parameters<typeof requisitions.find>[0]) =>
          Effect.map(requisitions.find(query), ({ items }) => Array.map(items, ({ id }) => id));
        expect(yield* idsOf({ partyIds: [clay] })).toEqual([supplied.id]);
        expect(yield* idsOf({ partyIds: [kiln, other] })).toEqual([received.id, needed.id]);
        expect(yield* idsOf({ requesterIds: ["lee"] })).toEqual([received.id]);
        expect(yield* idsOf({ eq: { status: "draft" }, requesterIds: [] })).toEqual([]);
        expect((yield* Actor.current).id).toBe("ana");
      }));
  });
