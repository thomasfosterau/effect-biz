/** The tables of planning runs, declared once, and the repositories over them. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Repository from "../../Repository.js";
import * as Tables from "../../Tables.js";

const { fields } = PlanningRun.PlanningRun;
const { fields: lineFields } = PlanningRun.PlanLine;

const declareAll = (declare: Tables.Declare) => {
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

const tables = Tables.make(declareAll);

/** The migrations that make them. */
export const module = Migrations.make({
  name: "manufacturing-planning",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_planning_runs",
      declared: Tables.make((declare) => {
        const { runs, lines, indexes } = declareAll(declare);
        return [runs, lines, ...indexes];
      }),
    },
  ],
});

const makeStores = Effect.fnUntraced(function* () {
  const { runs, lines } = yield* tables;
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

  return { runs: runStore, lines: lineStore };
});

/** The stored runs, and the lines of their plans. */
export const planStores = makeStores();
