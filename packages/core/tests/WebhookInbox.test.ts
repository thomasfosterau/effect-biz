/** Unit: the webhook inbox's contract, over the in-memory one. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Layer from "effect/Layer";
import * as Testing from "../src/Testing.ts";
import * as UnitOfWork from "../src/UnitOfWork.ts";
import * as WebhookInbox from "../src/WebhookInbox.ts";

layer(Layer.merge(WebhookInbox.layerMemory, UnitOfWork.layerMemory), {
  buildPerTest: true,
  excludeTestServices: true,
})("the webhook inbox's contract, in memory", (it) => {
  Array.forEach(Testing.webhookInboxContract(), ({ name, run }) => it.effect(name, () => run));
});
