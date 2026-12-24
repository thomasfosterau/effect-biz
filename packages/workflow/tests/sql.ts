import * as Foundation from "@thomasfosterau/effect-biz-sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz-sql/SqlOutbox";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Engine from "../src/Engine.ts";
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
