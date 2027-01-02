/** What `Positions` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Position from "@thomasfosterau/effect-biz/hr/Position";
import * as PositionEvent from "@thomasfosterau/effect-biz/hr/PositionEvent";
import type * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import { lifecycle, patched, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { changing, forCompanyOf, violation } from "./changing.js";

/** What `Positions` calls. */
export const positions = Effect.map(changing, (stores): Positions.Implementation => {
  const { positions: repository, employees, command, chart } = stores;
  const { insert, change, generate, archive, restore, get } = lifecycle(stores.tools, {
    entity: Position.ENTITY,
    repository,
    events: PositionEvent,
    payload: PositionEvent.payloadOf,
  });
  const department = stores.activeDepartment("departmentId");
  const reportsTo = stores.activePosition("reportsToId");

  return {
    get,
    find: (query, request) => repository.find(query, request),
    create: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(Position.PositionId);
      return yield* command(
        Effect.gen(function* () {
          const departmentId = Option.fromUndefinedOr(input.departmentId);
          const reportsToId = Option.fromUndefinedOr(input.reportsToId);
          yield* department(companyId, departmentId);
          yield* reportsTo(companyId, reportsToId);
          return yield* insert(
            new Position.Position({
              budget: Decimal.one,
              ...input,
              id,
              companyId,
              departmentId,
              reportsToId,
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: (id, input, version) =>
      command(
        forCompanyOf(repository.get(id), ({ companyId }) =>
          change(id, Option.fromUndefinedOr(version), (current) =>
            Effect.gen(function* () {
              if (input.departmentId !== undefined) {
                yield* department(companyId, input.departmentId);
              }
              if (input.reportsToId !== undefined) {
                yield* stores.checkReportsTo(id, input.reportsToId);
                yield* reportsTo(companyId, input.reportsToId);
              }

              return new Position.Position(patched(current, input));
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
              yield* repository.find({ reportsToIds: [id] }, { limit: 1 }),
              yield* employees.find({ positionIds: [id], notEndedOn }, { limit: 1 }),
            ];
            yield* refuseIf(
              Array.some(within, ({ items }) => Array.isReadonlyArrayNonEmpty<unknown>(items)),
              () => violation("position-in-use", "Somebody holds it, or a position reports to it"),
            );
            return yield* archive(id, version);
          }),
        ),
      ),
    restore: (id, version) => command(forCompanyOf(repository.get(id), () => restore(id, version))),
  };
});
