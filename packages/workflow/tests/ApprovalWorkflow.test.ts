import { layer } from "@effect/vitest";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-sql/Testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import { servicesOver, storesMemory } from "./approvalFixtures.ts";
import * as Suite from "./approvalWorkflowSuite.ts";
import * as Sql from "./sql.ts";

const live = { buildPerTest: true, excludeTestServices: true };

layer(servicesOver(storesMemory), live)("the approval workflow in memory", (test) => {
  Suite.cases(test, { engine: WorkflowEngine.layerMemory, guard: () => Effect.void });
});

const sqlite = SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite));

layer(servicesOver(Sql.approvalStores(sqlite)), live)("the approval workflow on SQLite", (test) => {
  const suite = { engine: Sql.engine, guard: () => Effect.void };
  Suite.cases(test, suite);
  Suite.durableCases(test, suite);
});
