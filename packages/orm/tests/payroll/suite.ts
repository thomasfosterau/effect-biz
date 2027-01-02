import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import type * as PayCalendar from "@thomasfosterau/effect-biz/payroll/PayCalendar";
import * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
import type * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";
import * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import {
  company,
  day,
  decimal,
  money,
  percent,
  tenant,
} from "../../../core/tests/catalogue/fixtures.ts";
import { companies, rules } from "../../../core/tests/payroll/fixtures.ts";
import * as Payroll from "../../src/payroll/Payroll.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import type { Database, On } from "../databases.ts";

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Payroll.layer.pipe(
    Layer.provide([
      EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
      Authorization.layerPermissive,
      PayrollRules.layer([rules]),
      companies,
      // Nothing here is of an employee.
      Layer.mock(Employees.Employees)({}),
      Layer.mock(EmploymentContracts.EmploymentContracts)({}),
      Layer.mock(PayeeAccounts.PayeeAccounts)({}),
    ]),
    Layer.provide(
      Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, Payroll.module]))),
    ),
    Layer.provideMerge(Layer.merge(database, Id.layerSequential)),
  );

const other = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c2");

const inCompany = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Authorization.withActor(),
    Auth.System.provide("test"),
    Tenancy.withCompany(company),
    Tenancy.withTenant(tenant),
  );

const fortnightly: PayCalendar.CreateInput = {
  code: "FORTNIGHTLY",
  name: "Every second Friday",
  frequency: "fortnightly",
  startsOn: day("2026-07-06"),
};

const overtime: PayItem.CreateInput = {
  code: "OT150",
  name: "Time and a half",
  kind: "overtime",
  calculation: { _tag: "OrdinaryRate", times: decimal("1.5") },
};

const refusalOf = <A, R>(
  self: Effect.Effect<A, { readonly _tag: string; readonly code?: string }, R>,
) => Effect.map(Effect.flip(self), ({ _tag, code }) => code ?? _tag);

const outcomesOf = <A, E extends { readonly _tag: string }>(
  outcomes: ReadonlyArray<Result.Result<A, E>>,
) =>
  Array.sort(
    Array.map(
      outcomes,
      Result.match({ onSuccess: () => "Created", onFailure: ({ _tag }) => _tag }),
    ),
    O.String,
  );

/** Every rule of stored pay calendars and pay items, on one database. */
export const payrollSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`payroll, ${name}`, (it) => {
    it.effect("keeps a calendar, and each company's apart", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const calendars = yield* PayCalendars.PayCalendars;
        const { id, audit, paymentOffset } = yield* calendars.create(fortnightly);
        expect(paymentOffset).toBe(0);
        yield* calendars.create(fortnightly).pipe(Tenancy.withCompany(other));
        expect(yield* refusalOf(calendars.create({ ...fortnightly, code: "Fortnightly" }))).toBe(
          "AlreadyExists",
        );
        yield* calendars.update(id, { paymentOffset: -2 }, audit.version);
        expect(yield* refusalOf(calendars.update(id, { name: "Late" }, audit.version))).toBe(
          "ConcurrencyConflict",
        );
        expect(
          yield* calendars.periods(id, { from: day("2026-07-20"), to: day("2026-07-20") }),
        ).toEqual([{ number: 2, from: "2026-07-20", to: "2026-08-02", paidOn: "2026-07-31" }]);
        const found = yield* calendars.find({
          eq: { companyId: company, frequency: "fortnightly" },
          search: "friday",
        });
        expect(Array.map(found.items, (each) => each.id)).toEqual([id]);
        expect(Audit.isArchived(yield* calendars.archive(id))).toBe(true);
        expect(yield* refusalOf(calendars.create(fortnightly))).toBe("AlreadyExists");
        expect(Audit.isArchived(yield* calendars.restore(id))).toBe(false);
      }).pipe(inCompany),
    );

    it.effect("keeps an item with however it is worked out", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const items = yield* PayItems.PayItems;
        const { id } = yield* items.create(overtime);
        expect(yield* refusalOf(items.create({ ...overtime, code: "ot150" }))).toBe(
          "AlreadyExists",
        );
        const calculations: ReadonlyArray<PayItem.Calculation> = [
          { _tag: "Amount", amount: Option.some(money("12.345")) },
          { _tag: "Amount", amount: Option.none() },
          { _tag: "HourlyRate", rate: Option.some(money("41.1")) },
          { _tag: "Percentage", percentage: percent("17.5"), of: ["ordinary-earnings"] },
          { _tag: "Formula", formula: "long-service" },
          overtime.calculation,
        ];
        yield* Effect.forEach(
          calculations,
          Effect.fnUntraced(function* (calculation) {
            yield* items.update(id, { calculation });
            expect((yield* items.get(id)).calculation).toEqual(calculation);
          }),
          { concurrency: 1 },
        );
        const travel = yield* items.create({
          ...overtime,
          code: "TRAVEL",
          kind: "allowance",
          category: "travel",
          calculation: { _tag: "Amount", amount: Option.none() },
        });
        expect((yield* items.treatment(travel.id, day("2027-01-01"))).isTaxable).toBe(false);
        yield* items.update(travel.id, { category: Option.none() });
        expect((yield* items.get(travel.id)).category).toEqual(Option.none());
        const { items: allowances } = yield* items.find({ eq: { kind: "allowance" } });
        expect(Array.map(allowances, ({ code }) => code)).toEqual(["TRAVEL"]);
        yield* items.archive(id);
        expect(yield* refusalOf(items.update(id, { name: "Late" }))).toBe("InvalidTransition");
        expect(Audit.isArchived(yield* items.restore(id))).toBe(false);
      }).pipe(inCompany),
    );

    it.effect("keeps one of each code, however many ask at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const calendars = yield* PayCalendars.PayCalendars;
        const items = yield* PayItems.PayItems;
        const codes = ["A", "a", "A"];
        const made = yield* Effect.forEach(
          codes,
          (code) => Effect.result(calendars.create({ ...fortnightly, code })),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(outcomesOf(made)).toEqual(["AlreadyExists", "AlreadyExists", "Created"]);
        const added = yield* Effect.forEach(
          codes,
          (code) => Effect.result(items.create({ ...overtime, code })),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(outcomesOf(added)).toEqual(["AlreadyExists", "AlreadyExists", "Created"]);
      }).pipe(inCompany),
    );
  });
