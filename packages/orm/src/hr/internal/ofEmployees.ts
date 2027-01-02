/** What is kept of an employee beside the employee, one of each at most, under their id. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import { type Decided, documents, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import type { keptById } from "../../internal/kept.js";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { changing } from "./changing.js";

type Stores = Effect.Success<typeof changing>;

/** Reads and writes one kind of thing that an employee has one of. */
export const ofEmployees = <A extends Audit.Audited & { readonly id: Employee.EmployeeId }>(
  entity: string,
  repository: ReturnType<typeof keptById<A>>,
  { employees, tools }: Pick<Stores, "employees" | "tools">,
) => {
  const store = documents(entity, repository, tools.recorder);
  return {
    /** What is stored of an employee, who is `NotFound` when there is no such one. */
    get: (id: Employee.EmployeeId) => Effect.andThen(employees.get(id), repository.of(id)),
    /** The employee, and what is stored of them, which must be at the version given, if any. */
    load: Effect.fnUntraced(function* (id: Employee.EmployeeId, version?: number) {
      const employee = yield* employees.get(id);
      const found = yield* repository.of(id);
      const actual = Option.match(found, { onNone: () => 0, onSome: ({ audit }) => audit.version });
      yield* refuseIf(
        version !== undefined && version !== actual,
        () => new BizError.ConcurrencyConflict({ entity, id, expected: version ?? 0, actual }),
      );

      return { employee, stored: found };
    }),
    /** The audit fields to write over what is stored, or those of something new. */
    auditOf: Option.match({
      onNone: () => Audit.created,
      onSome: ({ audit }: A) => Effect.succeed(audit),
    }),
    /** Stores what was decided, in place of what is stored. */
    save: (before: Option.Option<A>, decided: Decided<A>) =>
      Option.match(before, {
        onNone: () => store.insert(decided),
        onSome: (current) => store.save(current, decided),
      }),
  };
};
