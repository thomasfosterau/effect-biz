/**
 * Who reports to whom.
 *
 * {@link managerOf} is the one rule: whoever an employee was told to report
 * to, or else whoever holds the position that theirs reports to, or else the
 * head of their department, or of the one it is part of. So somebody who
 * changes department reports to its head from then on, and somebody who
 * leaves is passed over, with nothing to rewrite.
 *
 * It asks a {@link Lookup} for what it needs: a provider looks each up where
 * it keeps them, and {@link lookupIn} answers from lists.
 *
 * See {@link managerOf} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import type * as Department from "./Department.js";
import type * as Employee from "./Employee.js";
import type * as Position from "./Position.js";

/** What the rule needs of an employee. */
export type Person = Pick<Employee.Employee, "id" | "departmentId" | "positionId" | "managerId">;

/** What the rule needs of a department. */
export type Part = Pick<Department.Department, "id" | "parentId" | "headId">;

/** What the rule needs of a position. */
export type Job = Pick<Position.Position, "id" | "reportsToId">;

/** Where the rule looks things up. Only those employed on the day it is about are found. */
export interface Lookup<P extends Person, E = never, R = never> {
  /** An employee. */
  readonly employee: (id: Employee.EmployeeId) => Effect.Effect<Option.Option<P>, E, R>;
  /** Everybody who holds a position. */
  readonly holders: (id: Position.PositionId) => Effect.Effect<ReadonlyArray<P>, E, R>;
  /** A department, archived or not. */
  readonly department: (id: Department.DepartmentId) => Effect.Effect<Option.Option<Part>, E, R>;
  /** A position, archived or not. */
  readonly position: (id: Position.PositionId) => Effect.Effect<Option.Option<Job>, E, R>;
}

/** An effect that gives somebody, or nobody. */
type Found<P, E, R> = Effect.Effect<Option.Option<P>, E, R>;

/** The first that is found, looking no further than it must. */
const firstOf = <P, E, R>(...found: ReadonlyArray<Found<P, E, R>>): Found<P, E, R> =>
  Array.reduce<Found<P, E, R>, Found<P, E, R>>(found, Effect.succeedNone, (before, next) =>
    Effect.flatMap(
      before,
      Option.match({ onNone: () => next, onSome: (each) => Effect.succeedSome(each) }),
    ),
  );

/** What an id that may be missing leads to. */
const from = <K, A, E, R>(id: Option.Option<K>, find: (id: K) => Found<A, E, R>): Found<A, E, R> =>
  Option.match(id, { onNone: () => Effect.succeedNone, onSome: find });

/**
 * Who heads a department: its own head, or that of the nearest department it
 * is part of with one who is employed and is not `except`.
 */
export const headOf = <P extends Person, E, R>(
  lookup: Lookup<P, E, R>,
  id: Department.DepartmentId,
  except: Option.Option<Employee.EmployeeId> = Option.none(),
): Found<P, E, R> =>
  Effect.flatMap(lookup.department(id), (department) =>
    from(department, ({ headId, parentId }) =>
      firstOf(
        from(
          Option.filter(headId, (head) => !Option.contains(except, head)),
          lookup.employee,
        ),
        from(parentId, (parent) => headOf(lookup, parent, except)),
      ),
    ),
  );

/**
 * Who holds the position that one reports to, or the nearest above it that
 * somebody holds. Nobody, where several do: the chart does not say which.
 */
const holderAbove = <P extends Person, E, R>(
  lookup: Lookup<P, E, R>,
  id: Position.PositionId,
  self: Employee.EmployeeId,
): Found<P, E, R> =>
  Effect.flatMap(lookup.position(id), (position) =>
    from(
      Option.flatMap(position, ({ reportsToId }) => reportsToId),
      (above) =>
        Effect.flatMap(lookup.holders(above), (all) => {
          const holders = Array.filter(all, (holder) => holder.id !== self);
          return Array.isReadonlyArrayNonEmpty(holders)
            ? Effect.succeed(holders.length === 1 ? Option.some(holders[0]) : Option.none())
            : holderAbove(lookup, above, self);
        }),
    ),
  );

