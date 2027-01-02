import { layer } from "@effect/vitest";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as LeaveEntry from "@thomasfosterau/effect-biz/hr/LeaveEntry";
import * as LeaveEntryEvent from "@thomasfosterau/effect-biz/hr/LeaveEntryEvent";
import * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
import * as LeaveType from "@thomasfosterau/effect-biz/hr/LeaveType";
import * as LeaveTypeEvent from "@thomasfosterau/effect-biz/hr/LeaveTypeEvent";
import * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { between } from "../../../../tests/properties.ts";
import { refusalOf, takeEvents } from "../sales/fixtures.ts";
import type { On } from "../databases.ts";
import {
  day,
  hire,
  hourly,
  inCompany,
  type Needs,
  servicesOn,
  startContract,
  weekly,
} from "./fixtures.ts";

const shown = Schema.encodeSync(Decimal.Decimal);

const refusalsOf = <R>(calls: ReadonlyArray<Effect.Effect<unknown, BizError.BizError, R>>) =>
  Effect.forEach(calls, (call) => refusalOf(call), { concurrency: 1 });

const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

const annual = {
  code: "annual",
  name: "Annual leave",
  unit: "hour",
  rule: "test.annual",
  isPaid: true,
  isPaidOut: true,
} as const;

const unpaid = {
  code: "unpaid",
  name: "Unpaid leave",
  unit: "day",
  isPaid: false,
  whenShort: "allow",
} as const;

const newType = (input: LeaveType.CreateInput) =>
  LeaveTypes.LeaveTypes.use((types) => types.create(input));

/** Somebody on 38 hours a week from the start of 1970, which was a Thursday. */
const employed = Effect.fnUntraced(function* (name: string) {
  const { id } = yield* hire(name);
  const { id: contractId } = yield* startContract(id, "1970-01-01");

  return { id, contractId };
});

const days = (from: string, to: string) => ({ from: day(from), to: day(to) });

const fortnight = days("1970-01-05", "1970-01-18");

const accrue = (
  period: LeaveEntry.AccrueInput["days"],
  input: Partial<LeaveEntry.AccrueInput> = {},
) => LeaveLedger.LeaveLedger.use((ledger) => ledger.accrue({ days: period, ...input }));

/** An employee's balances by code. */
const balancesOf = (id: Employee.EmployeeId, asOf: string) =>
  LeaveLedger.LeaveLedger.use((ledger) =>
    Effect.map(
      ledger.balances(id, day(asOf)),
      Array.map(({ code, amount }) => `${code} ${shown(amount)}`),
    ),
  );

const linesOf = Array.map(
  ({ on, kind, amount }: LeaveEntry.LeaveEntry) => `${on} ${kind} ${shown(amount)}`,
);

/** What may be done to somebody's leave in ten days, some of it taken back at once. */
const deeds = Arbitrary.array(
  Arbitrary.all({
    kind: Arbitrary.schema(Schema.Literals(["adjustment", "taking", "payout", "forfeiture"])),
    date: between(10, 19),
    amount: Arbitrary.map((millionths: number) =>
      BigDecimal.make(BigInt(millionths), LeaveEntry.scale),
    )(between(1, 20_000_000)),
    isBack: Arbitrary.schema(Schema.Boolean),
  }),
  { maxLength: 12 },
);

