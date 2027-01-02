import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sample from "../../../core/tests/workflow/sample.ts";
import * as Engine from "../../src/workflow/Engine.ts";
import * as Workflow from "../../src/workflow/Workflow.ts";
import type { Database } from "../databases.ts";

/** The engine, looking often enough for a test. */
export const engine = Engine.layer({
  sharding: {
    entityMessagePollInterval: "50 millis",
    refreshAssignmentsInterval: "100 millis",
    shardsPerGroup: 8,
  },
});

/** The host's stores in tables of the database given. */
export const stores = Layer.mergeAll(Sample.logLayer, Sample.recorder).pipe(
  Layer.provideMerge(SqlOutbox.layer()),
  Layer.provideMerge(Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module])))),
);

/** The approvals' tables in the database given, and what is beside them, created as a host creates them. */
export const storesIn = <E, R>(database: Layer.Layer<Database, E, R>) =>
  SqlOutbox.layer().pipe(
    Layer.provideMerge(
      Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, Workflow.module]))),
    ),
    Layer.provideMerge(database),
  );

/** The processes' log in the database given, for a caller who may read it, and the log of what steps did. */
export const processesIn = <E, R>(database: Layer.Layer<Database, E, R>) =>
  Workflow.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(Sample.logLayer, Sample.recorder, Authorization.layerPermissive),
    ),
    Layer.provide(OrgChart.layerEmpty),
    Layer.provideMerge(storesIn(database)),
  );
