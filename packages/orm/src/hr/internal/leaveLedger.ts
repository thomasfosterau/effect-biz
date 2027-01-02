/** What `LeaveLedger` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
import * as LeaveEntry from "@thomasfosterau/effect-biz/hr/LeaveEntry";
import * as LeaveEntryEvent from "@thomasfosterau/effect-biz/hr/LeaveEntryEvent";
import type * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
import * as LeaveType from "@thomasfosterau/effect-biz/hr/LeaveType";
import * as Id from "@thomasfosterau/effect-biz/Id";
import {
  documents,
  everyPage,
  happened,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import { changing, forCompanyOf, violation } from "./changing.js";
import { balanceOf, balancesOf, leaveTypesOf } from "./leaveBalances.js";

type Entry = LeaveEntry.LeaveEntry;
type Days = EmploymentContract.Days;
type Accrued = NonNullable<LeaveEntry.AccrueInput["employees"]>[number];

/** What an entry is made from: the rest is none unless given. */
type New = Pick<Entry, "companyId" | "employeeId" | "leaveTypeId" | "kind" | "on" | "amount"> &
  Partial<Entry>;

const given = Option.fromUndefinedOr;

const isIn =
  ({ from, to }: Days) =>
  (on: CalendarDate.CalendarDate) =>
    from <= on && on <= to;

const isAmount = Schema.is(Schema.toType(LeaveEntry.Amount));

/** Whether an entry was made for exactly these days. */
const isFor =
  ({ from, to }: Days) =>
  ({ accruedFrom, accruedTo }: Entry) =>
    Option.contains(accruedFrom, from) && Option.contains(accruedTo, to);

const isOfType = (leaveTypeId: LeaveType.LeaveTypeId) => (each: Pick<Entry, "leaveTypeId">) =>
  each.leaveTypeId === leaveTypeId;

