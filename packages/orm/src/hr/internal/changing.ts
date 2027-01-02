/** What every command that changes the chart is made with. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Department from "@thomasfosterau/effect-biz/hr/Department";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import type * as Position from "@thomasfosterau/effect-biz/hr/Position";
import { lifecycleTools, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { reporting } from "./reporting.js";
import { HrStores } from "./stores.js";

/** A rule of this module that a command breaks. */
export const violation = (code: string, reason: string) =>
  new BizError.BusinessRuleViolation({
    code: `hr.${code}`,
    reason,
    details: Option.none(),
  });

/** What an id of an option names, when it names something. */
const named = <K, A, E, R>(id: Option.Option<K>, check: (id: K) => Effect.Effect<A, E, R>) =>
  Effect.transposeOption(Option.map(id, check));

/** An active one of a company's, or else an error at the input's field. */
const activeIn =
  <K extends string, A extends Audit.Audited & { readonly companyId: Tenancy.CompanyId }, E, R>(
    {
      getMany,
    }: { readonly getMany: (ids: ReadonlyArray<K>) => Effect.Effect<ReadonlyArray<A>, E, R> },
    field: string,
    message: string,
  ) =>
  (companyId: Tenancy.CompanyId, id: Option.Option<K>) =>
    named(id, (given) =>
      Effect.flatMap(getMany([given]), (found) =>
        Effect.fromOption(
          Array.findFirst(found, (each) => each.companyId === companyId && !Audit.isArchived(each)),
          () => BizError.invalid([field], message),
        ),
      ),
    );

/** Refuses what would put something above itself, as `aboveOf` leads up from it. */
const acyclic = <K extends string, E, R>(
  self: K,
  above: Option.Option<K>,
  aboveOf: (id: K) => Effect.Effect<Option.Option<K>, E, R>,
  refusal: () => BizError.BusinessRuleViolation,
): Effect.Effect<void, E | BizError.BusinessRuleViolation, R> =>
  Option.match(above, {
    onNone: () => Effect.void,
    onSome: (id) =>
      Effect.andThen(
        refuseIf(id === self, refusal),
        Effect.flatMap(aboveOf(id), (next) => acyclic(self, next, aboveOf, refusal)),
      ),
  });

/** What something leads up to, one step at a time. */
const stepsOf =
  <K extends string, A, E, R>(
    getMany: (ids: ReadonlyArray<K>) => Effect.Effect<ReadonlyArray<A>, E, R>,
    above: (row: A) => Option.Option<K>,
  ) =>
  (id: K) =>
    Effect.map(getMany([id]), (found) => Option.flatMap(Array.head(found), above));

/** The stores, and the checks that a change to the chart has to pass. */
export const changing = Effect.map(
  Effect.all({ stores: HrStores, tools: lifecycleTools, chart: reporting }, { concurrency: 1 }),
  ({ stores, tools, chart }) => {
    const { departments, positions, employees, hold } = stores;

    /** An employee who has not left, whichever company they work for, or else an error at the field. */
    const colleague = (field: string, id: Option.Option<Employee.EmployeeId>) =>
      named(id, (given) =>
        Effect.gen(function* () {
          const refused = BizError.invalid([field], "Not somebody who works for the tenant");
          const [found] = yield* employees.getMany([given]);
          if (found === undefined || Audit.isArchived(found)) return yield* refused;
          const today = yield* chart.todayIn(found.companyId);
          yield* refuseIf(
            Option.exists(found.endsOn, (end) => end < today),
            () => refused,
          );

          return found;
        }),
      );

    return {
      ...stores,
      tools,
      chart,
      colleague,
      /** Runs a command with the tenant's chart held, in one unit of work. */
      command: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        UnitOfWork.within(tools.unitOfWork, Effect.andThen(hold, effect)),
      activeDepartment: (field: string) =>
        activeIn(departments, field, "Not an active department of the company"),
      activePosition: (field: string) =>
        activeIn(positions, field, "Not an active position of the company"),
      /** Refuses a department as part of itself. */
      checkParent: (self: Department.DepartmentId, parentId: Option.Option<typeof self>) =>
        acyclic(
          self,
          parentId,
          stepsOf(departments.getMany, (row) => row.parentId),
          () => violation("department-cycle", "A department is not part of itself"),
        ),
      /** Refuses a position that reports to itself. */
      checkReportsTo: (self: Position.PositionId, reportsToId: Option.Option<typeof self>) =>
        acyclic(
          self,
          reportsToId,
          stepsOf(positions.getMany, (row) => row.reportsToId),
          () => violation("position-cycle", "A position does not report to itself"),
        ),
      /** Refuses a manager who was told to report to the employee. */
      checkManager: (self: Employee.EmployeeId, managerId: Option.Option<typeof self>) =>
        acyclic(
          self,
          managerId,
          stepsOf(employees.getMany, (row) => row.managerId),
          () => violation("manager-cycle", "Nobody reports to themselves"),
        ),
    };
  },
);

/** Runs an effect on something stored, for the company that it is of. */
export const forCompanyOf = <A extends { readonly companyId: Tenancy.CompanyId }, E, R, B, E2, R2>(
  load: Effect.Effect<A, E, R>,
  effect: (row: A) => Effect.Effect<B, E2, R2>,
) => Effect.flatMap(load, (row) => effect(row).pipe(Tenancy.withCompany(row.companyId)));
