import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import * as Suite from "./engineSuite.ts";
import * as Sample from "./sample.ts";

const memory = Layer.mergeAll(Sample.logLayer, Sample.recorder).pipe(
  Layer.provideMerge(
    Layer.mergeAll(Outbox.layerMemory, Subscriber.layerInboxMemory, UnitOfWork.layerMemory),
  ),
);

layer(memory, { buildPerTest: true, excludeTestServices: true })("in memory", (test) => {
  Suite.cases(test, { engine: WorkflowEngine.layerMemory, guard: () => Effect.void });
});
