/**
 * Approvals that are kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/workflow`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them. `./ApprovalWorkflow` escalates what
 * waits too long, on the durable engine of `./Engine`, whose tables are its
 * own.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import { approvalPolicies } from "./internal/approvalPolicies.js";
import { approvals } from "./internal/approvals.js";
import { delegations } from "./internal/delegations.js";
import { ApprovalStores, type WithoutApprovals } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import type * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** The services of the approvals. */
export type Services =
  | ApprovalPolicies.ApprovalPolicies
  | Approvals.Approvals
  | Delegations.Delegations;

/** The database, and what the approvals ask the host for. */
export type Dependencies =
  | WithoutApprovals<never>
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | OrgChart.OrgChart;

/**
 * The tables of the approvals, for `Migrator.run`: list it with
 * `Foundation.module`. The workflow engine makes its own.
 */
export const module: Migrator.Module = Internal.module;

/**
 * The services of the approvals, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 *
 * // Run on the host's database, before anything asks for an approval.
 * export const migrate = Migrator.run([Foundation.module, Workflow.module]);
 *
 * console.log(Workflow.module.name, Layer.isLayer(Workflow.layer), Effect.isEffect(migrate));
 * // "workflow" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(
    ApprovalPolicies.ApprovalPolicies,
    Effect.flatMap(approvalPolicies, ApprovalPolicies.make),
  ),
  Layer.effect(Approvals.Approvals, Effect.flatMap(approvals, Approvals.make)),
  Layer.effect(Delegations.Delegations, Effect.flatMap(delegations, Delegations.make)),
).pipe(Layer.provide(ApprovalStores.layer));
