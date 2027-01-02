/** What `Planning` does, over its store: it reads a snapshot, plans it and keeps the plan. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import type * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
import * as PlanningRunEvent from "@thomasfosterau/effect-biz/manufacturing/PlanningRunEvent";
import { Planned, Rules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import {
  documents,
  happened,
  refuseIf,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import { applying } from "./applying.js";
import { workedIn } from "./calendar.js";
import { planStores } from "./planStores.js";
import { snapshots } from "./snapshot.js";
import { checkWarehouse } from "./warehouse.js";

const dependencies = Effect.all(
  {
    stores: planStores,
    snapshotOf: snapshots,
    applied: applying,
    companies: Company.CompanyRepository,
    recorder: EventRecorder.EventRecorder,
    unitOfWork: UnitOfWork.UnitOfWork,
    ids: Id.IdGenerator,
    calendars: HolidayCalendar.HolidayCalendars,
    warehouses: Warehouses.Warehouses,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  stores: { runs, lines },
  snapshotOf,
  applied,
  companies,
  recorder,
  unitOfWork,
  ids,
  calendars,
  warehouses,
}: Effect.Success<typeof dependencies>): Planning.Implementation => {
  const store = documents(PlanningRun.ENTITY, runs, recorder);

  return {
    run: Effect.fnUntraced(
      function* ({ warehouseId }) {
        const company = yield* companies.get(yield* Tenancy.currentCompany);
        const { id: companyId } = company;
        yield* checkWarehouse(warehouses, companyId, warehouseId);
        const today = yield* todayAt(company);
        const snapshot = yield* snapshotOf({ company, warehouseId, today });
        const planned = yield* Planned.plan(snapshot, yield* workedIn(calendars, company.country));
        yield* refuseIf(planned.length > PlanningRun.maxLines, () =>
          Rules.violation("too-many-lines", "The plan has more lines than are kept of one"),
        );
        const audit = yield* Audit.created;
        const run = new PlanningRun.PlanningRun({
          id: yield* Id.generate(PlanningRun.PlanningRunId),
          companyId,
          warehouseId,
          on: today,
          counts: Planned.countsOf(planned),
          audit,
        });
        const rows = yield* Effect.forEach(
          planned,
          (line) =>
            Effect.map(
              Id.generate(PlanningRun.PlanLineId),
              (id) => new PlanningRun.PlanLine({ ...line, id, runId: run.id, companyId, audit }),
            ),
          { concurrency: 1 },
        );

        return yield* UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            yield* Effect.forEach(rows, (row) => lines.insert(row), {
              concurrency: 1,
              discard: true,
            }).pipe(Effect.catchTag("AlreadyExists", Effect.die));

            return yield* store.insert({
              next: run,
              events: [happened(PlanningRunEvent.Completed, PlanningRunEvent.payloadOf(run))],
            });
          }),
        );
      },
      Effect.provideService(Id.IdGenerator, ids),
    ),
    apply: Effect.fnUntraced(function* (id) {
      const run = yield* runs.get(id);
      yield* applied(run).pipe(Tenancy.withCompany(run.companyId));
      yield* UnitOfWork.within(
        unitOfWork,
        recorder.record(
          PlanningRunEvent.Applied.of({
            aggregate: { kind: PlanningRun.ENTITY, id, version: run.audit.version },
            payload: PlanningRunEvent.payloadOf(run),
          }),
        ),
      );

      return run;
    }),
    get: (id) => runs.get(id),
    find: (query, request) => runs.find(query, request),
    lines: Effect.fnUntraced(function* (id, query = {}, request) {
      yield* runs.get(id);
      return yield* lines.find({ ...query, eq: { ...query.eq, runId: id } }, request);
    }),
  };
};

/** What `Planning` calls. */
export const planning = Effect.map(dependencies, serviceOf);
