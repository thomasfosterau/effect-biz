/** The tables of planning, declared once, and the repositories over them. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as Forecast from "@thomasfosterau/effect-biz/manufacturing/Forecast";
import * as LotSize from "@thomasfosterau/effect-biz/manufacturing/LotSize";
import * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Repository from "../../Repository.js";
import * as Tables from "../../Tables.js";

const { fields } = PlanningRun.PlanningRun;
const { fields: lineFields } = PlanningRun.PlanLine;

const declareRuns = (declare: Tables.Declare) => {
  const day = () => declare.text(CalendarDate.CalendarDate);
  const runs = declare.entity("manufacturing_planning_runs", PlanningRun.PlanningRunId, {
    companyId: declare.id(fields.companyId),
    warehouseId: declare.id(fields.warehouseId),
    on: day(),
    counts: declare.json(fields.counts),
  });
  const lines = declare.entity("manufacturing_plan_lines", PlanningRun.PlanLineId, {
    runId: declare.id(PlanningRun.PlanningRunId),
    companyId: declare.id(lineFields.companyId),
    kind: declare.text(PlanningRun.Kind),
    variantId: declare.id(lineFields.variantId),
    productId: declare.id(lineFields.productId),
    quantity: declare.json(lineFields.quantity),
    actBy: day(),
    dueOn: day().nullable(),
    neededOn: day().nullable(),
    isLate: declare.boolean(),
    billOfMaterialsId: declare.id(BillOfMaterials.BillOfMaterialsId).nullable(),
    supply: declare.json(PlanningRun.Supply).nullable(),
    reason: declare.text(Schema.String).nullable(),
  });
  return {
    runs,
    lines,
    indexes: [
      ...declare.findIndexes(runs, { warehouseId: "id", on: "text" }),
      ...declare.findIndexes(lines, { runId: "id" }),
      declare.index(lines, "act_by_idx", [lines.tenantId, lines.runId, lines.actBy, lines.id]),
    ],
  };
};

/** What a planner says beside what is promised: what is thought to be sold, and the lots. */
const declareInputs = (declare: Tables.Declare) => {
  const day = () => declare.text(CalendarDate.CalendarDate);
  const { fields: forecastFields } = Forecast.Forecast;
  const { fields: lotFields } = LotSize.LotSize;
  const forecasts = declare.entity("manufacturing_forecasts", Forecast.ForecastId, {
    companyId: declare.id(forecastFields.companyId),
    warehouseId: declare.id(forecastFields.warehouseId),
    variantId: declare.id(forecastFields.variantId),
    productId: declare.id(forecastFields.productId),
    from: day(),
    until: day(),
    quantity: declare.json(forecastFields.quantity),
  });
  const lotSizes = declare.entity("manufacturing_lot_sizes", LotSize.LotSizeId, {
    companyId: declare.id(lotFields.companyId),
    warehouseId: declare.id(lotFields.warehouseId),
    variantId: declare.id(lotFields.variantId),
    unit: declare.text(lotFields.unit),
    policy: declare.json(LotSize.Policy),
  });
  return {
    forecasts,
    lotSizes,
    indexes: [
      ...declare.findIndexes(forecasts, { variantId: "id", from: "text", until: "text" }),
      ...declare.findIndexes(lotSizes, { variantId: "id" }),
      declare.index(
        lotSizes,
        "variant_key",
        [lotSizes.tenantId, lotSizes.warehouseId, lotSizes.variantId],
        { unique: true },
      ),
    ],
  };
};

const first = Tables.make((declare) => {
  const { runs, lines, indexes } = declareRuns(declare);
  return [runs, lines, ...indexes];
});

const second = Tables.make((declare) => {
  const { forecasts, lotSizes, indexes } = declareInputs(declare);
  return [forecasts, lotSizes, ...indexes];
});

const tables = Tables.make((declare) => {
  const { runs, lines } = declareRuns(declare);
  const { forecasts, lotSizes } = declareInputs(declare);
  return { runs, lines, forecasts, lotSizes };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "manufacturing-planning",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_planning_runs", declared: first },
    {
      id: "0002_create_forecasts",
      declared: Effect.zipWith(first, second, (before, added) => [...before, ...added]),
    },
  ],
});

const makeStores = Effect.fnUntraced(function* () {
  const { runs, lines, forecasts, lotSizes } = yield* tables;
  const runStore = yield* Repository.make({
    table: runs,
    entity: Entity.make(PlanningRun.ENTITY, PlanningRun.PlanningRun),
    filterable: { companyId: "id", warehouseId: "id", on: "text" },
  });
  const lineStore = yield* Repository.make({
    table: lines,
    entity: Entity.make(PlanningRun.LINE_ENTITY, PlanningRun.PlanLine),
    filterable: {
      runId: "id",
      companyId: "id",
      kind: "text",
      variantId: "id",
      productId: "id",
      actBy: "text",
      isLate: "boolean",
    },
  });
  const forecastStore = yield* Repository.make({
    table: forecasts,
    entity: Entity.make(Forecast.ENTITY, Forecast.Forecast),
    filterable: {
      companyId: "id",
      warehouseId: "id",
      variantId: "id",
      productId: "id",
      from: "text",
      until: "text",
    },
  });
  const lotSizeStore = yield* Repository.make({
    table: lotSizes,
    entity: Entity.make(LotSize.ENTITY, LotSize.LotSize),
    filterable: { companyId: "id", warehouseId: "id", variantId: "id" },
  });

  return { runs: runStore, lines: lineStore, forecasts: forecastStore, lotSizes: lotSizeStore };
});

/** The stored runs with the lines of their plans, the forecasts and the lot sizes. */
export const planStores = makeStores();