/**
 * Who an employee reports to, if anybody.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as Department from "@thomasfosterau/effect-biz/hr/Department";
 * import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
 * import * as Reporting from "@thomasfosterau/effect-biz/hr/Reporting";
 *
 * const id = (last: string) => `0190a6e4-1c2d-7abc-8def-00000000000${last}`;
 * const sales = Department.DepartmentId.make(id("a"));
 * const person = (last: string) => ({
 *   id: Employee.EmployeeId.make(id(last)),
 *   departmentId: Option.some(sales),
 *   positionId: Option.none(),
 *   managerId: Option.none(),
 * });
 * const [ana, lee] = [person("1"), person("2")];
 *
 * const lookup = Reporting.lookupIn({
 *   employees: [ana, lee],
 *   departments: [{ id: sales, parentId: Option.none(), headId: Option.some(ana.id) }],
 *   positions: [],
 * });
 *
 * // Ana heads the department that Lee works in, and nobody is above Ana.
 * console.log(Effect.runSync(Reporting.managerOf(lookup, lee)).pipe(Option.contains(ana))); // true
 * console.log(Effect.runSync(Reporting.managerOf(lookup, ana)).pipe(Option.isNone)); // true
 * ```
 */
export const managerOf = <P extends Person, E, R>(
  lookup: Lookup<P, E, R>,
  { id, departmentId, positionId, managerId }: Person,
): Found<P, E, R> =>
  firstOf(
    from(managerId, lookup.employee),
    from(positionId, (position) => holderAbove(lookup, position, id)),
    from(departmentId, (department) => headOf(lookup, department, Option.some(id))),
  );

/**
 * Everybody an employee answers to, the nearest first. It ends at the first
 * who reports to nobody, or to somebody passed already: two people may head
 * departments that each works in.
 */
export const managersOf = <P extends Person, E, R>(
  lookup: Lookup<P, E, R>,
  employee: Person,
): Effect.Effect<ReadonlyArray<P>, E, R> => {
  const above = (
    below: Person,
    passed: ReadonlyArray<Employee.EmployeeId>,
  ): Effect.Effect<ReadonlyArray<P>, E, R> =>
    Effect.flatMap(
      managerOf(lookup, below),
      Option.match({
        onNone: () => Effect.succeed<ReadonlyArray<P>>([]),
        onSome: (manager) =>
          Array.contains(passed, manager.id)
            ? Effect.succeed([])
            : Effect.map(above(manager, [...passed, manager.id]), Array.prepend(manager)),
      }),
    );
  return above(employee, [employee.id]);
};

/** Those of a list who report to somebody. */
export const reportsIn = <P extends Person, E, R>(
  lookup: Lookup<P, E, R>,
  employees: ReadonlyArray<P>,
  managerId: Employee.EmployeeId,
): Effect.Effect<ReadonlyArray<P>, E, R> =>
  Effect.filter(
    employees,
    (employee) =>
      Effect.map(
        managerOf(lookup, employee),
        Option.exists(({ id }) => id === managerId),
      ),
    { concurrency: 1 },
  );

/** Finds each of a list by its id. */
const byId = <K extends string, A extends { readonly id: K }>(all: ReadonlyArray<A>) => {
  const index = HashMap.fromIterable(Array.map(all, (each) => [each.id, each] as const));
  return (id: K) => Effect.succeed(HashMap.get(index, id));
};

/** A lookup in lists: everybody employed on a day, and the departments and positions they may be in. */
export const lookupIn = <P extends Person>({
  employees,
  departments,
  positions,
}: {
  /** Everybody employed on the day. */
  readonly employees: ReadonlyArray<P>;
  /** The departments. */
  readonly departments: ReadonlyArray<Part>;
  /** The positions. */
  readonly positions: ReadonlyArray<Job>;
}): Lookup<P> => {
  const holding = Array.groupBy(employees, ({ positionId }) =>
    Option.getOrElse(positionId, () => ""),
  );
  return {
    employee: byId<Employee.EmployeeId, P>(employees),
    holders: (id) => Effect.succeed(holding[id] ?? []),
    department: byId<Department.DepartmentId, Part>(departments),
    position: byId<Position.PositionId, Job>(positions),
  };
};
