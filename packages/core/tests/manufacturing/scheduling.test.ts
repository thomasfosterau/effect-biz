/** Unit: which days the work of a routing is done on, and what that leaves work centres to do. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import * as CalendarDate from "../../src/CalendarDate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Scheduling from "../../src/manufacturing/internal/scheduling.ts";
import * as Routing from "../../src/manufacturing/Routing.ts";
import * as WorkCentre from "../../src/manufacturing/WorkCentre.ts";
import type * as WorkLoad from "../../src/manufacturing/WorkLoad.ts";
import { day, decimal, percent } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const centreId = (last: string) =>
  WorkCentre.WorkCentreId.make(`0190a6e4-1c2d-7abc-8def-0000000000${last}`);

const saw = centreId("01");
const bench = centreId("02");

const step = (
  code: string,
  workCentreId: WorkCentre.WorkCentreId,
  times: Partial<Record<"setup" | "run" | "queue" | "move", string>>,
): Routing.Operation => ({
  code,
  workCentreId,
  setupMinutes: decimal(times.setup ?? "0"),
  runMinutes: decimal(times.run ?? "0"),
  queueMinutes: decimal(times.queue ?? "0"),
  moveMinutes: decimal(times.move ?? "0"),
  instructions: Option.none(),
});

/** A saw that works eight hours at 80%, and a bench that works four. */
const centresOf = Effect.fnUntraced(function* () {
  const sample = fieldsOf(yield* sampleOf(WorkCentre.WorkCentre));

  return [
    new WorkCentre.WorkCentre({
      ...sample,
      id: saw,
      code: "SAW",
      hoursPerDay: decimal("8"),
      stations: 1,
      efficiency: percent("80"),
      subdivision: Option.none(),
    }),
    new WorkCentre.WorkCentre({
      ...sample,
      id: bench,
      code: "BENCH",
      hoursPerDay: decimal("4"),
      stations: 2,
      efficiency: percent("100"),
      subdivision: Option.none(),
    }),
  ];
});

const weekdays: Scheduling.IsWorked = (on) =>
  Effect.succeed(![0, 6].includes(CalendarDate.weekday(on)));

const scheduled = Effect.fnUntraced(function* (
  operations: ReadonlyArray<Routing.Operation>,
  making: Partial<Omit<Scheduling.Making, "routing">> = {},
  isWorked = weekdays,
) {
  const centres = yield* centresOf();
  const routing = new Routing.Routing({
    ...fieldsOf(yield* sampleOf(Routing.Routing)),
    operations,
  });
  return yield* Scheduling.schedule(
    {
      routing,
      times: { numerator: decimal("1"), denominator: decimal("1") },
      day: day("2026-07-03"),
      direction: 1,
      ...making,
    },
    HashMap.fromIterable(Array.map(centres, (centre) => [centre.id, centre] as const)),
    isWorked,
  );
});

/** From when to when it is, and each operation. */
const daysOf = (one: Scheduling.Scheduled) => {
  const { startsOn, endsOn, minutes, operations } = Scheduling.leadTimeOf(one);
  return [
    `${startsOn} to ${endsOn}, ${BigDecimal.format(minutes)}`,
    ...Array.map(
      operations,
      (each) =>
        `${each.operation} ${each.startsOn} to ${each.endsOn}, ${BigDecimal.format(each.minutes)}`,
    ),
  ];
};

/** Two batches: 330 minutes at the saw after an hour's queue, half an hour on the way, and 180 at the bench. */
const cutAndAssemble = [
  step("CUT", saw, { setup: "24", run: "120", queue: "60", move: "30" }),
  step("ASSEMBLE", bench, { run: "90" }),
];
const twoBatches = { times: { numerator: decimal("2"), denominator: decimal("1") } };

describe("how long the work takes", () => {
  it.effect("goes on from one day to the next that is worked, past the weekend", () =>
    Effect.gen(function* () {
      // Seven eighths of Friday at the saw leave an eighth of it for the bench.
      expect(daysOf(yield* scheduled(cutAndAssemble, twoBatches))).toEqual([
        "2026-07-03 to 2026-07-06, 600",
        "CUT 2026-07-03 to 2026-07-03, 330",
        "ASSEMBLE 2026-07-03 to 2026-07-06, 180",
      ]);
    }),
  );

  it.effect("goes back from the end of the day that it is due", () =>
    Effect.gen(function* () {
      const due = { ...twoBatches, day: day("2026-07-06"), direction: -1 } as const;
      // The bench has the last three quarters of Monday, and the saw the first.
      expect(daysOf(yield* scheduled(cutAndAssemble, due))).toEqual([
        "2026-07-03 to 2026-07-06, 600",
        "CUT 2026-07-03 to 2026-07-06, 330",
        "ASSEMBLE 2026-07-06 to 2026-07-06, 180",
      ]);
    }),
  );

  it.effect("loses nothing to rounding: three thirds of a day are a day", () =>
    Effect.gen(function* () {
      const third = { times: { numerator: decimal("1"), denominator: decimal("3") } };
      const steps = Array.map(["A", "B", "C"], (code) => step(code, bench, { run: "240" }));
      expect(daysOf(yield* scheduled(steps, third))[0]).toBe("2026-07-03 to 2026-07-03, 240");
    }),
  );

  it.effect.each<readonly [string, ReadonlyArray<Routing.Operation>, string]>([
    [
      "starts when the work centre does",
      [step("CUT", saw, { run: "8" })],
      "2026-07-06 to 2026-07-06, 10",
    ],
    ["is no time for no work", [step("CHECK", saw, {})], "2026-07-04 to 2026-07-04, 0"],
  ])("%s", ([, steps, expected]) =>
    Effect.gen(function* () {
      const saturday = { day: day("2026-07-04") };
      expect(daysOf(yield* scheduled(steps, saturday))[0]).toBe(expected);
    }),
  );

  it.effect.each<readonly [string, CalendarDate.CalendarDate]>([
    ["where no day is worked", day("2026-07-03")],
    ["where the calendar ends", day("9999-12-30")],
  ])("is refused %s", ([, from]) =>
    Effect.gen(function* () {
      const never = scheduled(cutAndAssemble, { day: from }, () => Effect.succeed(false));
      expect(yield* Effect.flip(never)).toMatchObject({ code: "manufacturing.too-long" });
    }),
  );
});

describe("the load on work centres", () => {
  it.effect("adds up the setups and runs of every job, beside what all stations can do", () =>
    Effect.gen(function* () {
      const job = yield* scheduled(cutAndAssemble, twoBatches);
      const period = { from: day("2026-07-04"), until: day("2026-07-07") };
      const { centres } = yield* Scheduling.loadOf(
        period,
        [job, job, job],
        yield* centresOf(),
        weekdays,
      );
      const show = ({
        loadMinutes,
        capacityMinutes,
      }: Pick<WorkLoad.DayLoad, "loadMinutes" | "capacityMinutes">) =>
        `${BigDecimal.format(loadMinutes)} of ${BigDecimal.format(capacityMinutes)}`;
      // Thirty of the bench's 180 minutes are on Friday, before the period.
      expect(
        Array.map(centres, (each) => [
          each.workCentreId,
          show(each),
          ...Array.map(each.days, (one) => `${one.on} ${show(one)}`),
        ]),
      ).toEqual([
        [bench, "450 of 960", "2026-07-06 450 of 480", "2026-07-07 0 of 480"],
        [saw, "0 of 960", "2026-07-06 0 of 480", "2026-07-07 0 of 480"],
      ]);
    }),
  );
});
