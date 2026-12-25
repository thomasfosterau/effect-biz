import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as SqlClient from "effect/sql/SqlClient";
import * as ApprovalSql from "@thomasfosterau/effect-biz/workflow/Sql";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Engine from "@thomasfosterau/effect-biz/workflow/Engine";
import * as Sample from "./sample.ts";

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

/** The approvals in tables of the database given, created as a host creates them. */
export const approvalStores = <E>(
  database: Layer.Layer<
    SqlClient.SqlClient | Dialect.Dialect | UnitOfWork.UnitOfWork | SqlUnitOfWork.Committer,
    E
  >,
) =>
  Layer.merge(ApprovalSql.layer, SqlOutbox.layer()).pipe(
    Layer.provideMerge(
      Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, ApprovalSql.module]))),
    ),
    Layer.provideMerge(database),
  );