const build = ([stores, companies, rules]: readonly [
  Effect.Success<typeof changing>,
  Company.CompanyRepository["Service"],
  LeaveRules.Service,
]) => {
  const { contracts, employees, leaveEntries, leaveTypes, command, chart, tools } = stores;
  const store = documents(LeaveEntry.ENTITY, leaveEntries, tools.recorder);

  /** Every entry of an employee that meets a condition. */
  const entriesOf = (
    employeeId: Employee.EmployeeId,
    query: Parameters<typeof leaveEntries.find>[0],
  ) => everyPage((page) => leaveEntries.find({ employeeIds: [employeeId], ...query }, page));

  const add = Effect.fnUntraced(function* (entry: New) {
    const id = yield* Effect.provideService(
      Id.generate(LeaveEntry.LeaveEntryId),
      Id.IdGenerator,
      tools.ids,
    );
    const next = new LeaveEntry.LeaveEntry({
      accruedFrom: Option.none(),
      accruedTo: Option.none(),
      reverses: Option.none(),
      source: Option.none(),
      note: Option.none(),
      ...entry,
      id,
      audit: yield* Audit.created,
    });
    return yield* store.insert({
      next,
      events: [happened(LeaveEntryEvent.Recorded, { entryId: id, employeeId: entry.employeeId })],
    });
  });

  /** An employee's contracts over some days. */
  const segmentsOf = Effect.fnUntraced(function* (employee: Employee.Employee, days: Days) {
    if (Audit.isArchived(employee)) return [];
    const found = yield* everyPage((page) =>
      contracts.find({ employeeIds: [employee.id], overlapping: days }, page),
    );
    const ordered = Array.sortWith(found, ({ startsOn }): string => startsOn, O.String);

    return Array.flatMap(ordered, (contract) =>
      EmploymentContract.segmentsOf(contract, employee, days),
    );
  });

  /** What the rule of a leave type says is due. */
  const dueOf = Effect.fnUntraced(function* (
    name: LeaveType.RuleName,
    request: LeaveRules.Request,
  ) {
    const broken = (reason: string) => () =>
      new BizError.BusinessRuleViolation({
        code: "hr.leave-rule-broken",
        reason,
        details: Option.some({ rule: name }),
      });
    const rule = yield* Effect.flatMap(rules.ruleNamed(name), (known) =>
      Effect.fromOption(known, broken("No leave rule has this name any more")),
    );
    const due = yield* rule(request);
    yield* refuseIf(
      !Array.every(
        due,
        ({ on, amount }) =>
          isIn(request.days)(on) && isAmount(amount) && !BigDecimal.isNegative(amount),
      ),
      broken("The rule gave leave for another day, or an amount that leave can't have"),
    );

    return due;
  });

  /** Puts what was accrued for an employee's days right. */
  const accrueFor = (
    { id: companyId, country }: Company.Company,
    { days, source }: LeaveEntry.AccrueInput,
    { employeeId, hours }: Accrued,
  ) =>
    command(
      Effect.gen(function* () {
        const employee = yield* employees.get(employeeId);
        yield* refuseIf(
          employee.companyId !== companyId,
          () => new BizError.NotFound({ entity: Employee.ENTITY, id: employeeId }),
        );
        const segments = yield* segmentsOf(employee, days);
        yield* refuseIf(
          Array.some(hours ?? [], ({ on }) => !Array.some(segments, (each) => isIn(each)(on))),
          () => violation("leave-outside-contract", "No contract covers a day of those hours"),
        );
        const types = yield* leaveTypesOf(stores, companyId);
        const accrued = yield* entriesOf(employeeId, { accruedOver: days });
        const others = Array.filter(
          yield* entriesOf(employeeId, { range: { on: { gte: days.from, lte: days.to } } }),
          (entry) => !isFor(days)(entry),
        );
        const openings = yield* leaveEntries.totals({
          companyId,
          employeeId: Option.some(employeeId),
          asOf: CalendarDate.addDays(days.from, -1),
        });
        const away = Array.flatMap(types, ({ id, unit, countsAsService }) =>
          countsAsService
            ? []
            : Array.map(
                Array.filter(others, (each) => each.leaveTypeId === id && each.kind === "taking"),
                ({ on, amount }) => ({ on, amount, unit }),
              ),
        );
        const served = LeaveRules.servedOn(segments, given(hours), away);
        const accruing = Array.flatMap(types, (type) =>
          Audit.isArchived(type)
            ? []
            : Array.map(Option.toArray(type.rule), (rule) => ({
                id: type.id,
                unit: type.unit,
                rule,
              })),
        );
        const added = yield* Effect.forEach(
          accruing,
          ({ id: leaveTypeId, unit, rule }) =>
            Effect.gen(function* () {
              const before = Array.filter(accrued, isOfType(leaveTypeId));
              yield* refuseIf(!Array.every(before, isFor(days)), () =>
                violation(
                  "leave-accrual-overlap",
                  "Leave was accrued for some of those days together with others",
                ),
              );
              const due = Array.isReadonlyArrayNonEmpty(served)
                ? yield* dueOf(rule, {
                    days,
                    employment: employee,
                    country,
                    unit,
                    served,
                    opening: LeaveEntry.totalOf(Array.filter(openings, isOfType(leaveTypeId))),
                    entries: Array.filter(others, isOfType(leaveTypeId)),
                  })
                : [];
              return yield* Effect.forEach(
                LeaveRules.correctionsOf(before, due),
                (correction) =>
                  add({
                    ...correction,
                    companyId,
                    employeeId,
                    leaveTypeId,
                    accruedFrom: Option.some(days.from),
                    accruedTo: Option.some(days.to),
                    source: given(source),
                  }),
                { concurrency: 1 },
              );
            }),
          { concurrency: 1 },
        );

        return Array.flatten(added);
      }),
    );

  const todayUnless = (companyId: Tenancy.CompanyId, asOf?: CalendarDate.CalendarDate) =>
    asOf === undefined ? chart.todayIn(companyId) : Effect.succeed(asOf);

  const implementation: LeaveLedger.Implementation = {
    accrue: Effect.fnUntraced(function* (input) {
      const company = yield* Effect.flatMap(Tenancy.currentCompany, companies.get);
      const whom =
        input.employees ??
        Array.map(
          yield* everyPage((page) =>
            employees.find({ eq: { companyId: company.id }, employedDuring: input.days }, page),
          ),
          ({ id }): Accrued => ({ employeeId: id }),
        );
      const added = yield* Effect.forEach(whom, (each) => accrueFor(company, input, each), {
        concurrency: 1,
      });

      return Array.flatten(added);
    }),
    record: ({ amount, source, note, ...input }) =>
      command(
        forCompanyOf(employees.get(input.employeeId), (employee) =>
          Effect.gen(function* () {
            const { employeeId, leaveTypeId, kind, on } = input;
            const { companyId } = employee;
            const [type] = yield* leaveTypes.getMany([leaveTypeId]);
            if (type === undefined || type.companyId !== companyId || Audit.isArchived(type)) {
              return yield* BizError.invalid(
                ["leaveTypeId"],
                "Not an active leave type of the company",
              );
            }
            yield* refuseIf(
              Audit.isArchived(employee) ||
                (kind === "taking" && !Employee.isEmployedOn(employee, on)),
              () =>
                violation("leave-outside-employment", "The company does not employ them that day"),
            );
            const change = LeaveEntry.signed(kind, amount);
            if (type.whenShort === "refuse" && (kind === "taking" || kind === "payout")) {
              const totals = yield* leaveEntries.totals({
                companyId,
                employeeId: Option.some(employeeId),
                asOf: on,
              });
              const later = yield* entriesOf(employeeId, {
                eq: { leaveTypeId },
                range: { on: { gt: on } },
              });
              const then = LeaveEntry.totalOf(
                Array.filter(totals, (each) => each.leaveTypeId === leaveTypeId),
              );
              yield* refuseIf(
                BigDecimal.isNegative(BigDecimal.sum(LeaveEntry.lowestFrom(then, later), change)),
                () => violation("leave-short", "There is not that much of the leave"),
              );
            }
            return yield* add({
              ...input,
              companyId,
              amount: change,
              source: given(source),
              note: given(note),
            });
          }),
        ),
      ),
    reverse: (id, input) =>
      command(
        forCompanyOf(leaveEntries.get(id), (entry) =>
          Effect.gen(function* () {
            const { items } = yield* leaveEntries.find({ reversing: id }, { limit: 1 });
            yield* refuseIf(
              Option.isSome(entry.accruedFrom) ||
                Option.isSome(entry.reverses) ||
                Array.isReadonlyArrayNonEmpty(items),
              () =>
                violation(
                  "leave-not-reversible",
                  "A rule made the entry, it is a reversal itself, or it was taken back already",
                ),
            );
            const { companyId, employeeId, leaveTypeId, kind, on, amount, source } = entry;
            return yield* add({
              companyId,
              employeeId,
              leaveTypeId,
              kind,
              on,
              amount: BigDecimal.negate(amount),
              reverses: Option.some(id),
              source,
              note: given(input?.note),
            });
          }),
        ),
      ),
    balances: Effect.fnUntraced(function* (employeeId, asOf) {
      const employee = yield* employees.get(employeeId);
      const day = yield* todayUnless(employee.companyId, asOf);
      const balances = yield* balancesOf(stores, employee, day);

      return Array.map(balances, balanceOf);
    }),
    statement: Effect.fnUntraced(function* (employeeId, { leaveTypeId, days }) {
      const { companyId } = yield* employees.get(employeeId);
      const type = yield* leaveTypes.get(leaveTypeId);
      yield* refuseIf(
        type.companyId !== companyId,
        () => new BizError.NotFound({ entity: LeaveType.ENTITY, id: leaveTypeId }),
      );
      const totals = yield* leaveEntries.totals({
        companyId,
        employeeId: Option.some(employeeId),
        asOf: CalendarDate.addDays(days.from, -1),
      });
      const entries = yield* entriesOf(employeeId, {
        eq: { leaveTypeId },
        range: { on: { gte: days.from, lte: days.to } },
        sort: [{ field: "on", direction: "asc" }],
      });
      const opening = LeaveEntry.totalOf(
        Array.filter(totals, (each) => each.leaveTypeId === leaveTypeId),
      );

      return {
        opening,
        entries,
        closing: BigDecimal.sum(opening, LeaveEntry.totalOf(entries)),
      };
    }),
    find: (query, request) => leaveEntries.find(query, request),
    liability: Effect.fnUntraced(function* (asOf) {
      const company = yield* Effect.flatMap(Tenancy.currentCompany, companies.get);
      const day = yield* todayUnless(company.id, asOf);
      const payable = Array.filter(
        yield* leaveTypesOf(stores, company.id),
        ({ isPaidOut }) => isPaidOut,
      );
      const totals = yield* leaveEntries.totals({
        companyId: company.id,
        employeeId: Option.none(),
        asOf: day,
      });
      const owed = Array.flatMap(totals, ({ employeeId, leaveTypeId, amount }) =>
        Array.map(
          Array.filter(payable, ({ id }) => id === leaveTypeId && !BigDecimal.isZero(amount)),
          ({ unit }) => ({ employeeId, leaveTypeId, unit, balance: amount }),
        ),
      );
      const whom = yield* employees.getMany(
        Array.dedupe(Array.map(owed, ({ employeeId }) => employeeId)),
      );
      const terms = HashMap.fromIterable(
        yield* Effect.forEach(
          whom,
          (employee) => {
            const on = Option.getOrElse(
              Option.filter(employee.endsOn, (end) => end < day),
              () => day,
            );
            return Effect.map(
              segmentsOf(employee, { from: on, to: on }),
              (segments) => [employee.id, Array.head(segments)] as const,
            );
          },
          { concurrency: 1 },
        ),
      );

      return Array.map(
        Array.sortWith(owed, ({ employeeId }): string => employeeId, O.String),
        (each) => ({
          ...each,
          value: Option.flatMap(Option.flatten(HashMap.get(terms, each.employeeId)), (segment) =>
            LeaveEntry.valueOf(
              { amount: each.balance, unit: each.unit },
              segment.terms,
              company.rounding,
            ),
          ),
        }),
      );
    }),
  };
  return implementation;
};

/** What `LeaveLedger` calls. */
export const leaveLedger = Effect.map(
  Effect.all([changing, Company.CompanyRepository, LeaveRules.LeaveRules], { concurrency: 1 }),
  build,
);
