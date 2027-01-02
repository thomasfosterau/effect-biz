import { layer } from "@effect/vitest";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmployeeEvent from "@thomasfosterau/effect-biz/hr/EmployeeEvent";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import type * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
import * as EmploymentContractEvent from "@thomasfosterau/effect-biz/hr/EmploymentContractEvent";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { refusalOf, takeEvents } from "../sales/fixtures.ts";
import type { On } from "../databases.ts";
import {
  day,
  hire,
  hourly,
  idsOf,
  inCompany,
  type Needs,
  servicesOn,
  startContract,
  weekly,
} from "./fixtures.ts";

const some = Option.some;

/** The refusals of some calls, made one after another. */
const refusalsOf = <R>(calls: ReadonlyArray<Effect.Effect<unknown, BizError.BizError, R>>) =>
  Effect.forEach(calls, (call) => refusalOf(call), { concurrency: 1 });

const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

/** A segment as its days and its rate. */
const shown = ({ from, to, terms }: EmploymentContract.Segment) =>
  `${from} ${to} ${Schema.encodeSync(Decimal.Decimal)(terms.pay.rate.amount)}`;

/** Every rule of stored contracts, on one database. It is 1 January 1970 in Sydney as each begins. */
export const contractSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`contracts, ${name}`, (it) => {
    const test = <Refusal>(label: string, run: () => Effect.Effect<void, Refusal, Needs>) =>
      it.effect(label, (ctx) => Effect.andThen(guard(ctx), inCompany(Effect.suspend(run))));

    test("keeps every term as it was given", () =>
      Effect.gen(function* () {
        const contracts = yield* EmploymentContracts.EmploymentContracts;
        const { id: employeeId } = yield* hire("ana");
        const full = Decimal.make("7.6");
        const week = { monday: full, tuesday: full, wednesday: full, thursday: full, friday: full };
        const terms: EmploymentContract.Terms = {
          employmentType: "fixed-term",
          hours: {
            perWeek: Decimal.make("38"),
            pattern: some({ firstWeek: day("1970-01-01"), weeks: [week] }),
          },
          pay: {
            per: "year",
            rate: Money.make(Decimal.make("91234.5678"), Currency.make("AUD")),
            award: some({ award: "MA000004", classification: "Level 2" }),
          },
          payCalendar: some("fortnightly"),
          leaveProfile: some("standard"),
          retirementFund: some("fund-1"),
          probationEndsOn: some(day("1970-07-01")),
          notice: some({ count: 4, unit: "week" }),
          region: some({ country: Country.CountryCode.make("AU"), subdivision: "NSW" }),
        };
        const started = yield* contracts.start({
          employeeId,
          startsOn: day("1970-01-01"),
          endsOn: day("1970-12-31"),
          terms,
        });
        const { variations } = yield* contracts.vary(started.id, {
          effectiveFrom: day("1970-03-01"),
          changes: { notice: Option.none(), payCalendar: some("monthly") },
        });
        const stored = yield* contracts.get(started.id);
        expect(stored.terms).toEqual(terms);
        expect(stored.variations).toEqual(variations);
        expect(yield* contracts.asOf(employeeId, day("1970-02-28"))).toEqual(some(terms));
        expect(yield* contracts.asOf(employeeId, day("1970-12-31"))).toEqual(
          some({ ...terms, notice: Option.none(), payCalendar: some("monthly") }),
        );
        expect(yield* contracts.asOf(employeeId, day("1971-01-01"))).toEqual(Option.none());
        const elsewhere = contracts.get(started.id).pipe(Tenancy.withTenant(otherTenant));
        expect(yield* refusalOf(elsewhere)).toBe("NotFound");
      }));

    test("says from which day a back-dated variation is owed, and nothing when nothing changed", () =>
      Effect.gen(function* () {
        const contracts = yield* EmploymentContracts.EmploymentContracts;
        const { id: employeeId } = yield* hire("ana");
        const { id } = yield* startContract(employeeId, "1969-07-01");
        yield* contracts.vary(id, {
          effectiveFrom: day("1970-01-01"),
          changes: { pay: hourly("32") },
        });
        // The hours are what they were, so the variation is of the pay alone.
        yield* contracts.vary(id, {
          effectiveFrom: day("1969-12-01"),
          changes: { pay: hourly("31"), hours: weekly("38.0") },
        });
        yield* contracts.vary(id, {
          effectiveFrom: day("1969-12-15"),
          changes: { pay: hourly("31") },
        });
        const ids = { contractId: id, employeeId };
        const events = yield* takeEvents(EmploymentContractEvent);
        const { variations } = yield* contracts.get(id);
        expect(Array.map(variations, ({ effectiveFrom }) => effectiveFrom)).toEqual([
          "1969-12-01",
          "1970-01-01",
        ]);
        const [backdated, rise] = idsOf(variations);
        expect(Array.map(events, ({ type, payload }) => ({ type, payload }))).toEqual([
          { type: "hr.contract.started", payload: { ...ids, isBackdated: true } },
          {
            type: "hr.contract.varied",
            payload: { ...ids, isBackdated: false, variationId: rise, changed: ["pay"] },
          },
          {
            type: "hr.contract.varied",
            payload: { ...ids, isBackdated: true, variationId: backdated, changed: ["pay"] },
          },
        ]);
        const segments = yield* contracts.between({
          employeeIds: [employeeId],
          days: { from: day("1969-11-15"), to: day("1970-01-14") },
        });
        expect(Array.map(segments, shown)).toEqual([
          "1969-11-15 1969-11-30 30",
          "1969-12-01 1969-12-31 31",
          "1970-01-01 1970-01-14 32",
        ]);
      }));

    test("has one contract for an employee on any day, while the company employs them", () =>
      Effect.gen(function* () {
        const contracts = yield* EmploymentContracts.EmploymentContracts;
        const { id: employeeId } = yield* hire("ana", { startsOn: day("1970-02-01") });
        const { id, audit } = yield* startContract(employeeId, "1970-02-01");
        const pay = { pay: hourly("31") };
        expect(
          yield* refusalsOf([
            startContract(employeeId, "1970-01-31"),
            startContract(employeeId, "1971-02-01"),
            contracts.end(id, { endsOn: day("1970-01-31") }),
            contracts.end(id, { endsOn: day("1970-06-30") }),
            contracts.end(id, { endsOn: day("1970-06-29") }, audit.version),
            contracts.vary(id, { effectiveFrom: day("1970-07-01"), changes: pay }),
            contracts.vary(id, { effectiveFrom: day("1970-01-31"), changes: pay }),
            startContract(employeeId, "1970-06-30"),
            startContract(employeeId, "1970-08-01", { endsOn: day("1970-07-31") }),
          ]),
        ).toEqual([
          "hr.contract-outside-employment",
          "hr.contract-overlap",
          "ValidationError",
          "Accepted",
          "ConcurrencyConflict",
          "hr.contract-not-in-force",
          "hr.contract-not-in-force",
          "hr.contract-overlap",
          "ValidationError",
        ]);
        const next = yield* startContract(employeeId, "1970-07-01");
        expect(
          yield* refusalsOf([
            contracts.reopen(id),
            contracts.archive(next.id),
            contracts.reopen(id),
            contracts.restore(next.id),
            contracts.end(id, { endsOn: day("1970-06-30") }),
            contracts.restore(next.id),
          ]),
        ).toEqual([
          "hr.contract-overlap",
          "Accepted",
          "Accepted",
          "hr.contract-overlap",
          "Accepted",
          "Accepted",
        ]);
      }));

    test("tells a change of the past by the days that it changed", () =>
      Effect.gen(function* () {
        const contracts = yield* EmploymentContracts.EmploymentContracts;
        const { id: employeeId } = yield* hire("ana");
        const { id } = yield* startContract(employeeId, "1970-01-01");
        // 11 January, in Sydney.
        yield* TestClock.adjust("10 days");
        yield* contracts.end(id, { endsOn: day("1970-01-31") });
        yield* contracts.end(id, { endsOn: day("1970-01-10") });
        // Another last day gives back those after the earlier of the two.
        yield* contracts.end(id, { endsOn: day("1970-01-09") });
        yield* contracts.end(id, { endsOn: day("1970-01-31") });
        yield* contracts.reopen(id);
        yield* contracts.reopen(id);
        yield* contracts.archive(id);
        yield* contracts.restore(id);
        const ids = { contractId: id, employeeId };
        expect(
          Array.map(yield* takeEvents(EmploymentContractEvent), ({ type, payload }) => [
            type.replace("hr.contract.", ""),
            payload,
          ]),
        ).toEqual([
          ["started", { ...ids, isBackdated: false }],
          ["ended", { ...ids, isBackdated: false }],
          ["ended", { ...ids, isBackdated: false }],
          ["ended", { ...ids, isBackdated: true }],
          ["ended", { ...ids, isBackdated: true }],
          ["reopened", { ...ids, isBackdated: false }],
          ["archived", { ...ids, isBackdated: true }],
          ["restored", { ...ids, isBackdated: true }],
        ]);
      }));

    test("gives the terms of several employees, for the days each was employed", () =>
      Effect.gen(function* () {
        const contracts = yield* EmploymentContracts.EmploymentContracts;
        const employees = yield* Employees.Employees;
        const [ana, lee, kim] = [yield* hire("ana"), yield* hire("lee"), yield* hire("kim")];
        const second = yield* startContract(ana.id, "1970-01-16");
        const first = yield* startContract(ana.id, "1969-01-01", { endsOn: day("1970-01-10") });
        const other = yield* startContract(lee.id, "1970-01-01");
        const mistaken = yield* startContract(kim.id, "1970-01-01");
        yield* contracts.archive(mistaken.id);
        yield* employees.terminate(lee.id, { endsOn: day("1970-01-20") });
        const segments = yield* contracts.between({
          employeeIds: [lee.id, ana.id, kim.id, lee.id],
          days: { from: day("1970-01-01"), to: day("1970-01-31") },
        });
        expect(Array.map(segments, (each) => [each.contractId, shown(each)])).toEqual([
          [other.id, "1970-01-01 1970-01-20 30"],
          [first.id, "1970-01-01 1970-01-10 30"],
          [second.id, "1970-01-16 1970-01-31 30"],
        ]);
        const between = (employeeId: string, from: string, to: string) =>
          contracts.between({
            employeeIds: [ana.id, Employee.EmployeeId.make(employeeId)],
            days: { from: day(from), to: day(to) },
          });
        expect(
          yield* refusalsOf([
            between(other.id, "1970-01-01", "1970-01-31"),
            between(lee.id, "1970-01-31", "1970-01-01"),
          ]),
        ).toEqual(["NotFound", "ValidationError"]);
        expect(
          yield* contracts.between({
            employeeIds: [],
            days: { from: day("1970-01-01"), to: day("1970-01-31") },
          }),
        ).toEqual([]);

        const find = (query: EmploymentContract.ContractQuery) =>
          Effect.map(contracts.find(query), ({ items }) => Array.sort(idsOf(items), O.String));
        expect(yield* find({ employeeIds: [ana.id] })).toEqual(
          Array.sort([first.id, second.id], O.String),
        );
        expect(yield* find({ inForceOn: day("1970-01-10") })).toEqual(
          Array.sort([first.id, other.id], O.String),
        );
      }));

    test("says what payroll settles with somebody who leaves", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        const contracts = yield* EmploymentContracts.EmploymentContracts;
        const { id, companyId } = yield* hire("ana");
        expect(yield* refusalOf(employees.finalPay(id))).toBe("hr.not-terminated");
        const endsOn = day("1970-01-31");
        yield* employees.terminate(id, { endsOn, departure: { kind: "resignation" } });
        const settled = { employeeId: id, companyId, endsOn, leave: [] };
        const resigned = some({ kind: "resignation", reason: Option.none() });
        expect(yield* employees.finalPay(id)).toEqual({
          ...settled,
          departure: resigned,
          terms: Option.none(),
        });

        const contract = yield* startContract(id, "1970-01-01");
        yield* contracts.vary(contract.id, {
          effectiveFrom: endsOn,
          changes: { pay: hourly("31") },
        });
        yield* contracts.vary(contract.id, {
          effectiveFrom: day("1970-02-01"),
          changes: { pay: hourly("32") },
        });
        // The reason stays until another is given, and the same one again is no news.
        yield* employees.terminate(id, { endsOn });
        yield* employees.terminate(id, { endsOn, departure: { kind: "resignation" } });
        expect((yield* employees.finalPay(id)).departure).toEqual(resigned);
        const redundancy = { kind: "redundancy", reason: some("The shop closed") } as const;
        yield* employees.terminate(id, { endsOn, departure: redundancy });
        expect(yield* employees.finalPay(id)).toEqual({
          ...settled,
          departure: some(redundancy),
          terms: some({ ...contract.terms, pay: hourly("31") }),
        });

        // Whoever goes on after all leaves no reason behind for the next time.
        yield* employees.reinstate(id);
        yield* employees.terminate(id, { endsOn });
        expect((yield* employees.finalPay(id)).departure).toEqual(Option.none());
        const ids = { employeeId: id, partyId: (yield* employees.get(id)).partyId };
        expect(
          Array.map(yield* takeEvents(EmployeeEvent), ({ type, payload }) => ({ type, payload })),
        ).toEqual([
          { type: "hr.employee.hired", payload: ids },
          { type: "hr.employee.terminated", payload: ids },
          { type: "hr.employee.updated", payload: { ...ids, changed: ["departure"] } },
          { type: "hr.employee.reinstated", payload: ids },
          { type: "hr.employee.terminated", payload: ids },
        ]);
      }));

    test("starts one of two contracts that are entered at once", () =>
      Effect.gen(function* () {
        const { id } = yield* hire("ana");
        const start = refusalOf(startContract(id, "1970-01-01"));
        const outcomes = yield* Effect.all([start, start], { concurrency: "unbounded" }).pipe(
          TestClock.withLive,
        );
        expect(Array.sort(outcomes, O.String)).toEqual(["Accepted", "hr.contract-overlap"]);
      }));
  });
