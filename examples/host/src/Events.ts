/**
 * What happens after a command: the relay that hands each stored event to the
 * modules that follow it, and the durable workflows.
 */
import * as DocumentEvent from "@thomasfosterau/effect-biz/templates/DocumentEvent";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as PlanningRunner from "@thomasfosterau/effect-biz-orm/manufacturing/PlanningRunner";
import * as TicketSubscriber from "@thomasfosterau/effect-biz-orm/service/TicketSubscriber";
import * as ApprovalWorkflow from "@thomasfosterau/effect-biz-orm/workflow/ApprovalWorkflow";
import * as Engine from "@thomasfosterau/effect-biz-orm/workflow/Engine";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { modules } from "./Modules.ts";
import * as Webhooks from "./Webhooks.ts";

/** What the audit trail keeps: everything that happens to the records of every module. */
const trailed = Array.flatten([
  ...Array.map(modules, ({ trail }) => trail),
  Attachments.auditTrail,
  DocumentEvent.auditTrail,
]);

/** Keeps the trail. A file on a ticket's message is in the ticket's trail too. */
const auditTrail = Effect.flatMap(TicketSubscriber.attachmentTrail, (ofTickets) =>
  AuditTrail.subscriber([...trailed, ...ofTickets]),
);

const subscribers = Effect.map(
  Effect.all(
    [
      ...Array.map(modules, (module) => module.subscribers),
      Effect.map(auditTrail, Array.of),
      ApprovalWorkflow.subscribers,
    ],
    { concurrency: 1 },
  ),
  Array.flatten,
);

/** The relay, the sender of webhooks and the workflows, running for as long as the layer's scope is open. */
export const layer = (options: Dispatcher.Options = {}) =>
  Layer.mergeAll(
    Dispatcher.layer(subscribers, options),
    Webhooks.layerSender({
      ...(options.pollInterval !== undefined && { pollInterval: options.pollInterval }),
    }),
    ApprovalWorkflow.layer,
    // Start `PlanningWorkflow.Plan` from a scheduler of your own, each night for each warehouse.
    PlanningRunner.layer,
  ).pipe(Layer.provide(Engine.layer()));
