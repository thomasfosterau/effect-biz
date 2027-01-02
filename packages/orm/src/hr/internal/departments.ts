/** What `Departments` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Department from "@thomasfosterau/effect-biz/hr/Department";
import * as DepartmentEvent from "@thomasfosterau/effect-biz/hr/DepartmentEvent";
import type * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import { lifecycle, patched, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { changing, forCompanyOf, violation } from "./changing.js";

/** What `Departments` calls. */
export const departments = Effect.map(changing, (stores): Departments.Implementation => {
  const { departments: repository, positions, employees, command, chart, colleague } = stores;
  const { insert, change, generate, archive, restore, get } = lifecycle(stores.tools, {
    entity: Department.ENTITY,
    repository,
    events: DepartmentEvent,
    payload: DepartmentEvent.payloadOf,
  });
  const activeParent = stores.activeDepartment("parentId");

  return {
    get,
    find: (query, request) => repository.find(query, request),
    create: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(Department.DepartmentId);
      return yield* command(
        Effect.gen(function* () {
          const { items } = yield* repository.find(
            { eq: { companyId }, named: input.code, archived: "include" },
            { limit: 1 },
          );
          yield* refuseIf(
            Array.isReadonlyArrayNonEmpty(items),
            () => new BizError.AlreadyExists({ entity: Department.ENTITY, key: input.code }),
          );
          const parentId = Option.fromUndefinedOr(input.parentId);
          const headId = Option.fromUndefinedOr(input.headId);
          yield* activeParent(companyId, parentId);
          yield* colleague("headId", headId);
          const audit = yield* Audit.created;
          return yield* insert(
            new Department.Department({ ...input, id, companyId, parentId, headId, audit }),
          );
        }),
      );
    }),
    update: (id, input, version) =>
      command(
        forCompanyOf(repository.get(id), ({ companyId }) =>
          change(id, Option.fromUndefinedOr(version), (current) =>
            Effect.gen(function* () {
              if (input.parentId !== undefined) {
                yield* stores.checkParent(id, input.parentId);
                yield* activeParent(companyId, input.parentId);
              }
              if (input.headId !== undefined) yield* colleague("headId", input.headId);

              return new Department.Department(patched(current, input));
            }),
          ),
        ),
      ),
    archive: (id, version) =>
      command(
        forCompanyOf(repository.get(id), ({ companyId }) =>
          Effect.gen(function* () {
            const notEndedOn = yield* chart.todayIn(companyId);
            const within = [
              yield* repository.find({ parentIds: [id] }, { limit: 1 }),
              yield* positions.find({ departmentIds: [id] }, { limit: 1 }),
              yield* employees.find({ departmentIds: [id], notEndedOn }, { limit: 1 }),
            ];
            yield* refuseIf(
              Array.some(within, ({ items }) => Array.isReadonlyArrayNonEmpty<unknown>(items)),
              () => violation("department-in-use", "Something or somebody is in the department"),
            );
            return yield* archive(id, version);
          }),
        ),
      ),
    restore: (id, version) => command(forCompanyOf(repository.get(id), () => restore(id, version))),
  };
});