/** Every rule of stored leave, on one database. It is 1 January 1970 in Sydney as each begins. */
export const leaveSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`leave, ${name}`, (it) => {
    const test = <Refusal>(label: string, run: () => Effect.Effect<void, Refusal, Needs>) =>
      it.effect(label, (ctx) => Effect.andThen(guard(ctx), inCompany(Effect.suspend(run))));

    test("keeps leave types, each under a code of its own and a rule that is known", () =>
      Effect.gen(function* () {
        const types = yield* LeaveTypes.LeaveTypes;
        const made = yield* newType(annual);
        expect(made).toMatchObject({
          countsAsService: true,
          countsForRetirement: true,
          whenShort: "refuse",
        });
        expect(yield* types.get(made.id)).toEqual(made);
        expect(
          yield* refusalsOf([
            newType({ ...annual, code: "ANNUAL" }),
            newType({ ...annual, code: "other", rule: "AU.annual" }),
            types.update(made.id, { rule: Option.some("AU.annual") }),
            types.update(made.id, { name: "Holidays", rule: Option.none() }, 7),
            types.update(made.id, { name: "Holidays" }, 1),
            types.archive(made.id),
            newType(annual),
            types.restore(made.id),
            types.get(made.id).pipe(Tenancy.withTenant(otherTenant)),
          ]),
        ).toEqual([
          "AlreadyExists",
          "ValidationError",
          "ValidationError",
          "ConcurrencyConflict",
          "Accepted",
          "Accepted",
          "AlreadyExists",
          "Accepted",
          "NotFound",
        ]);
        const events = yield* takeEvents(LeaveTypeEvent);
        expect(Array.map(events, ({ type }) => type)).toEqual([
          "hr.leave-type.created",
          "hr.leave-type.updated",
          "hr.leave-type.archived",
          "hr.leave-type.restored",
        ]);
      }));

    test("accrues leave for everybody employed, and for the same days only what is new", () =>
      Effect.gen(function* () {
        const contracts = yield* EmploymentContracts.EmploymentContracts;
        yield* newType(annual);
        const ana = yield* employed("ana");
        const lee = yield* employed("lee");
        yield* hire("kim"); // has no contract
        yield* hire("sam", { startsOn: day("1970-02-01") });
        // 76 hours × 4 ÷ 52 is 5.84615…
        expect(linesOf(yield* accrue(fortnight))).toEqual([
          "1970-01-18 accrual 5.8462",
          "1970-01-18 accrual 5.8462",
        ]);
        expect(yield* accrue(fortnight)).toEqual([]);
        // Ana turns out to have worked 19 hours a week in the second: 57 in all.
        yield* contracts.vary(ana.contractId, {
          effectiveFrom: day("1970-01-12"),
          changes: { hours: weekly("19") },
        });
        const [correction, ...rest] = yield* accrue(fortnight);
        expect(rest).toEqual([]);
        expect(correction).toMatchObject({
          employeeId: ana.id,
          accruedFrom: Option.some(fortnight.from),
        });
        expect(yield* balancesOf(ana.id, "1970-01-17")).toEqual(["annual 0"]);
        expect(yield* balancesOf(ana.id, "1970-01-18")).toEqual(["annual 4.3846"]);
        expect(yield* balancesOf(lee.id, "1970-01-18")).toEqual(["annual 5.8462"]);
        expect(
          yield* refusalsOf([
            accrue(days("1970-01-18", "1970-01-31")),
            accrue(days("1970-01-05", "1970-01-11")),
            accrue(days("1970-01-19", "1970-01-31")),
          ]),
        ).toEqual(["hr.leave-accrual-overlap", "hr.leave-accrual-overlap", "Accepted"]);
        // A contract that should not have been gave her no leave.
        yield* contracts.archive(ana.contractId);
        yield* accrue(fortnight, { employees: [{ employeeId: ana.id }] });
        expect(yield* balancesOf(ana.id, "1970-01-18")).toEqual(["annual 0"]);
      }));

    test("accrues by the hours that payroll gives, or the contract's less unpaid leave", () =>
      Effect.gen(function* () {
        const ledger = yield* LeaveLedger.LeaveLedger;
        const { id: leaveTypeId } = yield* newType(annual);
        const away = yield* newType(unpaid);
        const ana = yield* employed("ana");
        const take = (on: string, type: LeaveType.LeaveTypeId) =>
          ledger.record({
            employeeId: ana.id,
            leaveTypeId: type,
            kind: "taking",
            on: day(on),
            amount: Decimal.one,
          });
        // Two days of 7.6 hours, and half a fortnight's leave from 60.8 hours.
        yield* take("1970-01-06", away.id);
        yield* take("1970-01-07", away.id);
        yield* accrue(fortnight);
        expect(yield* balancesOf(ana.id, "1970-01-18")).toEqual(["annual 4.6769", "unpaid -2"]);
        // Paid leave is time worked.
        yield* take("1970-01-18", leaveTypeId);
        expect(yield* accrue(fortnight)).toEqual([]);

        const given = (on: string, hours: string) => [
          { employeeId: ana.id, hours: [{ on: day(on), hours: Decimal.make(hours) }] },
        ];
        yield* accrue(fortnight, { employees: given("1970-01-10", "13") });
        expect(yield* balancesOf(ana.id, "1970-01-18")).toEqual(["annual 0", "unpaid -2"]);
        expect(
          yield* refusalsOf([
            accrue(fortnight, { employees: given("1970-01-19", "13") }),
            accrue(days("1969-12-22", "1970-01-04"), { employees: given("1969-12-31", "13") }),
            accrue(fortnight, { employees: given("1970-01-10", "-1") }),
          ]),
        ).toEqual(["hr.leave-outside-contract", "hr.leave-outside-contract", "ValidationError"]);
      }));

    test("gives a rule the balance before, and refuses what a rule should not answer", () =>
      Effect.gen(function* () {
        const ledger = yield* LeaveLedger.LeaveLedger;
        const types = yield* LeaveTypes.LeaveTypes;
        const { id: leaveTypeId } = yield* newType({
          code: "care",
          name: "Care",
          unit: "day",
          rule: "test.yearly",
          isPaid: true,
        });
        const ana = yield* employed("ana");
        const year = (of: number) => days(`${of}-01-01`, `${of}-12-31`);
        yield* accrue(year(1970));
        yield* ledger.record({
          employeeId: ana.id,
          leaveTypeId,
          kind: "taking",
          on: day("1970-06-01"),
          amount: Decimal.make("1.5"),
        });
        expect(linesOf(yield* accrue(year(1971)))).toEqual([
          "1971-01-01 forfeiture -3.5",
          "1971-01-01 accrual 5",
        ]);
        const { opening, entries, closing } = yield* ledger.statement(ana.id, {
          leaveTypeId,
          days: days("1970-06-01", "1971-12-31"),
        });
        expect([shown(opening), ...linesOf(entries), shown(closing)]).toEqual([
          "5",
          "1970-06-01 taking -1.5",
          "1971-01-01 forfeiture -3.5",
          "1971-01-01 accrual 5",
          "5",
        ]);
        expect(Array.getSomes(Array.map(entries, ({ note }) => note))).toEqual([
          "Five days a year",
        ]);
        yield* types.update(leaveTypeId, { rule: Option.some("test.broken") });
        expect(yield* refusalOf(accrue(year(1972)))).toBe("hr.leave-rule-broken");
      }));

    test("takes no more leave than there is, then or later, unless the type allows it", () =>
      Effect.gen(function* () {
        const ledger = yield* LeaveLedger.LeaveLedger;
        const types = yield* LeaveTypes.LeaveTypes;
        const employees = yield* Employees.Employees;
        const { id: leaveTypeId } = yield* newType(annual);
        const ana = yield* employed("ana");
        const record = (
          kind: LeaveEntry.RecordInput["kind"],
          on: string,
          amount: string,
          input: Partial<LeaveEntry.RecordInput> = {},
        ) =>
          ledger.record({
            employeeId: ana.id,
            leaveTypeId,
            kind,
            on: day(on),
            amount: Decimal.make(amount),
            ...input,
          });
        yield* record("adjustment", "1970-01-10", "10");
        yield* record("taking", "1970-03-01", "6");
        yield* employees.terminate(ana.id, { endsOn: day("1970-06-30") });
        const stranger = LeaveType.LeaveTypeId.make(ana.id);
        expect(
          yield* refusalsOf([
            record("taking", "1970-01-09", "1"), // before there was any
            record("taking", "1970-02-01", "4.000001"), // enough then, but not in March
            record("payout", "1970-06-30", "4.1"),
            record("taking", "1970-02-01", "0"),
            record("taking", "1970-02-01", "-1"),
            record("taking", "1970-02-01", "0.0000001"),
            record("taking", "1970-07-01", "1"),
            record("taking", "1970-02-01", "1", { leaveTypeId: stranger }),
            record("taking", "1970-02-01", "3.9"),
            record("adjustment", "1970-02-01", "-0.1"),
            record("forfeiture", "1970-07-01", "1"), // may go below zero
          ]),
        ).toEqual([
          "hr.leave-short",
          "hr.leave-short",
          "hr.leave-short",
          "ValidationError",
          "ValidationError",
          "ValidationError",
          "hr.leave-outside-employment",
          "ValidationError",
          "Accepted",
          "Accepted",
          "Accepted",
        ]);
        expect(yield* balancesOf(ana.id, "1970-03-01")).toEqual(["annual 0"]);
        yield* types.update(leaveTypeId, { whenShort: "allow" });
        yield* record("taking", "1970-04-01", "7.6");
        expect(yield* balancesOf(ana.id, "1970-07-01")).toEqual(["annual -8.6"]);
        // An archived type is shown while there is some of it, and takes no more.
        yield* types.archive(leaveTypeId);
        expect(yield* balancesOf(ana.id, "1970-07-01")).toEqual(["annual -8.6"]);
        expect(yield* balancesOf(ana.id, "1970-01-01")).toEqual([]);
        expect(yield* refusalOf(record("taking", "1970-04-01", "1"))).toBe("ValidationError");
      }));

    test("takes an entry back once, and not what a rule made", () =>
      Effect.gen(function* () {
        const ledger = yield* LeaveLedger.LeaveLedger;
        const { id: leaveTypeId } = yield* newType(annual);
        const ana = yield* employed("ana");
        const [accrued] = yield* accrue(fortnight);
        const source = { entityKind: "LeaveRequest", entityId: "r-1" };
        const taken = yield* ledger.record({
          employeeId: ana.id,
          leaveTypeId,
          kind: "taking",
          on: day("1970-01-19"),
          amount: Decimal.make("3.8"),
          source,
        });
        const back = yield* ledger.reverse(taken.id, { note: "Came to work" });
        expect(back).toMatchObject({
          kind: "taking",
          on: "1970-01-19",
          reverses: Option.some(taken.id),
          source: Option.some(source),
        });
        expect(
          yield* refusalsOf([
            ledger.reverse(taken.id),
            ledger.reverse(back.id),
            ...Array.map(Array.fromNullishOr(accrued), ({ id }) => ledger.reverse(id)),
          ]),
        ).toEqual([
          "hr.leave-not-reversible",
          "hr.leave-not-reversible",
          "hr.leave-not-reversible",
        ]);
        expect(yield* balancesOf(ana.id, "1970-01-19")).toEqual(["annual 5.8462"]);
        const { items } = yield* ledger.find({ employeeIds: [ana.id], eq: { kind: "taking" } });
        expect(items).toHaveLength(2);
        const events = yield* takeEvents(LeaveEntryEvent);
        expect(Array.map(events, ({ payload }) => payload)).toContainEqual({
          entryId: back.id,
          employeeId: ana.id,
        });
        expect(
          yield* refusalOf(ledger.balances(ana.id).pipe(Tenancy.withTenant(otherTenant))),
        ).toBe("NotFound");
      }));

    test("values what is paid out, at the rate of the day or of who left at the last one's", () =>
      Effect.gen(function* () {
        const ledger = yield* LeaveLedger.LeaveLedger;
        const employees = yield* Employees.Employees;
        const contracts = yield* EmploymentContracts.EmploymentContracts;
        const { id: leaveTypeId } = yield* newType(annual);
        const sick = yield* newType({ ...annual, code: "sick", isPaidOut: false });
        const ana = yield* employed("ana");
        const lee = yield* employed("lee");
        const kim = yield* hire("kim");
        const credit = (employeeId: Employee.EmployeeId, type: LeaveType.LeaveTypeId) =>
          ledger.record({
            employeeId,
            leaveTypeId: type,
            kind: "adjustment",
            on: day("1970-01-01"),
            amount: Decimal.make("10"),
          });
        yield* Effect.forEach([ana.id, lee.id, kim.id], (id) => credit(id, leaveTypeId), {
          concurrency: 1,
        });
        yield* credit(ana.id, sick.id);
        yield* contracts.vary(ana.contractId, {
          effectiveFrom: day("1970-02-01"),
          changes: { pay: hourly("32") },
        });
        yield* employees.terminate(lee.id, { endsOn: day("1970-01-31") });
        const owed = yield* ledger.liability(day("1970-02-01"));
        expect(
          Array.map(owed, ({ employeeId, value }) => [
            employeeId,
            Option.map(value, ({ amount }) => shown(amount)),
          ]),
        ).toEqual(
          Array.sortWith(
            [
              [ana.id, Option.some("320")],
              [lee.id, Option.some("300")],
              [kim.id, Option.none()],
            ] as const,
            ([id]): string => id,
            O.String,
          ),
        );
        const { leave } = yield* employees.finalPay(lee.id);
        expect(Array.map(leave, ({ code, amount }) => [code, shown(amount)])).toEqual([
          ["annual", "10"],
        ]);
      }));

    test("takes the last of somebody's leave once, when it is taken twice at once", () =>
      Effect.gen(function* () {
        const ledger = yield* LeaveLedger.LeaveLedger;
        const { id: leaveTypeId } = yield* newType(annual);
        const ana = yield* employed("ana");
        const entry = { employeeId: ana.id, leaveTypeId, on: day("1970-01-05") };
        yield* ledger.record({ ...entry, kind: "adjustment", amount: Decimal.one });
        const take = refusalOf(ledger.record({ ...entry, kind: "taking", amount: Decimal.one }));
        const outcomes = yield* Effect.all([take, take], { concurrency: "unbounded" }).pipe(
          TestClock.withLive,
        );
        expect(Array.sort(outcomes, O.String)).toEqual(["Accepted", "hr.leave-short"]);
      }));

    test("has the balance on each day that what was recorded comes to, whatever it was", () =>
      Effect.gen(function* () {
        const ledger = yield* LeaveLedger.LeaveLedger;
        const { id: leaveTypeId } = yield* newType(annual);
        const runs = yield* Ref.make(0);
        const failure = yield* Arbitrary.checkEffect(
          deeds,
          Effect.fnUntraced(function* (does) {
            const { id: employeeId } = yield* hire(
              `ana${yield* Ref.updateAndGet(runs, (count) => count + 1)}`,
            );
            const made = yield* Effect.forEach(
              does,
              ({ kind, date, amount, isBack }) =>
                Effect.gen(function* () {
                  const on = day(`1970-01-${date}`);
                  const entry = yield* ledger.record({ employeeId, leaveTypeId, kind, on, amount });
                  const change = kind === "adjustment" ? amount : BigDecimal.negate(amount);
                  if (!isBack) return [{ on, change }];
                  yield* ledger.reverse(entry.id);

                  return [
                    { on, change },
                    { on, change: BigDecimal.negate(change) },
                  ];
                }).pipe(Effect.catchTag("BusinessRuleViolation", () => Effect.succeed([]))),
              { concurrency: 1 },
            );
            const agrees = yield* Effect.forEach(
              ["1970-01-10", "1970-01-14", "1970-01-19"],
              Effect.fnUntraced(function* (date) {
                const { items } = yield* ledger.find({ employeeIds: [employeeId] });
                const until = Array.filter(items, ({ on }) => on <= date);
                const expected = shown(
                  BigDecimal.sumAll(
                    Array.flatMap(Array.flatten(made), ({ on, change }) =>
                      on <= date ? [change] : [],
                    ),
                  ),
                );
                const balances = yield* balancesOf(employeeId, date);

                return (
                  shown(LeaveEntry.totalOf(until)) === expected &&
                  balances.join() === `annual ${expected}`
                );
              }),
              { concurrency: 1 },
            );

            return Array.every(agrees, (each) => each);
          }),
          { runs: 20, seed: 89 },
        );
        expect(Option.fromNullishOr(Arbitrary.formatCheckFailure(failure))).toEqual(Option.none());
      }));
  });
