/** Plans the work orders that a run says to make, through the work order service. */

import { Applying } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import type * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { asPlanner } from "./planLookUp.js";
import { planStores } from "./planStores.js";

const dependencies = Effect.all(
  { stores: planStores, orders: WorkOrders.WorkOrders },
  { concurrency: 1 },
);

const isFirm = Applying.isFirm(Planning.NAME);

const appliedBy = ({ stores: { runs, lines }, orders }: Effect.Success<typeof dependencies>) =>
  Effect.fnUntraced(function* (run: PlanningRun.PlanningRun) {
    const { id: runId, companyId, warehouseId } = run;
    const eq = { companyId, warehouseId };
    const since = yield* everyPage((page) =>
      runs.find({ eq, range: { on: { gte: run.on } } }, page),
    );
    const open = yield* everyPage((page) =>
      orders.find({ eq, in: { status: ["planned", "released", "in-progress"] } }, page),
    ).pipe(asPlanner("WorkOrders"));
    yield* Effect.fromResult(Applying.checkLatest(run, since, open, Planning.NAME));
    const toMake = yield* everyPage((page) => lines.find({ eq: { runId, kind: "make" } }, page));
    const { create, update, cancel } = Applying.reconcile(
      toMake,
      Array.filter(open, Predicate.not(isFirm)),
    );

    // Each is a unit of work of its own, as one numbers no more than one order.
    yield* Effect.forEach(
      cancel,
      ({ id, audit }) => orders.cancel(id, "No longer needed by the plan", audit.version),
      { concurrency: 1, discard: true },
    ).pipe(asPlanner("WorkOrders"));
    yield* Effect.forEach(
      update,
      ({ order: { id, audit }, settings }) => orders.update(id, settings, audit.version),
      { concurrency: 1, discard: true },
    ).pipe(asPlanner("WorkOrders"));
    yield* Effect.forEach(
      create,
      ({ line: { id: lineId, variantId }, settings }) =>
        orders.create({
          ...settings,
          variantId,
          warehouseId,
          origin: { kind: "planning", id: runId, lineId },
        }),
      { concurrency: 1, discard: true },
    ).pipe(asPlanner("WorkOrders"));
  });

/** What makes the planned orders of a warehouse into what a run says. */
export const applying = Effect.map(dependencies, appliedBy);
