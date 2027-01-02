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
import { day, percent, quantity, show, unit } from "../../../core/tests/catalogue/fixtures.ts";
import { newProduct } from "../catalogue/fixtures.ts";
import { refusalOf, takeEvents } from "../sales/fixtures.ts";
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

    it.effect("drafts a bill and puts it into effect at once, or does neither", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const variantId = yield* newMade("Table");
        const { variantId: leg } = yield* newProduct("Leg");
        const input = { variantId, quantity: quantity("1"), activate: { from: day("1970-02-01") } };
        expect(
          yield* refusalsOf(
            bills.create(input),
            bills.create({ ...input, components: [{ variantId, quantity: quantity("1") }] }),
          ),
        ).toEqual(["manufacturing.no-components", "manufacturing.cycle"]);
        const active = yield* bills.create({
          ...input,
          components: [{ variantId: leg, quantity: quantity("4") }],
        });
        expect([active.status, active.revision, active.validFrom]).toEqual([
          "active",
          1,
          Option.some(day("1970-02-01")),
        ]);
        expect(same(yield* bills.get(active.id), active)).toBe(true);
        expect(Array.map(yield* takeEvents(BillOfMaterialsEvent), ({ type }) => type)).toEqual([
          "manufacturing.bill-of-materials.created",
          "manufacturing.bill-of-materials.activated",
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

    it.effect("answers for a day what a variant takes, costs and goes into", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const table = yield* newMade("Table");
        const frame = yield* newMade("Frame");
        const rail = yield* newMade("Rail");
        const { variantId: steel } = yield* newProduct("Steel", { baseUnit: unit("MTR") });
        const { variantId: wood } = yield* newProduct("Wood", { baseUnit: unit("MTR") });
        const names = { [table]: "table", [frame]: "frame", [rail]: "rail", [steel]: "steel" };
        const madeFrom = Effect.fnUntraced(function* (
          variantId: Product.VariantId,
          components: BillOfMaterials.Components,
          days: BillOfMaterials.ActivateInput = {},
        ) {
          const { id } = yield* bills.create({ variantId, quantity: quantity("1"), components });
          return yield* bills.activate(id, days);
        });
        const top = yield* madeFrom(table, [{ variantId: frame, quantity: quantity("1") }]);
        const middle = yield* madeFrom(frame, [
          { variantId: rail, quantity: quantity("4"), scrap: percent("10") },
        ]);
        const bottom = yield* madeFrom(rail, [
          { variantId: steel, quantity: quantity("150", "CMT") },
        ]);
        // From July, rails are made of wood, or else of steel.
        const wooden = yield* madeFrom(
          rail,
          [
            {
              variantId: wood,
              quantity: quantity("2", "MTR"),
              alternates: [{ variantId: steel, quantity: quantity("1", "MTR") }],
            },
          ],
          { from: day("1970-07-01") },
        );

        const three = { variantId: table, quantity: quantity("3") };
        const linesOn = (on: string) =>
          Effect.map(bills.explode({ ...three, on: day(on) }), ({ lines }) =>
            Array.map(lines, (line) => show(line.quantity)),
          );
        expect(yield* linesOn("1970-06-30")).toEqual(["3 EA", "14 EA", "21 MTR"]);
        expect(yield* linesOn("1970-07-01")).toEqual(["3 EA", "14 EA", "28 MTR"]);
        const near = yield* bills.explode({ ...three, depth: "one" });
        expect([near.on, near.billOfMaterialsId, near.lines.length]).toEqual([
          day("1970-01-01"),
          top.id,
          1,
        ]);
        // 4.4 rails of 1.5 m at 10 a metre.
        const { unitCost } = yield* bills.rollUpCost({ variantId: table });
        expect(show(unitCost)).toBe("66 AUD");
        const planned = yield* bills.rollUpCost({
          variantId: rail,
          billOfMaterialsId: wooden.id,
        });
        expect(show(planned.unitCost)).toBe("20 AUD");

        const usesOn = (on: string, depth: "all" | "one" = "all") =>
          Effect.map(bills.whereUsed({ variantId: steel, on: day(on), depth }), ({ uses }) =>
            Array.map(uses, ({ level, variantId, billOfMaterialsId, isAlternate }) => [
              level,
              names[variantId],
              billOfMaterialsId,
              isAlternate,
            ]),
          );
        const above = [
          [2, "frame", middle.id, false],
          [3, "table", top.id, false],
        ];
        expect(yield* usesOn("1970-06-30")).toEqual([[1, "rail", bottom.id, false], ...above]);
        expect(yield* usesOn("1970-07-01")).toEqual([[1, "rail", wooden.id, true], ...above]);
        expect(yield* usesOn("1970-06-30", "one")).toEqual([[1, "rail", bottom.id, false]]);

        expect(
          yield* refusalsOf(
            bills.explode({ ...three, variantId: steel }),
            bills.explode({ ...three, billOfMaterialsId: middle.id }),
            bills.explode({ ...three, on: day("1969-12-31") }),
          ),
        ).toEqual(["manufacturing.no-bill", "NotFound", "manufacturing.no-bill"]);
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
