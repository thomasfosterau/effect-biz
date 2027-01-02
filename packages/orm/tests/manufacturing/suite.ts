import { layer } from "@effect/vitest";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as BillOfMaterialsEvent from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterialsEvent";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import {
  day,
  newProduct,
  percent,
  quantity,
  unit,
} from "../../../core/tests/catalogue/fixtures.ts";
import { refusalOf, takeEvents } from "../../../core/tests/sales/fixtures.ts";
import type { On } from "../databases.ts";
import { Drawing, inCompany, newMade, servicesOn } from "./fixtures.ts";

/** Whether two bills say the same: `1` is `1.0`. */
const same = Schema.toEquivalence(BillOfMaterials.BillOfMaterials);

const revisionsOf = Array.map(({ revision }: BillOfMaterials.BillOfMaterials) => revision);

const refusalsOf = <R>(...calls: ReadonlyArray<Effect.Effect<unknown, BizError.BizError, R>>) =>
  Effect.forEach(calls, (call) => refusalOf(call), { concurrency: 1 });

/** Drafts a bill for one of a variant, made from one of each of others. */
const drafted = (variantId: Product.VariantId, ...parts: ReadonlyArray<Product.VariantId>) =>
  BillsOfMaterials.BillsOfMaterials.use((bills) =>
    bills.create({
      variantId,
      quantity: quantity("1"),
      components: Array.map(parts, (part) => ({ variantId: part, quantity: quantity("1") })),
    }),
  );

