import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Struct from "effect/Struct";
import * as Actor from "../src/Actor.ts";
import * as Audit from "../src/Audit.ts";
import * as BizError from "../src/BizError.ts";
import * as Company from "../src/Company.ts";
import * as Currency from "../src/Currency.ts";
import * as Id from "../src/Id.ts";
import * as Localisation from "../src/Localisation.ts";
import * as Memory from "../src/Memory.ts";
import * as Rounding from "../src/Rounding.ts";
import * as Tenancy from "../src/Tenancy.ts";
import * as Testing from "../src/Testing.ts";
import * as UnitOfWork from "../src/UnitOfWork.ts";
import { countsOf } from "../../../tests/metrics.ts";
import {
  Outbox,
  Widget,
  Widgets,
  audit,
  outboxLayer,
  widget,
  widgetWorkSubject,
  widgetsLayer,
} from "./fixtures.ts";

const workCases = Testing.unitOfWorkContract(widgetWorkSubject(Effect.service(Widgets)));

layer(Layer.mergeAll(widgetsLayer, outboxLayer, UnitOfWork.layerMemory, Id.layerSequential), {
  buildPerTest: true,
  excludeTestServices: true,
})("the unit-of-work contract over Memory", (it) => {
  Array.forEach(workCases, (contractCase) => it.effect(contractCase.name, () => contractCase.run));
});

const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const other = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");
const actorLayer = Layer.succeed(Actor.CurrentActor, Actor.system("test"));

describe("Memory.put", () => {
  it.effect("commits at once outside a transaction, guarded by the expected version", () =>
    Effect.gen(function* () {
      const store = yield* Memory.makeStore<string, Widget>();
      const row = widget(1);
      yield* Memory.put(store, { entity: "Widget", id: row.id, expected: 0, row });
      expect(HashMap.get(yield* Memory.rows(store), row.id)).toEqual(Option.some(row));
      const conflict = yield* Effect.flip(
        Memory.put(store, { entity: "Widget", id: row.id, expected: 0, row }),
      );
      expect(conflict).toEqual(
        new BizError.ConcurrencyConflict({ entity: "Widget", id: row.id, expected: 0, actual: 1 }),
      );
      const moved = widget(1, {
        audit: new Audit.AuditFields({ ...Struct.omit(audit, ["version"]), version: 2 }),
      });
      yield* Memory.put(store, { entity: "Widget", id: row.id, expected: 1, row: moved });
      expect(HashMap.get(yield* Memory.rows(store), row.id)).toEqual(Option.some(moved));
      expect(HashMap.size(yield* Memory.rows(store).pipe(Tenancy.withTenant(other)))).toBe(0);
    }).pipe(Tenancy.withTenant(tenant)),
  );
});

describe("Memory.put across tenants", () => {
  it.effect("refuses an id another tenant's row has, not a natural key it uses", () =>
    Effect.gen(function* () {
      const store = yield* Memory.makeStore<string, Widget>();
      const put = (key: string, row: Widget) =>
        Memory.put(store, { entity: "Widget", id: key, expected: 0, row });
      yield* put("W-1", widget(1));
      yield* put("W-1", widget(2)).pipe(Tenancy.withTenant(other));
      const byId = yield* Memory.makeStore<string, Widget>();
      const insert = Memory.put(byId, {
        entity: "Widget",
        id: widget(1).id,
        expected: 0,
        row: widget(1),
      });
      yield* insert;
      expect((yield* Effect.flip(Tenancy.withTenant(insert, other)))._tag).toBe(
        "ConcurrencyConflict",
      );
    }).pipe(Tenancy.withTenant(tenant)),
  );
});

describe("Memory.append", () => {
  it.effect("appends to the current tenant's log, in order", () =>
    Effect.gen(function* () {
      const log = yield* Memory.makeLog<string>();
      yield* Memory.append(log, "a");
      yield* Memory.append(log, "b");
      expect(yield* Memory.entries(log)).toEqual(["a", "b"]);
      expect(yield* Memory.entries(log).pipe(Tenancy.withTenant(other))).toEqual([]);
    }).pipe(Tenancy.withTenant(tenant)),
  );
});

