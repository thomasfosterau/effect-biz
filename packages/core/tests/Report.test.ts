/** Unit: what a report may be asked, and a projection over a store in memory. */
import { expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Actor from "../src/Actor.ts";
import * as CalendarDate from "../src/CalendarDate.ts";
import * as Decimal from "../src/Decimal.ts";
import * as Dispatcher from "../src/Dispatcher.ts";
import * as DomainEvent from "../src/DomainEvent.ts";
import * as EventRecorder from "../src/EventRecorder.ts";
import * as Id from "../src/Id.ts";
import * as Outbox from "../src/Outbox.ts";
import * as Page from "../src/Page.ts";
import * as Report from "../src/Report.ts";
import * as Subscriber from "../src/Subscriber.ts";
import * as Tenancy from "../src/Tenancy.ts";
import * as UnitOfWork from "../src/UnitOfWork.ts";

const Visits = Report.make("example.visits", {
  dimensions: { day: CalendarDate.CalendarDate, item: Schema.String },
  measures: { visits: Report.count, sold: Report.sum(["item"]) },
});
type Visits = typeof Visits;

const companyId = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac");

const ask = (request: Partial<Report.Request<Visits>>) =>
  Report.check(Visits, { companyId, dimensions: [], measures: ["sold"], ...request });

it.effect("adds up together only what can be", () =>
  Effect.gen(function* () {
    const allowed: ReadonlyArray<Partial<Report.Request<Visits>>> = [
      { dimensions: ["item"] },
      { in: { item: ["tea"] } },
      { measures: ["visits"] },
    ];
    yield* Effect.forEach(allowed, ask, { concurrency: 1 });

    const refused: ReadonlyArray<Partial<Report.Request<Visits>>> = [
      {},
      { dimensions: ["day"] },
      { in: { item: ["tea", "milk"] } },
      // Too many values, though no one dimension has too many.
      {
        dimensions: ["item"],
        in: {
          item: Array.makeBy(Report.maxValues, String),
          day: [CalendarDate.CalendarDate.make("2027-01-01")],
        },
      },
      { measures: [] },
      { dimensions: ["item", "item"] },
    ];
    const errors = yield* Effect.forEach(refused, (request) => Effect.flip(ask(request)), {
      concurrency: 1,
    });
    expect(Array.map(errors, ({ issues }) => issues[0]?.path)).toEqual([
      ["measures", "sold"],
      ["measures", "sold"],
      ["measures", "sold"],
      ["in"],
      ["measures"],
      ["dimensions"],
    ]);
  }),
);

it.effect("has a word for where a fact has no value", () =>
  Effect.gen(function* () {
    const dimension = Report.optional(CalendarDate.CalendarDate);
    const decoded = yield* Effect.forEach(
      ["none", "2027-01-31"],
      (text) => Schema.decodeEffect(dimension)(text),
      { concurrency: 1 },
    );
    expect(decoded).toEqual([
      Option.none(),
      Option.some(CalendarDate.CalendarDate.make("2027-01-31")),
    ]);
    expect(
      yield* Effect.forEach(decoded, (value) => Schema.encodeEffect(dimension)(value), {
        concurrency: 1,
      }),
    ).toEqual(["none", "2027-01-31"]);
    expect(Option.isNone(Schema.decodeOption(dimension)("2027-02-31"))).toBe(true);
  }),
);

it.effect("adds up what has one unit, whatever it is of", () =>
  Effect.gen(function* () {
    const Weights = Report.make("example.weights", {
      dimensions: { item: Schema.String },
      measures: { kilograms: Report.sum() },
    });
    const request = { companyId, dimensions: [], measures: ["kilograms"] } as const;
    expect(yield* Report.check(Weights, request)).toEqual(request);
  }),
);

const Visited = DomainEvent.make("example.visited", Schema.Struct({ visit: Schema.Int }));

const events = EventRecorder.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Outbox.layerMemory,
      Subscriber.layerInboxMemory,
      Id.layerSequential,
      UnitOfWork.layerMemory,
    ),
  ),
);

/** A projection of some visits, and the facts that it wrote. */
const made = Effect.fnUntraced(function* (visits: number) {
  const facts = yield* Ref.make(HashMap.empty<string, Report.Source<Visits>["facts"]>());
  const sourceOf = (visit: number): Report.Source<Visits> => ({
    id: `visit/${visit}`,
    facts: [
      {
        day: CalendarDate.CalendarDate.make("2027-01-01"),
        item: "tea",
        sold: Decimal.make(`${visit}`),
      },
    ],
  });
  const projection: Report.Projection<Visits, readonly [typeof Visited], never, never> = {
    name: "example.project-visits",
    events: [Visited],
    store: Effect.succeed({
      write: (_, sources) =>
        Ref.update(facts, (all) =>
          Array.reduce(sources, all, (written, each) => HashMap.set(written, each.id, each.facts)),
        ),
      rows: () => Effect.succeed({ items: [], nextCursor: Option.none() }),
    }),
    changed: ({ payload }) => Effect.succeed({ companyId, sources: [sourceOf(payload.visit)] }),
    replay: (_, { limit = 0, cursor }) => {
      const start = cursor === undefined ? 0 : Number(cursor);
      const end = Math.min(start + limit, visits);
      return Effect.succeed({
        items: Array.map(Array.range(start, end - 1), sourceOf),
        nextCursor: end < visits ? Option.some(Page.Cursor.make(`${end}`)) : Option.none(),
      });
    },
  };

  return { facts, projection };
});

layer(events)("a report's projection", (it) => {
  it.effect("a rebuild writes what the events would have", () =>
    Effect.gen(function* () {
      const visits = 250;

      const fed = yield* made(visits);
      const dispatcher = yield* Dispatcher.make([yield* Report.subscriber(fed.projection)]);
      yield* UnitOfWork.transaction(
        Effect.forEach(
          Array.range(0, visits - 1),
          (visit) =>
            EventRecorder.record(
              Visited.of({
                aggregate: { kind: "Visit", id: `${visit}`, version: 1 },
                payload: { visit },
              }),
            ),
          { concurrency: 1, discard: true },
        ),
      );
      yield* dispatcher.drain;

      const rebuilt = yield* made(visits);
      expect(yield* Report.rebuild(rebuilt.projection, companyId)).toBe(visits);
      expect(HashMap.size(yield* Ref.get(rebuilt.facts))).toBe(visits);
      expect(yield* Ref.get(rebuilt.facts)).toEqual(yield* Ref.get(fed.facts));
    }).pipe(
      Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
      Actor.withActor(Actor.system("example")),
    ),
  );
});