/** Every rule of stored bills of materials, on one database. */
export const manufacturingSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`bills of materials, ${name}`, (it) => {
    it.effect("drafts a bill, puts it into effect, and has the next revision take over", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const variantId = yield* newMade("Table");
        const { variantId: leg } = yield* newProduct("Leg");
        const { variantId: pole } = yield* newProduct("Pole", { baseUnit: unit("MTR") });
        const { variantId: glue } = yield* newProduct("Glue", { baseUnit: unit("LTR") });
        const empty = yield* bills.create({
          variantId,
          quantity: quantity("10"),
          extensions: { [Drawing.namespace]: { sheet: "A1" } },
        });
        expect([empty.status, empty.revision]).toEqual(["draft", 1]);
        expect(yield* refusalOf(bills.activate(empty.id))).toBe("manufacturing.no-components");

        const draft = yield* bills.update(
          empty.id,
          {
            components: [
              {
                variantId: leg,
                quantity: quantity("40"),
                alternates: [{ variantId: pole, quantity: quantity("2800", "CMT") }],
                operation: "ASSEMBLE",
              },
              { variantId: glue, quantity: quantity("250", "MLT"), scrap: percent("5") },
            ],
            note: Option.some("Four legs"),
          },
          1,
        );
        const active = yield* bills.activate(draft.id, {}, 2);
        expect([active.status, active.validFrom, active.validUntil]).toEqual([
          "active",
          Option.some(day("1970-01-01")),
          Option.none(),
        ]);
        expect(active.extensions).toEqual(empty.extensions);
        expect(same(yield* bills.get(active.id), active)).toBe(true);
        expect(
          yield* refusalsOf(
            bills.update(active.id, { note: Option.none() }),
            bills.archive(active.id),
            bills.retire(active.id, 1),
          ),
        ).toEqual(["InvalidTransition", "InvalidTransition", "ConcurrencyConflict"]);

        const next = yield* bills.revise(active.id);
        expect([next.status, next.revision, next.validFrom]).toEqual(["draft", 2, Option.none()]);
        // A component keeps its id, so that two revisions can be told apart line by line.
        expect(next.components).toEqual(active.components);
        const june = day("1970-06-01");
        yield* bills.activate(next.id, { from: june, until: day("1970-06-30") });
        const { items } = yield* bills.find({ eq: { variantId, status: "active" } });
        const revisionOn = (on: string) =>
          Option.map(BillOfMaterials.inEffect(items, day(on)), ({ revision }) => revision);
        expect(Array.map(["1970-05-31", "1970-06-01", "1970-07-01"], revisionOn)).toEqual([
          Option.some(1),
          Option.some(2),
          Option.some(1),
        ]);
        const extended = yield* bills.activate(next.id, { from: june });
        expect(extended.validUntil).toEqual(Option.none());

        yield* bills.retire(next.id);
        expect(yield* refusalOf(bills.activate(next.id))).toBe("InvalidTransition");
        expect(Audit.isArchived(yield* bills.archive(next.id))).toBe(true);
        expect(Audit.isArchived(yield* bills.restore(next.id))).toBe(false);
        const recorded = yield* takeEvents(BillOfMaterialsEvent);
        expect(
          Array.map(recorded, ({ type }) => type.replace("manufacturing.bill-of-materials.", "")),
        ).toEqual([
          "created",
          "created",
          "updated",
          "activated",
          "activated",
          "activated",
          "retired",
          "archived",
          "restored",
        ]);
      }).pipe(inCompany),
    );

    it.effect("finds the bills that use a variant, as a component or in place of one", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const table = yield* newMade("Table");
        const chair = yield* newMade("Chair");
        const { variantId: leg } = yield* newProduct("Leg");
        const { variantId: pole } = yield* newProduct("Pole");
        const first = yield* drafted(table, leg);
        const second = yield* bills.create({
          variantId: chair,
          quantity: quantity("1"),
          components: [
            {
              variantId: leg,
              quantity: quantity("4"),
              alternates: [{ variantId: pole, quantity: quantity("1") }],
            },
          ],
        });
        const using = (variantId: Product.VariantId) =>
          Effect.map(bills.find({ componentVariantIds: [variantId] }), ({ items }) =>
            Array.map(items, ({ id }) => id).toSorted(),
          );
        expect(yield* using(leg)).toEqual([first.id, second.id].toSorted());
        expect(yield* using(pole)).toEqual([second.id]);
        yield* bills.update(second.id, { components: [] });
        expect([yield* using(leg), yield* using(pole)]).toEqual([[first.id], []]);
      }).pipe(inCompany),
    );

    it.effect("refuses a bill that would be part of itself, however far down", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const table = yield* newMade("Table");
        const frame = yield* newMade("Frame");
        const leg = yield* newMade("Leg");
        const { variantId: pole } = yield* newProduct("Pole");
        const top = yield* drafted(table, frame, leg);
        yield* bills.activate(top.id, { until: day("1970-06-30") });
        const middle = yield* drafted(frame, pole);
        yield* bills.update(middle.id, {
          components: [
            {
              variantId: pole,
              quantity: quantity("1"),
              alternates: [{ variantId: leg, quantity: quantity("1") }],
            },
          ],
        });
        // While the frame is a draft, nothing is made with it: a leg may be made from a frame.
        const bottom = yield* drafted(leg, frame);
        yield* bills.activate(middle.id);
        expect(
          yield* refusalsOf(
            bills.activate(bottom.id),
            bills.update(bottom.id, { components: [] }),
            drafted(leg, pole, frame),
            drafted(leg, leg),
          ),
        ).toEqual([
          "manufacturing.cycle",
          "Accepted",
          "manufacturing.cycle",
          "manufacturing.cycle",
        ]);
        // The table's bill is over by July.
        const later = yield* drafted(frame, table);
        expect(
          yield* refusalsOf(
            bills.activate(later.id, { from: day("1970-06-30") }),
            bills.activate(later.id, { from: day("1970-07-01") }),
          ),
        ).toEqual(["manufacturing.cycle", "Accepted"]);
      }).pipe(inCompany),
    );

    it.effect("numbers the revisions of each variant, also of bills drafted at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const table = yield* newMade("Table");
        const { variantId: leg } = yield* newProduct("Leg");
        const { id } = yield* drafted(table, leg);
        yield* bills.archive(id);
        const raced = yield* Effect.replicateEffect(drafted(table, leg), 3, {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        expect(Array.sort(revisionsOf(raced), O.Number)).toEqual([2, 3, 4]);
        expect((yield* drafted(yield* newMade("Chair"), leg)).revision).toBe(1);
        const { items } = yield* bills.find({
          eq: { variantId: table },
          sort: [{ field: "revision", direction: "desc" }],
        });
        expect(revisionsOf(items)).toEqual([4, 3, 2]);
      }).pipe(inCompany),
    );

    it.effect("is for what the catalogue has, and the host's own fields", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const table = yield* newMade("Table");
        const { id, variantId: leg } = yield* newProduct("Leg");
        const { id: bill } = yield* drafted(table, leg);
        expect(
          yield* refusalsOf(
            drafted(leg, table),
            bills.update(bill, {
              components: [{ variantId: leg, quantity: quantity("1", "KGM") }],
            }),
            bills.update(bill, { extensions: { "acme.unknown": {} } }),
            bills.get(BillOfMaterials.BillOfMaterialsId.make(id)),
          ),
        ).toEqual([
          "manufacturing.not-manufacturable",
          "catalogue.undefined-conversion",
          "ValidationError",
          "NotFound",
        ]);
      }).pipe(inCompany),
    );
  });
