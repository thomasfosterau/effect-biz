import { layer } from "@effect/vitest";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import type * as Explosion from "@thomasfosterau/effect-biz/manufacturing/Explosion";
import type * as LeadTime from "@thomasfosterau/effect-biz/manufacturing/LeadTime";
import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as RoutingEvent from "@thomasfosterau/effect-biz/manufacturing/RoutingEvent";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
import * as WorkCentreEvent from "@thomasfosterau/effect-biz/manufacturing/WorkCentreEvent";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import {
  day,
  decimal,
  money,
  percent,
  quantity,
  show,
} from "../../../core/tests/catalogue/fixtures.ts";
import { newProduct } from "../catalogue/fixtures.ts";
import { refusalOf, takeEvents } from "../sales/fixtures.ts";
import type { On } from "../databases.ts";
import { Capability, inCompany, newCentre, newMade, servicesOn } from "./fixtures.ts";

const sameCentre = Schema.toEquivalence(WorkCentre.WorkCentre);
const sameRouting = Schema.toEquivalence(Routing.Routing);

/** Every rule of stored work centres and routings, on one database. */
export const routingSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`routings, ${name}`, (it) => {
    it.effect("keeps a company's work centres, each with a code of its own", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const centres = yield* WorkCentres.WorkCentres;
        const saw = yield* centres.create({
          code: "SAW",
          name: "Saws",
          hoursPerDay: decimal("7.6"),
          rates: { labour: money("45") },
          extensions: { [Capability.namespace]: { widestCut: 300 } },
        });
        expect([saw.stations, show(saw.rates.overhead)]).toEqual([1, "0 AUD"]);
        const changed = yield* centres.update(
          saw.id,
          {
            stations: 2,
            efficiency: percent("80"),
            subdivision: Option.some("NSW"),
            rates: { machine: money("12.5") },
          },
          1,
        );
        expect(sameCentre(yield* centres.get(saw.id), changed)).toBe(true);
        expect([show(changed.rates.labour), show(changed.rates.machine)]).toEqual([
          "45 AUD",
          "12.5 AUD",
        ]);
        expect(changed.extensions).toEqual(saw.extensions);

        const foreign = { rates: { labour: money("1", Currency.make("USD")) } };
        const draft = { code: "saw", name: "Another", hoursPerDay: decimal("8") };
        yield* centres.archive(saw.id);
        expect([
          yield* refusalOf(centres.create(draft)),
          yield* refusalOf(centres.create({ ...draft, code: "SAND", ...foreign })),
          yield* refusalOf(centres.update(saw.id, { name: "Changed" })),
        ]).toEqual(["AlreadyExists", "manufacturing.currency", "InvalidTransition"]);
        yield* centres.restore(saw.id);
        expect(yield* refusalOf(centres.update(saw.id, foreign))).toBe("manufacturing.currency");
        // Another company of the tenant has codes of its own.
        yield* centres.create(draft).pipe(inCompany);

        const { items } = yield* centres.find({ eq: { companyId: saw.companyId }, search: "sa" });
        expect(Array.map(items, ({ code }) => code)).toEqual(["SAW"]);
        const recorded = yield* takeEvents(WorkCentreEvent);
        expect(
          Array.map(recorded, ({ type }) => type.replace("manufacturing.work-centre.", "")),
        ).toEqual(["created", "created", "updated", "archived", "restored"]);
      }).pipe(inCompany),
    );

    it.effect("drafts a routing, puts it into effect, and has the next revision take over", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const routings = yield* Routings.Routings;
        const variantId = yield* newMade("Table");
        const saw = yield* newCentre("SAW");
        const bench = yield* newCentre("BENCH");
        const empty = yield* routings.create({ variantId, quantity: quantity("10") });
        expect(yield* refusalOf(routings.activate(empty.id))).toBe("manufacturing.no-operations");
        const draft = yield* routings.update(
          empty.id,
          {
            operations: [
              { code: "CUT", workCentreId: saw, setupMinutes: decimal("15") },
              {
                code: "ASSEMBLE",
                workCentreId: bench,
                runMinutes: decimal("112.5"),
                instructions: "Glue, then clamp",
              },
            ],
            note: Option.some("By hand"),
          },
          1,
        );
        const active = yield* routings.activate(draft.id, {}, 2);
        expect(sameRouting(yield* routings.get(active.id), active)).toBe(true);
        expect(Array.map(active.operations, ({ code }) => code)).toEqual(["CUT", "ASSEMBLE"]);
        expect([
          yield* refusalOf(routings.update(active.id, { operations: [] })),
          yield* refusalOf(routings.archive(active.id)),
          yield* refusalOf(routings.retire(active.id, 1)),
        ]).toEqual(["InvalidTransition", "InvalidTransition", "ConcurrencyConflict"]);

        const next = yield* routings.revise(active.id);
        expect([next.status, next.revision, next.operations]).toEqual([
          "draft",
          2,
          active.operations,
        ]);
        yield* routings.update(next.id, { operations: [{ code: "PRESS", workCentreId: bench }] });
        const at = (workCentreId: WorkCentre.WorkCentreId) =>
          Effect.map(routings.find({ workCentreIds: [workCentreId] }), ({ items }) =>
            Array.sort(
              Array.map(items, ({ revision }) => revision),
              O.Number,
            ),
          );
        expect([yield* at(saw), yield* at(bench)]).toEqual([[1], [1, 2]]);
        yield* routings.activate(next.id, { from: day("1970-06-01") });
        const { items } = yield* routings.find({ eq: { variantId, status: "active" } });
        const revisionOn = (on: string) =>
          Option.map(Routing.inEffect(items, day(on)), ({ revision }) => revision);
        expect([revisionOn("1970-05-31"), revisionOn("1970-06-01")]).toEqual([
          Option.some(1),
          Option.some(2),
        ]);

        yield* routings.retire(next.id);
        expect(Audit.isArchived(yield* routings.archive(next.id))).toBe(true);
        expect((yield* routings.restore(next.id)).status).toBe("obsolete");
        const recorded = yield* takeEvents(RoutingEvent);
        expect(
          Array.map(recorded, ({ type }) => type.replace("manufacturing.routing.", "")),
        ).toEqual([
          "created",
          "created",
          "updated",
          "updated",
          "activated",
          "activated",
          "retired",
          "archived",
          "restored",
        ]);
      }).pipe(inCompany),
    );

    it.effect("is for what the company makes, at work centres that it has", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const routings = yield* Routings.Routings;
        const centres = yield* WorkCentres.WorkCentres;
        const table = yield* newMade("Table");
        const { variantId: bought } = yield* newProduct("Leg");
        const saw = yield* newCentre("SAW");
        const theirs = yield* newCentre("SAW").pipe(inCompany);
        const cutting = (workCentreId: WorkCentre.WorkCentreId) => ({
          variantId: table,
          quantity: quantity("1"),
          operations: [{ code: "CUT", workCentreId }],
        });
        const draft = yield* routings.create(cutting(saw));
        const active = yield* routings.create({ ...cutting(saw), activate: {} });
        expect([active.status, active.revision]).toEqual(["active", 2]);
        expect([
          yield* refusalOf(routings.create({ ...cutting(saw), variantId: bought })),
          yield* refusalOf(routings.create({ ...cutting(saw), quantity: quantity("1", "KGM") })),
          yield* refusalOf(routings.create(cutting(theirs))),
          yield* refusalOf(routings.update(draft.id, { extensions: { "acme.unknown": {} } })),
        ]).toEqual([
          "manufacturing.not-manufacturable",
          "catalogue.undefined-conversion",
          "manufacturing.work-centre",
          "ValidationError",
        ]);
        yield* centres.archive(saw);
        expect(yield* refusalOf(routings.activate(draft.id))).toBe("manufacturing.work-centre");
      }).pipe(inCompany),
    );

    it.effect("numbers the revisions of each variant apart from those of its bills", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const routings = yield* Routings.Routings;
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const variantId = yield* newMade("Table");
        const made = { variantId, quantity: quantity("1") };
        const bill = yield* bills.create(made);
        const raced = yield* Effect.replicateEffect(routings.create(made), 3, {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        expect(bill.revision).toBe(1);
        expect(
          Array.sort(
            Array.map(raced, ({ revision }) => revision),
            O.Number,
          ),
        ).toEqual([1, 2, 3]);
      }).pipe(inCompany),
    );

    it.effect("says what the work costs, how long it takes and what it leaves to do", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const routings = yield* Routings.Routings;
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const variantId = yield* newMade("Table");
        const { variantId: leg } = yield* newProduct("Leg");
        const saw = yield* newCentre("SAW", { rates: { labour: money("60") } });
        // Friday 2 January is a holiday there.
        const bench = yield* newCentre("BENCH", { subdivision: "NSW", stations: 2 });
        const theirs = yield* newCentre("SAW").pipe(inCompany);
        const made = { variantId, quantity: quantity("10") };
        const bill = yield* bills.create({
          ...made,
          components: [{ variantId: leg, quantity: quantity("40") }],
        });
        yield* bills.activate(bill.id);
        const costOf = (input: Partial<Explosion.CostInput> = {}) =>
          Effect.map(bills.rollUpCost({ variantId, ...input }), ({ unitCost }) => show(unitCost));
        // Four legs at 10, and no work yet.
        expect(yield* costOf()).toBe("40 AUD");
        expect(yield* refusalOf(routings.leadTime(made))).toBe("manufacturing.no-routing");

        const routing = yield* routings.create({
          ...made,
          operations: [
            { code: "CUT", workCentreId: saw, runMinutes: decimal("240") },
            { code: "ASSEMBLE", workCentreId: bench, runMinutes: decimal("480") },
          ],
        });
        expect(yield* costOf({ routingId: routing.id })).toBe("64 AUD");
        yield* routings.activate(routing.id);
        expect(yield* costOf()).toBe("64 AUD");

        const daysOf = (job: Partial<LeadTime.Job>) =>
          Effect.map(routings.leadTime({ ...made, ...job }), ({ operations }) =>
            Array.map(operations, ({ startsOn, endsOn }) => [startsOn, endsOn]),
          );
        // From Thursday 1 January, today, and then back from Monday.
        expect(yield* daysOf({})).toEqual([
          ["1970-01-01", "1970-01-01"],
          ["1970-01-01", "1970-01-05"],
        ]);
        expect(yield* daysOf({ due: day("1970-01-05") })).toEqual([
          ["1970-01-02", "1970-01-02"],
          ["1970-01-05", "1970-01-05"],
        ]);

        const week = { from: day("1970-01-01"), until: day("1970-01-07") };
        const { centres } = yield* routings.load({ ...week, jobs: [made, made] });
        expect(
          Array.map(centres, ({ loadMinutes, capacityMinutes, days }) => [
            BigDecimal.format(loadMinutes),
            BigDecimal.format(capacityMinutes),
            Array.map(days, (each) => `${each.on} ${BigDecimal.format(each.loadMinutes)}`),
          ]),
        ).toEqual([
          ["960", "3840", ["1970-01-01 480", "1970-01-05 480", "1970-01-06 0", "1970-01-07 0"]],
          [
            "480",
            "2400",
            ["1970-01-01 480", "1970-01-02 0", "1970-01-05 0", "1970-01-06 0", "1970-01-07 0"],
          ],
        ]);
        expect([
          yield* refusalOf(routings.leadTime({ ...made, variantId: leg, routingId: routing.id })),
          yield* refusalOf(routings.leadTime({ ...made, from: week.from, due: week.until })),
          yield* refusalOf(routings.load({ ...week, jobs: [], workCentreIds: [theirs] })),
          yield* refusalOf(routings.load({ from: week.until, until: week.from, jobs: [] })),
        ]).toEqual(["NotFound", "ValidationError", "NotFound", "ValidationError"]);
      }).pipe(inCompany),
    );
  });
