/** Who reports to whom today, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Reporting from "@thomasfosterau/effect-biz/hr/Reporting";
import { everyPage, todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import { HrStores } from "./stores.js";

/** What reads the chart, as it is today in each company. */
export const reporting = Effect.map(
  Effect.all({ stores: HrStores, companies: Company.CompanyRepository }, { concurrency: 1 }),
  ({ stores: { departments, positions, employees }, companies }) => {
    /** The date it is where a company is. */
    const todayIn = (companyId: Tenancy.CompanyId) =>
      Effect.flatMap(companies.get(companyId), todayAt);

    /** Those of some employees who work today. */
    const workingNow = Effect.fnUntraced(function* (found: ReadonlyArray<Employee.Employee>) {
      const active = Array.filter(found, (each) => !Audit.isArchived(each));
      const days = HashMap.fromIterable(
        yield* Effect.forEach(
          Array.dedupe(Array.map(active, ({ companyId }) => companyId)),
          (companyId) => Effect.map(todayIn(companyId), (day) => [companyId, day] as const),
          { concurrency: 1 },
        ),
      );

      return Array.filter(active, (each) =>
        Option.exists(HashMap.get(days, each.companyId), (day) => Employee.isEmployedOn(each, day)),
      );
    });

    /** Everybody who works for any of the tenant's companies today. */
    const everybody = Effect.fnUntraced(function* () {
      // Yesterday in UTC is today or earlier everywhere, so nobody is left out.
      const notEndedOn = CalendarDate.addDays(CalendarDate.fromDateTime(yield* DateTime.now), -1);
      return yield* Effect.flatMap(
        everyPage((page) => employees.find({ notEndedOn }, page)),
        workingNow,
      );
    });

    const lookup = {
      employee: (id: Employee.EmployeeId) =>
        Effect.map(Effect.flatMap(employees.getMany([id]), workingNow), Array.head),
      holders: (id: Employee.Employee["positionId"] extends Option.Option<infer P> ? P : never) =>
        Effect.flatMap(
          everyPage((page) => employees.find({ positionIds: [id] }, page)),
          workingNow,
        ),
      department: (id: Reporting.Part["id"]) => Effect.map(departments.getMany([id]), Array.head),
      position: (id: Reporting.Job["id"]) => Effect.map(positions.getMany([id]), Array.head),
    };

    return {
      todayIn,
      workingNow,
      managerOf: (employee: Employee.Employee) => Reporting.managerOf(lookup, employee),
      managersOf: (employee: Employee.Employee) => Reporting.managersOf(lookup, employee),
      headOf: (id: Reporting.Part["id"]) => Reporting.headOf(lookup, id),
      reportsOf: Effect.fnUntraced(function* (id: Employee.EmployeeId) {
        const all = yield* everybody();
        const inMemory = Reporting.lookupIn({
          employees: all,
          departments: yield* everyPage((page) => departments.find({ archived: "include" }, page)),
          positions: yield* everyPage((page) => positions.find({ archived: "include" }, page)),
        });
        return yield* Reporting.reportsIn(inMemory, all, id);
      }),
    };
  },
);