layer(Layer.mergeAll(widgetsLayer, outboxLayer, actorLayer), { buildPerTest: true })(
  "UnitOfWork.make",
  (it) => {
    it.effect("with one attempt, returns a commit conflict without retrying", () =>
      Effect.gen(function* () {
        const widgets = yield* Widgets;
        const unitOfWork = UnitOfWork.makeMemory({ attempts: 1 });
        const row = widget(1);
        yield* widgets.insert(row);
        const runs = yield* Ref.make(0);
        const conflict = yield* Effect.flip(
          UnitOfWork.within(
            unitOfWork,
            Effect.gen(function* () {
              yield* Ref.update(runs, (count) => count + 1);
              yield* widgets.update(row);
              yield* widgets.update(row);
            }),
          ),
        );
        expect(conflict).toEqual(
          new BizError.ConcurrencyConflict({
            entity: "Widget",
            id: row.id,
            expected: 1,
            actual: 2,
          }),
        );
        expect(yield* Ref.get(runs)).toBe(1);
        expect((yield* widgets.get(row.id)).audit.version).toBe(1);
      }).pipe(Tenancy.withTenant(tenant)),
    );

    it.effect("runs a command again while its commit is rolled back, then is Unavailable", () =>
      Effect.gen(function* () {
        const runs = yield* Ref.make(0);
        const unitOfWork = UnitOfWork.make(
          UnitOfWork.memoryJournal,
          () => Effect.fail(new UnitOfWork.RolledBack()),
          { attempts: 3, backoff: 0 },
        );
        const failure = yield* Effect.flip(
          UnitOfWork.within(
            unitOfWork,
            Effect.andThen(
              Ref.update(runs, (count) => count + 1),
              UnitOfWork.stage(UnitOfWork.memoryJournal, Effect.void, UnitOfWork.commitMemory),
            ),
          ),
        );
        expect(failure).toEqual(new BizError.Unavailable({ service: "Database" }));
        expect(yield* Ref.get(runs)).toBe(3);
      }),
    );

    it.effect("counts the attempts that lost, and the commands that ran out of them", () =>
      Effect.gen(function* () {
        const commits = yield* Ref.make(0);
        const row = widget(1);
        // The first commit is rolled back, the second conflicts, and the third applies.
        const conflict = new BizError.ConcurrencyConflict({
          entity: "Widget",
          id: row.id,
          expected: 1,
          actual: 2,
        });
        const outcomes: ReadonlyArray<
          Effect.Effect<void, UnitOfWork.CommitFailure | UnitOfWork.RolledBack>
        > = [Effect.fail(new UnitOfWork.RolledBack()), Effect.fail(conflict)];
        const losing = UnitOfWork.make(
          UnitOfWork.memoryJournal,
          () =>
            Effect.flatMap(
              Ref.getAndUpdate(commits, (count) => count + 1),
              (count) => Option.getOrElse(Array.get(outcomes, count), () => Effect.void),
            ),
          { backoff: 0 },
        );
        const write = UnitOfWork.stage(
          UnitOfWork.memoryJournal,
          Effect.void,
          UnitOfWork.commitMemory,
        );
        const won = UnitOfWork.within(losing, write);
        expect(yield* countsOf("effect_biz_unit_of_work_conflicts", won)).toEqual([
          [{ reason: "rolled_back" }, 1],
          [{ reason: "conflict" }, 1],
        ]);

        const never = UnitOfWork.make(
          UnitOfWork.memoryJournal,
          () => Effect.fail(new UnitOfWork.RolledBack()),
          { attempts: 2, backoff: 0 },
        );
        const lost = Effect.exit(UnitOfWork.within(never, write));
        expect(yield* countsOf("effect_biz_unit_of_work_conflicts", lost)).toEqual([
          [{ reason: "rolled_back" }, 2],
        ]);
        expect(yield* countsOf("effect_biz_unit_of_work_exhausted", lost)).toEqual([[{}, 1]]);

        // A failure of the command's own is no contention.
        const refused = Effect.exit(
          UnitOfWork.within(never, Effect.fail(new BizError.Unavailable({ service: "mailer" }))),
        );
        expect(yield* countsOf("effect_biz_unit_of_work_conflicts", refused)).toEqual([]);
        expect(yield* countsOf("effect_biz_unit_of_work_exhausted", refused)).toEqual([]);
      }),
    );

    it.effect(
      "returns the command's value, and commits nothing for a command that stages nothing",
      () =>
        Effect.gen(function* () {
          const outbox = yield* Outbox;
          const value = yield* UnitOfWork.within(UnitOfWork.makeMemory(), Effect.succeed(42));
          expect(value).toBe(42);
          expect(yield* Memory.entries(outbox)).toEqual([]);
        }).pipe(Tenancy.withTenant(tenant)),
    );
  },
);

layer(
  Layer.mergeAll(
    Company.layerMemory,
    UnitOfWork.layerMemory,
    Id.layerSequential,
    Localisation.layerDefault,
    actorLayer,
  ),
  {
    buildPerTest: true,
  },
)("UnitOfWork.transaction over Company.layerMemory", (it) => {
  it.effect("stages a command's writes and commits them only when it succeeds", () =>
    Effect.gen(function* () {
      const input: Company.CreateInput = {
        legalName: "Example Pty Ltd",
        tradingName: Option.none(),
        registrations: [],
        baseCurrency: Currency.make("AUD"),
        country: Company.CountryCode.make("AU"),
        locale: "en-AU",
        timeZone: "Australia/Sydney",
        fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
        rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
      };
      const created = yield* UnitOfWork.transaction(Company.create(input));
      yield* Effect.flip(
        UnitOfWork.transaction(
          Effect.andThen(
            Company.create(input),
            Effect.fail(new BizError.Unavailable({ service: "test" })),
          ),
        ),
      );
      expect((yield* Company.list).map((company) => company.id)).toEqual([created.id]);
    }).pipe(Tenancy.withTenant(tenant)),
  );
});

/** A unit of work that opens no transaction: every write commits at once. */
const passThrough = Layer.succeed(UnitOfWork.UnitOfWork, {
  atomically: (effect) =>
    Effect.provideService(effect, Transaction.InTransaction, { backend: "none" }),
});

layer(Layer.mergeAll(widgetsLayer, outboxLayer, passThrough, Id.layerSequential), {
  buildPerTest: true,
  excludeTestServices: true,
})("the unit-of-work contract over a pass-through unit of work", (it) => {
  it.effect("fails every case but the last with a ContractFailure naming it", () =>
    Effect.gen(function* () {
      const exits = yield* Effect.forEach(
        workCases,
        (contractCase) => Effect.exit(contractCase.run),
        {
          concurrency: 1,
        },
      );
      const failures = Array.getSomes(Array.map(exits, Exit.findErrorOption));
      // Every case but the last, a conflict the command raises itself, which needs no transaction.
      expect(failures.map((failure) => failure.case)).toEqual(
        workCases.slice(0, -1).map((contractCase) => contractCase.name),
      );
    }),
  );
});
