import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as ProcessLog from "@thomasfosterau/effect-biz/workflow/ProcessLog";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import * as Suite from "./processSuite.ts";
import * as Sample from "./sample.ts";

const memory = Layer.mergeAll(Sample.logLayer, Sample.recorder, ProcessLog.layerMemory).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Outbox.layerMemory,
      Subscriber.layerInboxMemory,
      UnitOfWork.layerMemory,
      Authorization.layerPermissive,
    ),
  ),
);

layer(memory, { buildPerTest: true, excludeTestServices: true })("in memory", (test) => {
  Suite.cases(test, { engine: WorkflowEngine.layerMemory, guard: () => Effect.void });
});
